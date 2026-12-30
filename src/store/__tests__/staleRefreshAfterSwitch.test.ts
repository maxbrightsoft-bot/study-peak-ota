import { UserResponse } from '@/utils/types'
import { performAcademySwitch } from '@/layouts/hooks/academySwitch'
import useAuthStore from '../useAuthStore'
import useAccountLinkingStore from '../useAccountLinkingStore'

// jest-expo does not transform immer's ESM build; a shallow draft is enough for these setters.
jest.mock('zustand/middleware/immer', () => ({
  immer:
    (initializer: (set: unknown, get: unknown, api: unknown) => unknown) =>
    (set: (fn: (s: object) => object) => void, get: unknown, api: unknown) =>
      initializer(
        (partial: unknown) =>
          set((state: object) => {
            if (typeof partial !== 'function') return { ...state, ...(partial as object) }
            const draft: Record<string, unknown> = { ...state }
            const result: unknown = Reflect.apply(partial, undefined, [draft])
            return (result as object | undefined) ?? draft
          }),
        get,
        api
      )
}))

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('@pusher/pusher-websocket-react-native', () => ({ Pusher: { getInstance: jest.fn() } }))
jest.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: { signOut: jest.fn(() => Promise.resolve()) } }))
jest.mock('@react-native-firebase/crashlytics', () => () => ({ setUserId: jest.fn(), setAttributes: jest.fn() }))
jest.mock('@/services/socket', () => ({ disconnectSocket: jest.fn() }))
jest.mock('@/services/api/apiClient', () => ({
  api: { post: jest.fn() },
  waitForPendingTokenRefresh: () => Promise.resolve()
}))
jest.mock('@/services/auth/deviceBinding', () => ({ discardRefreshTokenIfRestored: jest.fn() }))
jest.mock('@/containers/Login/apiClients/authTokenService', () => ({ apiRevokeToken: jest.fn(() => Promise.resolve()) }))
jest.mock('@/utils/helpers/pusher', () => ({
  autoReconnectPusher: jest.fn(),
  setPusherDisconnectRequested: jest.fn()
}))
jest.mock('@/utils/helpers', () => ({
  getRefreshToken: jest.fn(() => Promise.resolve(null)),
  getCurrentRole: () => 'Parent',
  getMessageFromError: jest.fn(),
  checkIsStudent: jest.fn(),
  toast: { error: jest.fn(), dismiss: jest.fn() }
}))
jest.mock('@/utils/storage', () => ({
  getDataStorage: jest.fn(() => Promise.resolve(null)),
  setDataStorage: jest.fn(() => Promise.resolve()),
  removeDataStorage: jest.fn(() => Promise.resolve())
}))
jest.mock('@/containers/AccountLinking/apiClients', () => ({
  getLinkedStudentsForParentApi: jest.fn(),
  getWaitingApprovalLinkRequestsApi: jest.fn(),
  checkUnsyncedAccountLinksApi: jest.fn()
}))
jest.mock('@/layouts/apiClients/academyServices', () => ({ switchAcademy: jest.fn() }))
jest.mock('@/languages/i18n', () => ({ __esModule: true, default: { t: jest.fn() } }))

const { getLinkedStudentsForParentApi: getLinked, checkUnsyncedAccountLinksApi: checkUnsynced } = jest.requireMock(
  '@/containers/AccountLinking/apiClients'
) as Record<string, jest.Mock>
const { switchAcademy: mockSwitchAcademy } = jest.requireMock('@/layouts/apiClients/academyServices') as Record<
  string,
  jest.Mock
>

const parentA = { id: 7, email: 'p@example.com', roles: ['Parent'], academyDomain: 'academy-a' } as unknown as UserResponse
const parentB = { ...parentA, academyDomain: 'academy-b' } as UserResponse
const academyB = { id: 4, name: 'B', image: '', domain: 'academy-b', roles: ['Parent'] }
const oldList = [{ id: 11, studentSuperId: 21, studentName: 'Old child' }]
const newList = [{ id: 31, studentSuperId: 41, studentName: 'New child' }]

beforeEach(() => {
  jest.clearAllMocks()
  jest.spyOn(console, 'error').mockImplementation(() => {})
  useAuthStore.setState({
    user: parentA,
    linkedStudents: oldList,
    parentViewMode: null,
    selectedStudentSuperId: 21,
    isUserCustomLoaded: true,
    linkedStudentsLoadFailed: false
  })
})

describe('staleRefreshAfterSwitch', () => {
  test('a background refresh that resolves after an academy switch does not overwrite the new session', async () => {
    let resolveOld: (v: unknown) => void = () => {}
    getLinked.mockImplementationOnce(() => new Promise((r) => { resolveOld = r }))
    const staleRefresh = useAuthStore.getState().setUserCustom(parentA)

    getLinked.mockResolvedValueOnce({ data: { data: newList } })
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    const handleLoginAccessToken = jest.fn(async () => {
      await useAuthStore.getState().setUserCustom(parentB)
      return true
    })

    const ok = await performAcademySwitch(
      { isLearningSpace: false, selectedAcademy: academyB, targetRole: 'Parent' as never, targetChild: { studentSuperId: 41 } },
      { handleLoginAccessToken, onError: jest.fn() }
    )
    expect(ok).toBe(true)

    resolveOld({ data: { data: oldList } })
    await staleRefresh

    const s = useAuthStore.getState()
    expect(s.user?.academyDomain).toBe('academy-b')
    expect(s.linkedStudents).not.toEqual(oldList)
    expect(s.selectedStudentSuperId).toBe(41)
  })

  test('syncParentLinkedStudents resolving after a switch writes nothing', async () => {
    let resolveOld: (v: unknown) => void = () => {}
    getLinked.mockImplementationOnce(() => new Promise((r) => { resolveOld = r }))
    const staleSync = useAuthStore.getState().syncParentLinkedStudents()

    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    getLinked.mockResolvedValueOnce({ data: { data: newList } })
    await performAcademySwitch(
      { isLearningSpace: false, selectedAcademy: academyB, targetRole: 'Parent' as never, targetChild: { studentSuperId: 41 } },
      {
        handleLoginAccessToken: async () => {
          await useAuthStore.getState().setUserCustom(parentB)
          return true
        },
        onError: jest.fn()
      }
    )

    resolveOld({ data: { data: oldList } })
    await staleSync

    expect(useAuthStore.getState().linkedStudents).toEqual(newList)
    expect(useAuthStore.getState().selectedStudentSuperId).toBe(41)
  })
})

describe('unsyncedCheckAfterLogout', () => {
  test('an unsynced-links answer that arrives after logout leaves no "!" state', async () => {
    let resolve: (v: unknown) => void = () => {}
    checkUnsynced.mockImplementation(() => new Promise((r) => { resolve = r }))

    const pending = useAccountLinkingStore.getState().checkUnsyncedLinksApi()
    await useAuthStore.getState().logout()
    resolve({ data: { data: true } })
    await pending

    expect(useAccountLinkingStore.getState().hasUnsyncedLinks).toBe(false)
  })
})
