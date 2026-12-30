import { createElement } from 'react'
import type { AxiosResponse } from 'axios'
import { act, create } from 'react-test-renderer'
import { api } from '@/services/api/apiClient'
import { getTimeServerApi } from '@/services/api/timeService'
import { bumpSessionEpoch, getSessionEpoch } from '@/services/auth/sessionEpoch'
import { trackLogout } from '@/services/auth/logoutState'
import { performAcademySwitch, runSessionReplacement, type AcademySwitchDeps } from '@/layouts/hooks/academySwitch'
import { getTokenRotationsOfEpoch, recordTokenRotation } from '@/services/auth/tokenRotation'
import useLogin from '@/containers/Login/hooks/useLogin'

// Real apiClient + real performAcademySwitch (+ real useLogin, real setUserCustom where named): only the network
// (adapter), storage, navigation and the auth store are fakes.
const mockStorage: Record<string, string | undefined> = {}
jest.mock('@/utils/storage', () => ({
  getDataStorage: jest.fn(async (key: string) => mockStorage[key] ?? null),
  setDataStorage: jest.fn(async (key: string, value: string) => { mockStorage[key] = value }),
  removeDataStorage: jest.fn(async (key: string) => { delete mockStorage[key] }),
}))
jest.mock('@/utils/constants', () => ({
  ACADEMY_DOMAIN: 'ACADEMY_DOMAIN',
  ACCESS_TOKEN: 'ACCESS_TOKEN',
  REFRESH_TOKEN: 'REFRESH_TOKEN',
  KEEP_LOGIN: 'KEEP_LOGIN',
  APPLE_USER_KEY: 'APPLE_USER_KEY',
  AcademyHeaders: 'Academy-Headers',
  BASE_URL: 'https://api.test/',
  LANGUAGE: 'LANGUAGE',
  LEARNING_SPACE: 'LEARNING_SPACE',
  LanguageHeaders: 'Accept-Language',
  NoAcademyHeaders: 'No-Academy-Headers',
  STORE_UPDATE_REQUIRED: 'STORE_UPDATE_REQUIRED',
  OTA_UPDATE_REQUIRED: 'OTA_UPDATE_REQUIRED',
  UPDATE_REQUIRED: 'UPDATE_REQUIRED',
  DEMO_MODE_STORAGE_KEY: 'DEMO_MODE',
  DEMO_SESSION_BACKUP_STORAGE_KEY: 'DEMO_SESSION_BACKUP',
  getBiometricStorageKey: (id: string) => `BIOMETRIC_${id}`,
}))
jest.mock('@/utils/helpers', () => ({
  decodeJwtPayload: jest.fn(() => ({})),
  getCurrentRole: () => 'Student',
  getAccessToken: jest.fn(async () => mockStorage.ACCESS_TOKEN ?? null),
  getRefreshToken: jest.fn(async () => mockStorage.REFRESH_TOKEN ?? null),
  getAcademyDomain: jest.fn(async () => mockStorage.ACADEMY_DOMAIN ?? null),
  getErrorMessage: () => 'error',
  toast: { error: jest.fn(), success: jest.fn() },
}))
jest.mock('react-native-device-info', () => ({ getVersion: () => '1.0.0' }))
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: { signOut: jest.fn(() => Promise.resolve()) },
  isErrorWithCode: () => false,
  isSuccessResponse: () => false,
  statusCodes: {},
}))
jest.mock('@invertase/react-native-apple-authentication', () => ({ __esModule: true, default: {} }))
jest.mock('@/containers/Login/apiClients/accountService', () => ({
  apiLoginApple: jest.fn(),
  apiLoginGoogle: jest.fn(),
  apiLoginGoogleSuperAdmin: jest.fn(),
  apiLoginWithAccessToken: jest.fn(),
}))
const { apiLoginWithAccessToken: mockApiLoginWithAccessToken } = jest.requireMock('@/containers/Login/apiClients/accountService')
jest.mock('@/containers/Login/apiClients/authTokenService', () => ({
  apiRefreshToken: jest.fn(),
  apiBootstrapRefreshToken: jest.fn(),
  apiRevokeToken: jest.fn(() => Promise.resolve()),
}))
const { apiRefreshToken: mockApiRefreshToken, apiRevokeToken: mockApiRevokeToken } = jest.requireMock(
  '@/containers/Login/apiClients/authTokenService'
)
jest.mock('@/services/socket', () => ({ updateSocketToken: jest.fn(), disconnectSocket: jest.fn() }))
jest.mock('@/services/auth/deviceBinding', () => ({ discardRefreshTokenIfRestored: jest.fn(() => Promise.resolve()) }))
jest.mock('@/demoData/mockInterceptor', () => ({ applyMockAdapter: jest.fn(() => Promise.resolve()) }))
jest.mock('@/hooks/useActivityTracking', () => ({ trackErrorStandalone: jest.fn() }))
jest.mock('@/store/useAppStore', () => ({ __esModule: true, default: { getState: () => ({ bundleVersion: '0' }) } }))
jest.mock('@/containers/GuestExam/utils/guestSession', () => ({
  getGuestSession: () => undefined,
  getGuestAcademyHeaders: () => ({}),
  isGuestAcademyOnlyRoute: () => false,
  isGuestTokenRoute: () => false,
}))
jest.mock('@/containers/GuestExam/utils/guestNavigation', () => ({ expireGuestSession: jest.fn(() => Promise.resolve()) }))
jest.mock('@/navigators/NavigationHelpers', () => ({ currentScreen: jest.fn(() => 'Profile'), reset: jest.fn() }))
const { reset: mockReset } = jest.requireMock('@/navigators/NavigationHelpers')
// The switch request goes through the real api instance (and its 401 handling).
jest.mock('@/layouts/apiClients/academyServices', () => ({
  switchAcademy: () => jest.requireActual('@/services/api/apiClient').api.post('academy/switch'),
}))
// Only for the real store (staleSetUserCustomLoses).
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
// immer ships ESM only (not transformed by jest here): a shallow-draft stand-in is enough for setUserCustom's writes.
jest.mock('zustand/middleware/immer', () => ({
  immer: (init: any) => (set: any, get: any, store: any) =>
    init((recipe: any) => set((state: any) => { const draft = { ...state }; recipe(draft); return draft }), get, store),
}))
jest.mock('zustand/middleware', () => ({ persist: (init: unknown) => init, createJSONStorage: () => undefined }))
jest.mock('@pusher/pusher-websocket-react-native', () => ({ Pusher: { getInstance: jest.fn() } }))
jest.mock('@react-native-firebase/crashlytics', () => ({ __esModule: true, default: () => ({}) }))
jest.mock('@/utils/helpers/pusher', () => ({ autoReconnectPusher: jest.fn(), setPusherDisconnectRequested: jest.fn() }))
jest.mock('@/utils/biometricSession', () => ({ clearRecentBiometricAuth: jest.fn() }))
jest.mock('@/containers/AccountLinking/apiClients', () => ({ getLinkedStudentsForParentApi: jest.fn() }))
const { getLinkedStudentsForParentApi: mockGetLinkedStudents } = jest.requireMock('@/containers/AccountLinking/apiClients')

