import { AxiosError, AxiosHeaders, InternalAxiosRequestConfig } from 'axios'
import { currentScreen, reset } from '@/navigators/NavigationHelpers'
import { toast } from '@/utils/helpers'
import { Routes } from '@/navigators/RouteName'
import { bumpSessionEpoch } from '@/services/auth/sessionEpoch'
import { handleApiResponseError, shouldHandleUnlinkedChild } from '../apiClient'
import { createLinkedStudentsRetry } from '@/layouts/hooks/linkedStudentsRetry'

jest.mock('react-native-device-info', () => ({ getVersion: () => '1.0.0' }))
jest.mock('@/utils/storage', () => ({ getDataStorage: jest.fn(), setDataStorage: jest.fn() }))
jest.mock('@/utils/helpers', () => ({
  decodeJwtPayload: jest.fn(),
  getAccessToken: jest.fn(),
  getRefreshToken: jest.fn(),
  toast: { error: jest.fn() }
}))
jest.mock('@/containers/Login/apiClients/authTokenService', () => ({
  apiBootstrapRefreshToken: jest.fn(),
  apiRefreshToken: jest.fn(),
  apiRevokeToken: jest.fn()
}))
jest.mock('@/services/socket', () => ({ updateSocketToken: jest.fn() }))
jest.mock('@/services/auth/deviceBinding', () => ({ discardRefreshTokenIfRestored: jest.fn() }))
jest.mock('@/demoData/mockInterceptor', () => ({ applyMockAdapter: jest.fn() }))
jest.mock('@/hooks/useActivityTracking', () => ({ trackErrorStandalone: jest.fn(() => Promise.resolve()) }))
jest.mock('@/containers/GuestExam/utils/guestSession', () => ({
  getGuestAcademyHeaders: jest.fn(),
  getGuestSession: () => null,
  isGuestAcademyOnlyRoute: () => false,
  isGuestTokenRoute: () => false
}))
jest.mock('@/containers/GuestExam/utils/guestNavigation', () => ({ expireGuestSession: jest.fn() }))
jest.mock('@/store/useAppStore', () => ({
  __esModule: true,
  default: { getState: () => ({ bundleVersion: '1' }) }
}))
jest.mock('@/navigators/NavigationHelpers', () => ({ currentScreen: jest.fn(), reset: jest.fn() }))

const mockSetUserCustom = jest.fn()
const mockDropLinkedStudent = jest.fn()
const mockAuth: {
  user: { id: number; roles: string[] } | null
  setUserCustom: jest.Mock
  dropLinkedStudent: jest.Mock
  linkedStudentsLoadFailed: boolean
} = {
  user: { id: 7, roles: ['Parent'] },
  setUserCustom: mockSetUserCustom,
  dropLinkedStudent: mockDropLinkedStudent,
  linkedStudentsLoadFailed: false
}
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: { getState: () => mockAuth }
}))

type StudySpaceChild = { id: number; studentSuperId: number }
const mockAccountLinking: {
  studySpaceSelectedStudent: StudySpaceChild | null
  studySpaceLinkedStudents: StudySpaceChild[]
  setStudySpaceLinkedStudents: jest.Mock
} = {
  studySpaceSelectedStudent: null,
  studySpaceLinkedStudents: [],
  setStudySpaceLinkedStudents: jest.fn((students: StudySpaceChild[]) => {
    mockAccountLinking.studySpaceLinkedStudents = students
    if (mockAccountLinking.studySpaceSelectedStudent && !students.some((s) => s.id === mockAccountLinking.studySpaceSelectedStudent?.id)) {
      mockAccountLinking.studySpaceSelectedStudent = null
    }
  })
}
jest.mock('@/store/useAccountLinkingStore', () => ({
  __esModule: true,
  default: { getState: () => mockAccountLinking }
}))

const makeError = (
  url: string,
  status: number,
  data: Record<string, unknown>,
  params?: Record<string, unknown>,
  method = 'get'
): AxiosError & { isSilent?: boolean } => {
  const config = { url, method, params, headers: new AxiosHeaders() } as InternalAxiosRequestConfig
  return new AxiosError('Request failed', 'ERR_BAD_REQUEST', config, undefined, {
    status,
    statusText: '',
    headers: {},
    config,
    data
  })
}

const linkNotFound = { status: 420, title: 'AccountLinkNotFound' }
const parentLinkRequired = { status: 403, title: 'ParentLinkRequired', errorKey: 'ParentLinkRequired' }

let now = 1_000_000
beforeEach(() => {
  jest.clearAllMocks()
  // Each test starts past the 30 s ParentLinkRequired throttle window of the previous one.
  now += 120_000
  jest.spyOn(Date, 'now').mockImplementation(() => now)
  mockAuth.user = { id: 7, roles: ['Parent'] }
  mockAuth.linkedStudentsLoadFailed = false
  mockSetUserCustom.mockResolvedValue(undefined)
  ;(currentScreen as jest.Mock).mockReturnValue('Notes')
  mockAccountLinking.studySpaceSelectedStudent = null
  mockAccountLinking.studySpaceLinkedStudents = []
})

describe('shouldHandleUnlinkedChild', () => {
  test('accept/5 error with no params is not an unlinked child', () => {
    expect(shouldHandleUnlinkedChild(makeError('accountlinks/accept/5', 404, { status: 404, title: 'AccountLinkNotFound' }, undefined, 'post'))).toBe(false)
  })

  test('GET notes with idLinkAccount is an unlinked child', () => {
    expect(shouldHandleUnlinkedChild(makeError('notes', 420, linkNotFound, { idLinkAccount: 3 }))).toBe(true)
  })

  test('another error code with idLinkAccount is not', () => {
    expect(shouldHandleUnlinkedChild(makeError('notes', 420, { status: 420, title: 'ExamNotFound' }, { idLinkAccount: 3 }))).toBe(false)
  })
})