type FakeUser = { id: number; email: string; roles: string[]; academyDomain: string; isLearningSpace: boolean }
const userA: FakeUser = { id: 7, email: 's@example.com', roles: ['Parent'], academyDomain: 'academy-a', isLearningSpace: false }
const userB: FakeUser = { ...userA, academyDomain: 'academy-b' }
const academyB = { id: 4, name: 'B', image: '', domain: 'academy-b', roles: ['Parent'] }

const deferred = <T = void>() => {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r))
}

// The fake store. setUserCustom for the old academy waits on `slowUserA` (its linked-students call), so a stale
// refresh finishes after the switch's own setUserCustom: the overwrite the real store would make without guards.
const mockAuthState: Record<string, unknown> = {}
jest.mock('@/store/useAuthStore', () => {
  const useStore = (selector?: (s: Record<string, unknown>) => unknown) => (selector ? selector(mockAuthState) : mockAuthState)
  useStore.getState = () => mockAuthState
  return { __esModule: true, default: useStore }
})
let slowUserA = deferred()
const mockSetUserCustom = jest.fn(async (user: FakeUser | null) => {
  if (user?.academyDomain === 'academy-a') await slowUserA.promise
  mockAuthState.user = user
})
const mockLogout = jest.fn(async () => {
  bumpSessionEpoch()
  mockAuthState.user = null
  for (const k of Object.keys(mockStorage)) delete mockStorage[k]
})
const mockDropLinkedStudent = jest.fn()

type Route = (config: { url?: string; headers: Record<string, string>; params?: unknown }) => Promise<unknown> | unknown
let route: Route = () => undefined
const requestedUrls: string[] = []
const requestLog: { url?: string; method?: string; academy?: string; data?: unknown }[] = []
const writeStorage = async (key: string, value: string) => { mockStorage[key] = value }
const { setDataStorage: mockSetDataStorage } = jest.requireMock('@/utils/storage')
const ok = (config: unknown, data: unknown = { ok: true }) => ({ data, status: 200, statusText: 'OK', headers: {}, config })
const fail = (config: unknown, status: number, data: unknown = {}) =>
  Object.assign(new Error('Request failed'), { config, response: { status, data, headers: {}, config } })

beforeEach(() => {
  jest.clearAllMocks()
  for (const k of Object.keys(mockStorage)) delete mockStorage[k]
  mockStorage.ACCESS_TOKEN = 'a0'
  mockStorage.REFRESH_TOKEN = 'r0'
  mockStorage.ACADEMY_DOMAIN = 'academy-a'
  slowUserA = deferred()
  requestedUrls.length = 0
  requestLog.length = 0
  Object.assign(mockAuthState, {
    user: userA,
    logout: mockLogout,
    setUserCustom: mockSetUserCustom,
    dropLinkedStudent: mockDropLinkedStudent,
    linkedStudentsLoadFailed: true,
    selectedStudentSuperId: null,
    setSelectedStudentSuperId: jest.fn(),
    setSelectAcademy: jest.fn(),
    setLoading: jest.fn(),
    setHasEnteredSelectAcademy: jest.fn(),
    setRedirectUrl: jest.fn(),
    pendingRedirectUrl: null,
    pendingRedirectParams: null,
    setPendingRedirectUrl: jest.fn(),
  })
  route = () => undefined
  api.defaults.adapter = async (config: any) => {
    requestedUrls.push(config.url)
    requestLog.push({ url: config.url, method: config.method, academy: config.headers['Academy-Headers'], data: config.data })
    const result = await route(config)
    if (result) return result as AxiosResponse
    throw fail(config, 401)
  }
})