describe('response interceptor', () => {
  test('3 parallel matching errors refresh the parent once and reset to Home once', async () => {
    let release: () => void = () => {}
    mockSetUserCustom.mockImplementation(() => new Promise<void>((resolve) => { release = resolve }))

    const errors = [1, 2, 3].map((i) => makeError(`notes/${i}`, 420, linkNotFound, { idLinkAccount: 3 }))
    const settled = Promise.allSettled(errors.map((e) => handleApiResponseError(e)))
    await Promise.resolve()
    release()
    const results = await settled

    expect(mockSetUserCustom).toHaveBeenCalledTimes(1)
    expect(reset).toHaveBeenCalledTimes(1)
    expect(reset).toHaveBeenCalledWith(Routes.Auth.Home)
    expect(results.every((r) => r.status === 'rejected')).toBe(true)
    expect(errors.every((e) => e.isSilent === true)).toBe(true)
  })

  test('unlink recovery that ends after logout does not reset to Home', async () => {
    let release: () => void = () => {}
    mockSetUserCustom.mockImplementation(() => new Promise<void>((resolve) => { release = resolve }))

    const error = makeError('notes', 420, linkNotFound, { idLinkAccount: 3 })
    const settled = handleApiResponseError(error).catch(() => undefined)
    await Promise.resolve()
    // logout while the refresh is in flight
    bumpSessionEpoch()
    mockAuth.user = null
    release()
    await settled

    expect(mockSetUserCustom).toHaveBeenCalledTimes(1)
    expect(reset).not.toHaveBeenCalled()
  })

  test('unlink recovery skips the reset when the user is gone even without an epoch change', async () => {
    let release: () => void = () => {}
    mockSetUserCustom.mockImplementation(() => new Promise<void>((resolve) => { release = resolve }))

    const settled = handleApiResponseError(makeError('notes', 420, linkNotFound, { idLinkAccount: 3 })).catch(() => undefined)
    await Promise.resolve()
    mockAuth.user = null
    release()
    await settled

    expect(reset).not.toHaveBeenCalled()
  })

  test('the accept/5 error is left to its caller: no recovery, no silencing, no toast', async () => {
    const error = makeError('accountlinks/accept/5', 404, { status: 404, title: 'AccountLinkNotFound' }, undefined, 'post')

    await expect(handleApiResponseError(error)).rejects.toBe(error)

    expect(mockSetUserCustom).not.toHaveBeenCalled()
    expect(reset).not.toHaveBeenCalled()
    expect(error.isSilent).toBeFalsy()
    expect(toast.error).not.toHaveBeenCalled()
    // The caller shows it: the 404 AccountLinkNotFound must reach the user translated, not as the raw code.
    const { getMessageFromError } = jest.requireActual<typeof import('@/utils/helpers')>('@/utils/helpers')
    const t = ((key: string) => `t:${key}`) as unknown as Parameters<typeof getMessageFromError>[0]
    expect(getMessageFromError(t, error)).toBe('t:account_link_not_found')
  })

  test('a refresh that fails during unlink recovery leaves the original error to the caller', async () => {
    mockSetUserCustom.mockRejectedValue(new Error('refresh failed'))
    const error = makeError('notes', 420, linkNotFound, { idLinkAccount: 3 })

    await expect(handleApiResponseError(error)).rejects.toBe(error)
    expect(error.isSilent).toBe(true)
  })

  test('unlinkedChildDroppedOnFailedRefresh: a refresh that cannot load the list still drops the unlinked child', async () => {
    // setUserCustom never throws: on a failed load it keeps the previous list (with the unlinked child) and sets the flag.
    mockSetUserCustom.mockImplementation(async () => {
      mockAuth.linkedStudentsLoadFailed = true
    })
    const error = makeError('notes', 420, linkNotFound, { idLinkAccount: 3 })

    await expect(handleApiResponseError(error)).rejects.toBe(error)

    expect(mockDropLinkedStudent).toHaveBeenCalledWith(3)
  })

  test('burstDropsEveryLink: parallel errors for different links in one burst drop each of them', async () => {
    let release: () => void = () => {}
    mockSetUserCustom.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = () => {
            mockAuth.linkedStudentsLoadFailed = true
            resolve()
          }
        })
    )
    const errors = [3, 4, 3].map((id) => makeError('notes', 420, linkNotFound, { idLinkAccount: id }))
    const settled = Promise.allSettled(errors.map((e) => handleApiResponseError(e)))
    await Promise.resolve()
    release()
    await settled

    expect(mockSetUserCustom).toHaveBeenCalledTimes(1)
    expect(mockDropLinkedStudent).toHaveBeenCalledTimes(2)
    expect(mockDropLinkedStudent).toHaveBeenCalledWith(3)
    expect(mockDropLinkedStudent).toHaveBeenCalledWith(4)
  })

  test('studySpaceChildCleared: a failed reload also clears the study-space child of the unlinked link', async () => {
    mockAccountLinking.studySpaceLinkedStudents = [{ id: 3, studentSuperId: 21 }, { id: 5, studentSuperId: 22 }]
    mockAccountLinking.studySpaceSelectedStudent = { id: 3, studentSuperId: 21 }
    mockSetUserCustom.mockImplementation(async () => {
      mockAuth.linkedStudentsLoadFailed = true
    })

    await expect(handleApiResponseError(makeError('notes', 420, linkNotFound, { idLinkAccount: 3 }))).rejects.toBeTruthy()

    expect(mockAccountLinking.studySpaceSelectedStudent).toBeNull()
    expect(mockAccountLinking.studySpaceLinkedStudents.map((s) => s.id)).toEqual([5])
  })

  test('studySpaceOtherChildKept: the study-space child of another link stays selected', async () => {
    mockAccountLinking.studySpaceLinkedStudents = [{ id: 5, studentSuperId: 22 }]
    mockAccountLinking.studySpaceSelectedStudent = { id: 5, studentSuperId: 22 }
    mockSetUserCustom.mockImplementation(async () => {
      mockAuth.linkedStudentsLoadFailed = true
    })

    await expect(handleApiResponseError(makeError('notes', 420, linkNotFound, { idLinkAccount: 3 }))).rejects.toBeTruthy()

    expect(mockAccountLinking.studySpaceSelectedStudent).toEqual({ id: 5, studentSuperId: 22 })
    expect(mockAccountLinking.setStudySpaceLinkedStudents).not.toHaveBeenCalled()
  })

  test('a refresh that loads the list does not drop anything itself', async () => {
    const error = makeError('notes', 420, linkNotFound, { idLinkAccount: 3 })

    await expect(handleApiResponseError(error)).rejects.toBe(error)

    expect(mockDropLinkedStudent).not.toHaveBeenCalled()
  })

  test('a logout resets the ParentLinkRequired throttle: the next session refreshes at once', async () => {
    const first = makeError('notes', 403, parentLinkRequired)
    await expect(handleApiResponseError(first)).rejects.toBe(first)
    expect(mockSetUserCustom).toHaveBeenCalledTimes(1)

    // logout (or a switch) starts a new session epoch
    bumpSessionEpoch()
    now += 1_000
    const second = makeError('notes', 403, parentLinkRequired)
    await expect(handleApiResponseError(second)).rejects.toBe(second)
    expect(mockSetUserCustom).toHaveBeenCalledTimes(2)
  })

  test('ParentLinkRequired is silent, refreshes at most once per 30 s and never resets to Home', async () => {
    const first = makeError('notes', 403, parentLinkRequired)
    const second = makeError('exam/9', 403, parentLinkRequired)

    await expect(handleApiResponseError(first)).rejects.toBe(first)
    now += 10_000
    await expect(handleApiResponseError(second)).rejects.toBe(second)

    expect(first.isSilent).toBe(true)
    expect(second.isSilent).toBe(true)
    expect(mockSetUserCustom).toHaveBeenCalledTimes(1)
    expect(reset).not.toHaveBeenCalled()

    now += 31_000
    const third = makeError('notes', 403, parentLinkRequired)
    await expect(handleApiResponseError(third)).rejects.toBe(third)
    expect(mockSetUserCustom).toHaveBeenCalledTimes(2)
  })

  test('RoleIsMissing on a ranking endpoint is treated as ParentLinkRequired for a parent', async () => {
    const error = makeError('subject/timers/ranking-data', 420, { status: 420, title: 'RoleIsMissing' }, {})

    await expect(handleApiResponseError(error)).rejects.toBe(error)

    expect(error.isSilent).toBe(true)
    expect(mockSetUserCustom).toHaveBeenCalledTimes(1)
    expect(reset).not.toHaveBeenCalled()
  })

  test('RoleIsMissing elsewhere is not silenced', async () => {
    const error = makeError('exam', 420, { status: 420, title: 'RoleIsMissing' })

    await expect(handleApiResponseError(error)).rejects.toBe(error)

    expect(error.isSilent).toBeFalsy()
    expect(mockSetUserCustom).not.toHaveBeenCalled()
  })
})