/** A fake login (the switch's `handleLoginAccessToken`) that stores session B when `finish` is called. */
const gatedLogin = () => {
  const gate = deferred()
  const handleLoginAccessToken = jest.fn(async () => {
    await gate.promise
    mockStorage.ACCESS_TOKEN = 'aB'
    mockStorage.REFRESH_TOKEN = 'rB'
    mockStorage.ACADEMY_DOMAIN = 'academy-b'
    await mockSetUserCustom(userB)
    return true
  })
  return { handleLoginAccessToken, finish: () => gate.resolve() }
}

it('auth/time from the role selection (signed in, no academy) carries the no-academy header the backend asks for', async () => {
  delete mockStorage.ACADEMY_DOMAIN
  let headers: Record<string, string> = {}
  route = (config) => {
    headers = config.headers
    return ok(config, { serverTime: 1 })
  }
  await getTimeServerApi()
  expect(headers['No-Academy-Headers']).toBe('true')
  expect(headers['Academy-Headers']).toBeUndefined()
})

/** The real useLogin, rendered in a host component. */
const renderLogin = () => {
  const ref: { current?: ReturnType<typeof useLogin> } = {}
  const Host = () => {
    ref.current = useLogin()
    return null
  }
  act(() => {
    create(createElement(Host))
  })
  return ref.current!
}

const startSwitch = (handleLoginAccessToken: AcademySwitchDeps['handleLoginAccessToken'], onError = jest.fn()) =>
  performAcademySwitch({ isLearningSpace: false, selectedAcademy: academyB }, { handleLoginAccessToken, onError })

describe('the academy-switch window', () => {
  test('refreshStartedDuringSwitchLogin: a refresh with A tokens resolving after B is stored keeps B, revokes A1', async () => {
    const switchReply = deferred()
    const refresh = deferred<{ data: { accessToken: string; refreshToken: string } }>()
    mockApiRefreshToken.mockImplementationOnce(() => refresh.promise)
    route = async (config) => {
      if (config.url === 'academy/switch') {
        await switchReply.promise
        return ok(config, { accessToken: 'switch-token' })
      }
      if (config.headers.Authorization === 'Bearer aB' && config.headers['Academy-Headers'] === 'academy-b') return ok(config)
      return undefined
    }
    const { handleLoginAccessToken, finish } = gatedLogin()

    const switching = startSwitch(handleLoginAccessToken)
    await flush()
    // Sent after the bump, with A's tokens: its 401 starts a refresh of A.
    const background = api.get('students/me')
    background.catch(() => {})
    await flush()
    expect(mockApiRefreshToken).toHaveBeenCalledTimes(1)
    switchReply.resolve()
    await flush()
    finish()
    expect(await switching).toBe(true)
    refresh.resolve({ data: { accessToken: 'aA1', refreshToken: 'rA1' } })
    await Promise.allSettled([background])

    expect(mockStorage.ACCESS_TOKEN).toBe('aB')
    expect(mockStorage.REFRESH_TOKEN).toBe('rB')
    expect(mockStorage.ACADEMY_DOMAIN).toBe('academy-b')
    expect(mockLogout).not.toHaveBeenCalled()
    expect(mockApiRevokeToken).toHaveBeenCalledWith('rA1', 'academy-a', false)
  })

  test('unlinkErrorDuringSwitch: AccountLinkNotFound for a request sent before the bump does not undo the switch', async () => {
    const staleReply = deferred()
    route = async (config) => {
      if (config.url === 'academy/switch') return ok(config, { accessToken: 'switch-token' })
      if (config.url === 'students/me') {
        await staleReply.promise
        throw fail(config, 420, { title: 'AccountLinkNotFound' })
      }
      return undefined
    }
    const stale = api.get('students/me', { params: { idLinkAccount: 5 } })
    stale.catch(() => {})
    await flush()
    const { handleLoginAccessToken, finish } = gatedLogin()

    const switching = startSwitch(handleLoginAccessToken)
    await flush()
    expect(handleLoginAccessToken).toHaveBeenCalledTimes(1)
    staleReply.resolve()
    await flush()
    finish()
    await flush()
    slowUserA.resolve()
    await Promise.allSettled([stale, switching])
    await flush()

    expect((mockAuthState.user as FakeUser).academyDomain).toBe('academy-b')
    expect(mockReset).not.toHaveBeenCalled()
    expect(mockDropLinkedStudent).not.toHaveBeenCalled()
  })

  test('parentLinkRequiredDuringSwitch: ParentLinkRequired during the switch runs no refresh', async () => {
    const staleReply = deferred()
    route = async (config) => {
      if (config.url === 'academy/switch') return ok(config, { accessToken: 'switch-token' })
      if (config.url === 'students/me') {
        await staleReply.promise
        throw fail(config, 403, { errorKey: 'ParentLinkRequired' })
      }
      return undefined
    }
    const stale = api.get('students/me')
    stale.catch(() => {})
    await flush()
    const { handleLoginAccessToken, finish } = gatedLogin()

    const switching = startSwitch(handleLoginAccessToken)
    await flush()
    staleReply.resolve()
    await flush()
    finish()
    await flush()
    slowUserA.resolve()
    await Promise.allSettled([stale, switching])
    await flush()

    expect(mockSetUserCustom).toHaveBeenCalledTimes(1)
    expect(mockSetUserCustom).toHaveBeenCalledWith(userB)
    expect((mockAuthState.user as FakeUser).academyDomain).toBe('academy-b')
  })

  test('logoutDuringSwitchLogin: a logout while the switch logs in stores nothing and leaves nobody signed in', async () => {
    route = async (config) => (config.url === 'academy/switch' ? ok(config, { accessToken: 'switch-token' }) : undefined)
    const loginReply = deferred<{ data: unknown }>()
    mockApiLoginWithAccessToken.mockImplementationOnce(() => loginReply.promise)
    const ref: { current?: ReturnType<typeof useLogin> } = {}
    const Host = () => {
      ref.current = useLogin()
      return null
    }
    act(() => {
      create(createElement(Host))
    })

    const switching = startSwitch(ref.current!.handleLoginAccessToken)
    await flush()
    expect(mockApiLoginWithAccessToken).toHaveBeenCalledTimes(1)
    await mockLogout()
    loginReply.resolve({ data: { token: 'aB', refreshToken: 'rB', user: userB, isFirstLogin: false } })
    expect(await switching).toBe(false)
    await flush()

    expect(mockStorage).toEqual({})
    expect(mockAuthState.user).toBeNull()
    expect(mockSetUserCustom).not.toHaveBeenCalled()
    expect(mockApiRevokeToken).toHaveBeenCalledWith('rB', 'academy-b', false)
  })

  test('switchAfterDrainLogout: a drained refresh that logs out ends the switch before it starts', async () => {
    const refresh = deferred<never>()
    mockApiRefreshToken.mockImplementationOnce(() => refresh.promise)
    const foreground = api.get('students/me')
    foreground.catch(() => {})
    await flush()
    expect(mockApiRefreshToken).toHaveBeenCalledTimes(1)
    const handleLoginAccessToken = jest.fn(async () => true)
    const onError = jest.fn()

    const switching = startSwitch(handleLoginAccessToken, onError)
    await flush()
    refresh.reject(Object.assign(new Error('Unauthorized'), { response: { status: 401 } }))

    expect(await switching).toBe(false)
    await Promise.allSettled([foreground])
    expect(mockLogout).toHaveBeenCalledTimes(1)
    expect(requestedUrls).not.toContain('academy/switch')
    expect(handleLoginAccessToken).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })
})

describe('setUserCustom (real store)', () => {
  test('staleSetUserCustomLoses: two calls resolving out of order leave the later call in the store', async () => {
    const store = jest.requireActual('@/store/useAuthStore').default
    const first = deferred<{ data: { data: unknown[] } }>()
    const second = deferred<{ data: { data: unknown[] } }>()
    mockGetLinkedStudents.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise)
    const childA = { id: 1, studentSuperId: 11, studentName: 'First' }
    const childB = { id: 2, studentSuperId: 22, studentName: 'Second' }

    const older = store.getState().setUserCustom({ ...userA, fullName: 'older' })
    const newer = store.getState().setUserCustom({ ...userA, fullName: 'newer' })
    second.resolve({ data: { data: [childB] } })
    await newer
    first.resolve({ data: { data: [childA] } })
    await older

    expect(store.getState().user.fullName).toBe('newer')
    expect(store.getState().linkedStudents).toEqual([childB])
    expect(store.getState().selectedStudentSuperId).toBe(22)
  })
})

describe('the academy-switch window (fix round 1)', () => {
  test('noCrossAcademyReplay: a request sent to A whose 401 resolves after the switch is not replayed in B', async () => {
    const switchReply = deferred()
    const staleReply = deferred()
    route = async (config) => {
      if (config.url === 'academy/switch') {
        await switchReply.promise
        return ok(config, { accessToken: 'switch-token' })
      }
      if (config.url === 'answers/submit') {
        if (config.headers['Academy-Headers'] === 'academy-b') throw fail(config, 420, { title: 'AccountLinkNotFound' })
        await staleReply.promise
        return undefined
      }
      return undefined
    }
    const { handleLoginAccessToken, finish } = gatedLogin()

    const switching = startSwitch(handleLoginAccessToken)
    await flush()
    // Sent after the bump, still with A's token and academy.
    const submit = api.post('answers/submit', { answer: 1 }, { params: { idLinkAccount: 5 } })
    submit.catch(() => {})
    await flush()
    switchReply.resolve()
    finish()
    expect(await switching).toBe(true)
    staleReply.resolve()
    const outcome = await Promise.allSettled([submit])
    await flush()

    expect(requestLog.filter((r) => r.url === 'answers/submit' && r.academy === 'academy-b')).toEqual([])
    expect(outcome[0]).toMatchObject({ status: 'rejected', reason: { isSilent: true } })
    expect(mockLogout).not.toHaveBeenCalled()
    expect(mockReset).not.toHaveBeenCalled()
    expect(mockDropLinkedStudent).not.toHaveBeenCalled()
  })

  test('sameAcademyReplay: a 401 with the academy still stored is replayed with the new token', async () => {
    mockApiRefreshToken.mockResolvedValueOnce({ data: { accessToken: 'a1', refreshToken: 'r1' } })
    route = async (config) => (config.headers.Authorization === 'Bearer a1' ? ok(config) : undefined)

    await expect(api.get('students/me')).resolves.toMatchObject({ status: 200 })
    expect(requestLog.map((r) => r.academy)).toEqual(['academy-a', 'academy-a'])
  })

  test('loginWaitsForRefresh: a refresh past its re-read stores first, the login tokens end up stored', async () => {
    const refresh = deferred<{ data: { accessToken: string; refreshToken: string } }>()
    mockApiRefreshToken.mockImplementationOnce(() => refresh.promise)
    route = async (config) => (config.headers.Authorization === 'Bearer a0' ? undefined : ok(config))
    const background = api.get('students/me')
    background.catch(() => {})
    await flush()
    expect(mockApiRefreshToken).toHaveBeenCalledTimes(1)
    // The refresh re-reads r0 (unchanged) and then waits on its first write.
    const refreshWrite = deferred()
    mockSetDataStorage.mockImplementationOnce(async (key: string, value: string) => {
      await refreshWrite.promise
      mockStorage[key] = value
    })
    refresh.resolve({ data: { accessToken: 'aA1', refreshToken: 'rA1' } })
    await flush()
    mockApiLoginWithAccessToken.mockResolvedValueOnce({ data: { token: 'aB', refreshToken: 'rB', user: userB, isFirstLogin: false } })
    const login = renderLogin().handleLoginAccessToken({ accessToken: 'switch-token', email: '', role: 'Parent', isMobile: true } as never, false, 'academy-b', false)
    await flush()
    refreshWrite.resolve()

    expect(await login).toBe(true)
    await Promise.allSettled([background])
    expect(mockStorage.ACCESS_TOKEN).toBe('aB')
    expect(mockStorage.REFRESH_TOKEN).toBe('rB')
    expect(mockStorage.ACADEMY_DOMAIN).toBe('academy-b')
  })

  test('staleMidWrite: a login overtaken between its writes puts back the keys it wrote', async () => {
    let current = true
    mockSetDataStorage
      .mockImplementationOnce(writeStorage)
      .mockImplementationOnce(async (key: string, value: string) => {
        await writeStorage(key, value)
        current = false
      })
    mockApiLoginWithAccessToken.mockResolvedValueOnce({ data: { token: 'aB', refreshToken: 'rB', user: userB, isFirstLogin: false } })

    const result = await renderLogin().handleLoginAccessToken(
      { accessToken: 'switch-token', email: '', role: 'Parent', isMobile: true } as never,
      false,
      'academy-b',
      false,
      undefined,
      false,
      { isCurrent: () => current }
    )

    expect(result).toBe(false)
    expect(mockStorage).toEqual({ ACCESS_TOKEN: 'a0', REFRESH_TOKEN: 'r0', ACADEMY_DOMAIN: 'academy-a' })
    expect(mockSetUserCustom).not.toHaveBeenCalled()
    expect(mockApiRevokeToken).toHaveBeenCalledWith('rB', 'academy-b', false)
    // Overtaken: the loading state belongs to whoever took over.
    expect(mockAuthState.setLoading).not.toHaveBeenCalledWith(false)
  })

  test('refreshRejectedDuringBracket: a 401 on the refresh while the switch logs in does not log out', async () => {
    const switchReply = deferred()
    const refresh = deferred<never>()
    mockApiRefreshToken.mockImplementationOnce(() => refresh.promise)
    route = async (config) => {
      if (config.url === 'academy/switch') {
        await switchReply.promise
        return ok(config, { accessToken: 'switch-token' })
      }
      return undefined
    }
    const { handleLoginAccessToken, finish } = gatedLogin()

    const switching = startSwitch(handleLoginAccessToken)
    await flush()
    const background = api.get('students/me')
    background.catch(() => {})
    await flush()
    switchReply.resolve()
    await flush()
    expect(handleLoginAccessToken).toHaveBeenCalledTimes(1)
    refresh.reject(Object.assign(new Error('Unauthorized'), { response: { status: 401 } }))
    await Promise.allSettled([background])
    finish()

    expect(await switching).toBe(true)
    expect(mockLogout).not.toHaveBeenCalled()
    expect(mockStorage.REFRESH_TOKEN).toBe('rB')
  })

  test('recoveryWaitsOutSwitch: AccountLinkNotFound for a request sent after the bump, answered mid-switch, runs no recovery', async () => {
    const switchReply = deferred()
    const staleReply = deferred()
    route = async (config) => {
      if (config.url === 'academy/switch') {
        await switchReply.promise
        return ok(config, { accessToken: 'switch-token' })
      }
      if (config.url === 'students/me') {
        await staleReply.promise
        throw fail(config, 420, { title: 'AccountLinkNotFound' })
      }
      return undefined
    }
    const { handleLoginAccessToken, finish } = gatedLogin()

    const switching = startSwitch(handleLoginAccessToken)
    await flush()
    // Same epoch as the switch: only the in-flight condition marks it stale.
    const sameEpoch = api.get('students/me', { params: { idLinkAccount: 5 } })
    sameEpoch.catch(() => {})
    await flush()
    switchReply.resolve()
    await flush()
    staleReply.resolve()
    await Promise.allSettled([sameEpoch])
    finish()
    slowUserA.resolve()
    expect(await switching).toBe(true)
    await flush()

    expect(mockSetUserCustom).toHaveBeenCalledTimes(1)
    expect((mockAuthState.user as FakeUser).academyDomain).toBe('academy-b')
    expect(mockReset).not.toHaveBeenCalled()
    expect(mockDropLinkedStudent).not.toHaveBeenCalled()
  })
})