describe('forbidden with errorKey only', () => {
  test('forbiddenWithErrorKeyNoTitle: a 403 body with errorKey ParentLinkRequired and no title is handled and translated', async () => {
    const error = makeError('notes', 403, { status: 403, errorKey: 'ParentLinkRequired' })

    await expect(handleApiResponseError(error)).rejects.toBe(error)

    // Recognised as ParentLinkRequired from errorKey alone: silent, one background refresh, no Home reset.
    expect(error.isSilent).toBe(true)
    expect(mockSetUserCustom).toHaveBeenCalledTimes(1)
    expect(reset).not.toHaveBeenCalled()
    // A caller that shows it (not silenced) gets the translated message, never the raw code or a generic one.
    const { getErrorMessage, getMessageFromError } = jest.requireActual<typeof import('@/utils/helpers')>('@/utils/helpers')
    const t = ((key: string) => `t:${key}`) as unknown as Parameters<typeof getErrorMessage>[0]
    const shown = makeError('notes', 403, { status: 403, errorKey: 'ParentLinkRequired' })
    expect(getErrorMessage(t, shown)).toBe('t:parent_link_required')
    expect(getMessageFromError(t, shown)).toBe('t:parent_link_required')
  })
})

describe('linked students AppState retry', () => {
  test('appStateRetryDeduped: two active events within one retry start one setUserCustom', async () => {
    mockAuth.linkedStudentsLoadFailed = true
    let release: () => void = () => {}
    mockSetUserCustom.mockImplementation(() => new Promise<void>((resolve) => { release = resolve }))
    const onAppStateChange = createLinkedStudentsRetry(mockSetUserCustom)

    // iOS: active -> inactive -> active while the first retry is still loading.
    onAppStateChange('active')
    onAppStateChange('inactive')
    onAppStateChange('active')
    expect(mockSetUserCustom).toHaveBeenCalledTimes(1)
    expect(mockSetUserCustom).toHaveBeenCalledWith(mockAuth.user)

    release()
    await new Promise((r) => setImmediate(r))
    // Once it is done, a later foreground still retries while the list is not loaded.
    onAppStateChange('active')
    expect(mockSetUserCustom).toHaveBeenCalledTimes(2)
  })

  test('a failed retry frees the slot for the next foreground', async () => {
    mockAuth.linkedStudentsLoadFailed = true
    mockSetUserCustom.mockRejectedValueOnce(new Error('offline'))
    const onAppStateChange = createLinkedStudentsRetry(mockSetUserCustom)

    onAppStateChange('active')
    await new Promise((r) => setImmediate(r))
    onAppStateChange('active')

    expect(mockSetUserCustom).toHaveBeenCalledTimes(2)
  })

  test('nothing to retry when the list loaded', () => {
    const onAppStateChange = createLinkedStudentsRetry(mockSetUserCustom)
    onAppStateChange('active')
    expect(mockSetUserCustom).not.toHaveBeenCalled()
  })
})