describe('setUserCustom background (real store)', () => {
  const store = () => jest.requireActual('@/store/useAuthStore').default

  test('backgroundWritesCurrentUser: stores the user signed in now, not the object passed in', async () => {
    store().getState().setUser({ ...userA, fullName: 'current' })
    mockGetLinkedStudents.mockResolvedValueOnce({ data: { data: [] } })

    await store().getState().setUserCustom({ ...userA, fullName: 'captured' }, { background: true })

    expect(store().getState().user.fullName).toBe('current')
  })

  test('backgroundSkipsOtherUser: a different user signed in meanwhile keeps the store as it is', async () => {
    store().getState().setUser({ ...userA, fullName: 'current' })
    const list = deferred<{ data: { data: unknown[] } }>()
    mockGetLinkedStudents.mockImplementationOnce(() => list.promise)
    const before = store().getState().linkedStudents

    const background = store().getState().setUserCustom(userA, { background: true })
    store().getState().setUser({ ...userA, id: 99, fullName: 'other' })
    list.resolve({ data: { data: [{ id: 3, studentSuperId: 33 }] } })
    await background

    expect(store().getState().user).toMatchObject({ id: 99, fullName: 'other' })
    expect(store().getState().linkedStudents).toBe(before)
  })

  test('backgroundDoesNotCancelForeground: a later background call leaves the foreground result in place', async () => {
    store().getState().setUser({ ...userA, fullName: 'before' })
    const foregroundList = deferred<{ data: { data: unknown[] } }>()
    const backgroundList = deferred<{ data: { data: unknown[] } }>()
    mockGetLinkedStudents.mockImplementationOnce(() => foregroundList.promise).mockImplementationOnce(() => backgroundList.promise)
    const child = { id: 4, studentSuperId: 44, studentName: 'Foreground' }

    const foreground = store().getState().setUserCustom({ ...userA, fullName: 'foreground' })
    const background = store().getState().setUserCustom(userA, { background: true })
    backgroundList.resolve({ data: { data: [] } })
    await background
    foregroundList.resolve({ data: { data: [child] } })
    await foreground

    expect(store().getState().user.fullName).toBe('foreground')
    expect(store().getState().linkedStudents).toEqual([child])
  })
})

describe('the academy-switch window (deferred fixes)', () => {
  test('callerSetAcademyNotReplayed: a request sent with its own academy A whose 401 comes after B is stored is not replayed', async () => {
    const { toast: mockToast } = jest.requireMock('@/utils/helpers')
    const switchReply = deferred()
    const staleReply = deferred()
    route = async (config) => {
      if (config.url === 'academy/switch') {
        await switchReply.promise
        return ok(config, { accessToken: 'switch-token' })
      }
      if (config.url === 'account/info') {
        if (config.headers.Authorization === 'Bearer a0') await staleReply.promise
        return undefined
      }
      return undefined
    }
    const { handleLoginAccessToken, finish } = gatedLogin()

    const switching = startSwitch(handleLoginAccessToken)
    await flush()
    // Sent after the bump with A's token and an academy header the caller set (as getInfo does).
    const info = api.get('account/info', { headers: { 'Academy-Headers': 'academy-a' } })
    info.catch(() => {})
    await flush()
    switchReply.resolve()
    finish()
    expect(await switching).toBe(true)
    staleReply.resolve()
    const outcome = await Promise.allSettled([info])
    await flush()

    expect(requestLog.filter((r) => r.url === 'account/info')).toHaveLength(1)
    expect(outcome[0]).toMatchObject({ status: 'rejected', reason: { isSilent: true } })
    expect(mockLogout).not.toHaveBeenCalled()
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(mockStorage.REFRESH_TOKEN).toBe('rB')
  })

  test('logoutDuringSwitchLogin: a logout landing between the login writes leaves no session and revokes the pre-switch token', async () => {
    route = async (config) => (config.url === 'academy/switch' ? ok(config, { accessToken: 'switch-token' }) : undefined)
    mockApiLoginWithAccessToken.mockResolvedValueOnce({ data: { token: 'aB', refreshToken: 'rB', user: userB, isFirstLogin: false } })
    // The logout runs (and clears storage) while the login's REFRESH_TOKEN write is pending: that write lands after it.
    mockSetDataStorage.mockImplementationOnce(writeStorage).mockImplementationOnce(async (key: string, value: string) => {
      await mockLogout()
      await writeStorage(key, value)
    })

    const switching = startSwitch(renderLogin().handleLoginAccessToken)
    expect(await switching).toBe(false)
    await flush()

    expect(mockStorage.ACCESS_TOKEN).toBeUndefined()
    expect(mockStorage.REFRESH_TOKEN).toBeUndefined()
    expect(mockStorage.ACADEMY_DOMAIN).toBeUndefined()
    expect(mockAuthState.user).toBeNull()
    expect(mockApiRevokeToken).toHaveBeenCalledWith('r0', 'academy-a', false)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('rB', 'academy-b', false)
  })
})

describe('the academy-switch window (deferred fixes, round 1)', () => {
  test('logoutDuringSwitchLoginTracked: a tracked logout finishing after the login write leaves no session and revokes the pre-switch token', async () => {
    route = async (config) => (config.url === 'academy/switch' ? ok(config, { accessToken: 'switch-token' }) : undefined)
    mockApiLoginWithAccessToken.mockResolvedValueOnce({ data: { token: 'aB', refreshToken: 'rB', user: userB, isFirstLogin: false } })
    const logoutGate = deferred()
    const slowLogout = async () => {
      bumpSessionEpoch()
      await logoutGate.promise
      for (const k of Object.keys(mockStorage)) delete mockStorage[k]
      mockAuthState.user = null
    }
    // The logout starts (epoch bump) during the REFRESH_TOKEN write, which then finishes; it clears storage later.
    mockSetDataStorage.mockImplementationOnce(writeStorage).mockImplementationOnce(async (key: string, value: string) => {
      trackLogout(slowLogout())
      await writeStorage(key, value)
    })

    const switching = startSwitch(renderLogin().handleLoginAccessToken)
    await flush()
    logoutGate.resolve()
    expect(await switching).toBe(false)
    await flush()

    expect(mockStorage).toEqual({})
    expect(mockAuthState.user).toBeNull()
    expect(mockApiRevokeToken).toHaveBeenCalledWith('r0', 'academy-a', false)
  })

  test('refreshRotatedBeforeOvertakingLogout: a refresh the login waited for (r0 to r1) is revoked when a logout overtakes the switch', async () => {
    const switchReply = deferred()
    const refresh = deferred<{ data: { accessToken: string; refreshToken: string } }>()
    mockApiRefreshToken.mockImplementationOnce(() => refresh.promise)
    route = async (config) => {
      if (config.url === 'academy/switch') {
        await switchReply.promise
        return ok(config, { accessToken: 'switch-token' })
      }
      return config.headers.Authorization === 'Bearer a0' ? undefined : ok(config)
    }
    mockApiLoginWithAccessToken.mockResolvedValueOnce({ data: { token: 'aB', refreshToken: 'rB', user: userB, isFirstLogin: false } })
    // The logout runs while the login's REFRESH_TOKEN write is pending, so it finds no r1 to revoke (rB lands after).
    mockSetDataStorage.mockImplementation(async (key: string, value: string) => {
      if (key === 'REFRESH_TOKEN' && value === 'rB') await mockLogout()
      await writeStorage(key, value)
    })
    try {
      const switching = startSwitch(renderLogin().handleLoginAccessToken)
      await flush()
      const background = api.get('students/me')
      background.catch(() => {})
      await flush()
      expect(mockApiRefreshToken).toHaveBeenCalledTimes(1)
      switchReply.resolve()
      await flush()
      refresh.resolve({ data: { accessToken: 'a1', refreshToken: 'r1' } })
      expect(await switching).toBe(false)
      await Promise.allSettled([background])
      await flush()
    } finally {
      mockSetDataStorage.mockImplementation(writeStorage)
    }

    expect(mockStorage.REFRESH_TOKEN).toBeUndefined()
    expect(mockApiRevokeToken).toHaveBeenCalledWith('r1', 'academy-a', false)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('r0', 'academy-a', false)
  })

  test('academyChangedNoRefresh: a 401 of a request sent while another academy was stored runs no refresh', async () => {
    const reply = deferred()
    route = async (config) => {
      if (config.url === 'students/me') {
        await reply.promise
        return undefined
      }
      return ok(config)
    }
    const request = api.get('students/me')
    request.catch(() => {})
    await flush()
    mockStorage.ACADEMY_DOMAIN = 'academy-b'
    reply.resolve()
    const outcome = await Promise.allSettled([request])

    expect(outcome[0]).toMatchObject({ status: 'rejected', reason: { isSilent: true } })
    expect(mockApiRefreshToken).not.toHaveBeenCalled()
    expect(mockLogout).not.toHaveBeenCalled()
    expect(requestLog.filter((r) => r.url === 'students/me')).toHaveLength(1)
  })
})

describe('session flows and a running logout (final review)', () => {
  /** A tracked logout that clears the session when `release` is called (its teardown is not modelled). */
  const runningLogout = () => {
    const gate = deferred()
    trackLogout(
      (async () => {
        bumpSessionEpoch()
        await gate.promise
        for (const k of Object.keys(mockStorage)) delete mockStorage[k]
        mockAuthState.user = null
      })()
    )
    return { release: () => gate.resolve() }
  }

  test('switchWaitsForRunningLogout: a switch started while a logout runs does nothing once it is done', async () => {
    const logout = runningLogout()
    const handleLoginAccessToken = jest.fn(async () => true)

    const switching = startSwitch(handleLoginAccessToken)
    await flush()
    logout.release()

    expect(await switching).toBe(false)
    expect(requestedUrls).not.toContain('academy/switch')
    expect(handleLoginAccessToken).not.toHaveBeenCalled()
    expect(mockStorage).toEqual({})
  })

  test('replacementWaitsForRunningLogout: an invite accept started while a logout runs logs nobody in', async () => {
    const logout = runningLogout()
    const login = jest.fn(async () => true)

    const replacing = runSessionReplacement(login, { domain: 'academy-b', isLearningSpace: false })
    await flush()
    // Nothing is snapshotted or written while the logout still runs.
    expect(login).not.toHaveBeenCalled()
    logout.release()

    expect(await replacing).toBe(false)
    expect(login).not.toHaveBeenCalled()
    expect(mockStorage).toEqual({})
    expect(mockApiRevokeToken).not.toHaveBeenCalled()
  })

  test('quickReloginAfterLogout: a re-login before the overtaken login cleans up keeps its keys; r0 is revoked', async () => {
    route = async (config) => (config.url === 'academy/switch' ? ok(config, { accessToken: 'switch-token' }) : undefined)
    mockApiLoginWithAccessToken.mockResolvedValueOnce({ data: { token: 'aB', refreshToken: 'rB', user: userB, isFirstLogin: false } })
    const userC: FakeUser = { ...userB, id: 9, email: 'c@example.com' }
    // The logout starts during the login's last write (KEEP_LOGIN); it clears the session, the user signs in again into
    // the same academy at once. The tracked logout settles once the session is cleared (its teardown runs on alone).
    mockSetDataStorage
      .mockImplementationOnce(writeStorage)
      .mockImplementationOnce(writeStorage)
      .mockImplementationOnce(writeStorage)
      .mockImplementationOnce(async (key: string, value: string) => {
        await writeStorage(key, value)
        let cleared: () => void = () => {}
        trackLogout(new Promise<void>((resolve) => { cleared = resolve }))
        bumpSessionEpoch()
        for (const k of Object.keys(mockStorage)) delete mockStorage[k]
        mockAuthState.user = null
        cleared()
        Object.assign(mockStorage, { ACCESS_TOKEN: 'aC', REFRESH_TOKEN: 'rC', ACADEMY_DOMAIN: 'academy-b', KEEP_LOGIN: 'true' })
        mockAuthState.user = userC
      })

    const switching = startSwitch(renderLogin().handleLoginAccessToken)
    expect(await switching).toBe(false)
    await flush()

    // No put-back of the pre-switch academy (or removal of KEEP_LOGIN) over the new session.
    expect(mockStorage).toEqual({ ACCESS_TOKEN: 'aC', REFRESH_TOKEN: 'rC', ACADEMY_DOMAIN: 'academy-b', KEEP_LOGIN: 'true' })
    expect(mockAuthState.user).toBe(userC)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('r0', 'academy-a', false)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('rB', 'academy-b', false)
    expect(mockApiRevokeToken).not.toHaveBeenCalledWith('rC', expect.anything(), expect.anything())
  })

  test('switchAfterLogoutAndRelogin: a logout and a sign-in as someone else during the wait end the switch', async () => {
    const refresh = deferred<{ data: { accessToken: string; refreshToken: string } }>()
    mockApiRefreshToken.mockImplementationOnce(() => refresh.promise)
    const background = api.get('students/me')
    background.catch(() => {})
    await flush()
    expect(mockApiRefreshToken).toHaveBeenCalledTimes(1)
    const userC: FakeUser = { ...userA, id: 9, email: 'c@example.com', academyDomain: 'academy-c' }
    const handleLoginAccessToken = jest.fn(async () => true)

    // Started for A while A's refresh runs; A logs out and C signs in before the switch gets past its waits.
    const switching = startSwitch(handleLoginAccessToken)
    await flush()
    trackLogout(Promise.resolve())
    bumpSessionEpoch()
    for (const k of Object.keys(mockStorage)) delete mockStorage[k]
    Object.assign(mockStorage, { ACCESS_TOKEN: 'aC', REFRESH_TOKEN: 'rC', ACADEMY_DOMAIN: 'academy-c' })
    mockAuthState.user = userC
    refresh.resolve({ data: { accessToken: 'a1', refreshToken: 'r1' } })

    expect(await switching).toBe(false)
    await Promise.allSettled([background])
    expect(requestedUrls).not.toContain('academy/switch')
    expect(handleLoginAccessToken).not.toHaveBeenCalled()
    expect(mockAuthState.user).toBe(userC)
    expect(mockStorage.ACADEMY_DOMAIN).toBe('academy-c')
  })

  test('overtakenSwitchClearsRotations: after its revokes, a switch overtaken by a logout leaves no rotation history', async () => {
    route = async (config) => (config.url === 'academy/switch' ? ok(config, { accessToken: 'switch-token' }) : undefined)
    const logout = deferred()
    let switchEpoch = 0
    const handleLoginAccessToken = jest.fn(async () => {
      switchEpoch = getSessionEpoch()
      // A refresh of the previous session during the login, then a logout overtakes the switch.
      recordTokenRotation({ accessToken: 'a1', refreshToken: 'r1', replacedRefreshToken: 'r0' })
      trackLogout(logout.promise)
      bumpSessionEpoch()
      for (const k of Object.keys(mockStorage)) delete mockStorage[k]
      mockAuthState.user = null
      logout.resolve()
      return false
    })

    expect(await startSwitch(handleLoginAccessToken)).toBe(false)

    expect(mockApiRevokeToken).toHaveBeenCalledWith('r0', 'academy-a', false)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('r1', 'academy-a', false)
    expect(getTokenRotationsOfEpoch(switchEpoch)).toEqual([])
  })
})
