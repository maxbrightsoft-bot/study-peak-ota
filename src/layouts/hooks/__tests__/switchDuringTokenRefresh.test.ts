import { api } from '@/services/api/apiClient'
import { getLastTokenRotation } from '@/services/auth/tokenRotation'
import { performAcademySwitch } from '../academySwitch'

// Real apiClient + real performAcademySwitch: only the network (adapter), storage and the auth store are fakes.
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
  AcademyHeaders: 'Academy-Headers',
  BASE_URL: 'https://api.test/',
  LANGUAGE: 'LANGUAGE',
  LEARNING_SPACE: 'LEARNING_SPACE',
  LanguageHeaders: 'Accept-Language',
  NoAcademyHeaders: 'No-Academy-Headers',
  STORE_UPDATE_REQUIRED: 'STORE_UPDATE_REQUIRED',
  OTA_UPDATE_REQUIRED: 'OTA_UPDATE_REQUIRED',
  UPDATE_REQUIRED: 'UPDATE_REQUIRED',
}))
jest.mock('@/utils/helpers', () => ({
  decodeJwtPayload: jest.fn(() => ({})),
  getCurrentRole: () => 'Student',
  getAccessToken: jest.fn(async () => mockStorage.ACCESS_TOKEN ?? null),
  getRefreshToken: jest.fn(async () => mockStorage.REFRESH_TOKEN ?? null),
}))
jest.mock('react-native-device-info', () => ({ getVersion: () => '1.0.0' }))
jest.mock('@/containers/Login/apiClients/authTokenService', () => ({
  apiRefreshToken: jest.fn(),
  apiBootstrapRefreshToken: jest.fn(),
  apiRevokeToken: jest.fn(() => Promise.resolve()),
}))
const { apiRefreshToken: mockApiRefreshToken } = jest.requireMock('@/containers/Login/apiClients/authTokenService')
jest.mock('@/services/socket', () => ({ updateSocketToken: jest.fn() }))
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
// The switch request goes through the real api instance (and its 401 handling).
jest.mock('@/layouts/apiClients/academyServices', () => ({
  switchAcademy: () => jest.requireActual('@/services/api/apiClient').api.post('academy/switch'),
}))

const mockLogout = jest.fn(() => Promise.resolve())
const mockAuthState: Record<string, unknown> = {}
jest.mock('@/store/useAuthStore', () => ({ __esModule: true, default: { getState: () => mockAuthState } }))

let failSwitch = false
const installAdapter = () => {
  api.defaults.adapter = async (config: any) => {
    if (config.url === 'academy/switch' && failSwitch) {
      throw Object.assign(new Error('Network Error'), { config })
    }
    if (config.headers.Authorization === 'Bearer a2') {
      const data = config.url === 'academy/switch' ? { accessToken: 'switch-token' } : { ok: true }
      return { data, status: 200, statusText: 'OK', headers: {}, config }
    }
    throw Object.assign(new Error('Unauthorized'), { config, response: { status: 401, data: {}, headers: {}, config } })
  }
}

const academyB = { id: 4, name: 'B', image: '', domain: 'academy-b', roles: ['Student'] }
const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r))
}

beforeEach(() => {
  jest.clearAllMocks()
  failSwitch = false
  for (const k of Object.keys(mockStorage)) delete mockStorage[k]
  mockStorage.ACCESS_TOKEN = 'a1'
  mockStorage.REFRESH_TOKEN = 'r1'
  mockStorage.ACADEMY_DOMAIN = 'academy-a'
  Object.assign(mockAuthState, {
    user: { id: 7, email: 's@example.com', roles: ['Student'], academyDomain: 'academy-a', isLearningSpace: false },
    logout: mockLogout,
    selectedStudentSuperId: null,
    setSelectedStudentSuperId: jest.fn(),
    setSelectAcademy: jest.fn(),
  })
  installAdapter()
})

/** A foreground request 401s and starts a token refresh that stays pending until `rotate` is called. */
const startPendingRefresh = async () => {
  let rotate: () => void = () => {}
  mockApiRefreshToken.mockImplementationOnce(
    () => new Promise((resolve) => { rotate = () => resolve({ data: { accessToken: 'a2', refreshToken: 'r2' } }) })
  )
  const foreground = api.get('students/me')
  await flush()
  expect(mockApiRefreshToken).toHaveBeenCalledTimes(1)
  return { foreground, rotate: () => rotate() }
}

describe('a switch started during a token refresh', () => {
  test('waits for the refresh: its own 401 does not join a refresh it invalidated, and nobody is logged out', async () => {
    const { foreground, rotate } = await startPendingRefresh()
    const handleLoginAccessToken = jest.fn(async () => true)

    const switching = performAcademySwitch(
      { isLearningSpace: false, selectedAcademy: academyB },
      { handleLoginAccessToken, onError: jest.fn() }
    )
    await flush()
    rotate()

    expect(await switching).toBe(true)
    await expect(foreground).resolves.toMatchObject({ status: 200 })
    expect(handleLoginAccessToken).toHaveBeenCalledTimes(1)
    expect(mockLogout).not.toHaveBeenCalled()
    // Rotated before the switch's epoch bump: it belongs to the earlier session and is not reported any more.
    expect(getLastTokenRotation()).toBeNull()
  })

  test('a refresh records which refresh token it replaced, for the session it ran in', async () => {
    const { foreground, rotate } = await startPendingRefresh()
    rotate()
    await foreground

    expect(getLastTokenRotation()).toEqual({ accessToken: 'a2', refreshToken: 'r2', replacedRefreshToken: 'r1' })
  })

  test('a switch that fails keeps the rotated refresh token in storage', async () => {
    failSwitch = true
    const { foreground, rotate } = await startPendingRefresh()

    const switching = performAcademySwitch(
      { isLearningSpace: false, selectedAcademy: academyB },
      { handleLoginAccessToken: jest.fn(async () => true), onError: jest.fn() }
    )
    await flush()
    rotate()

    expect(await switching).toBe(false)
    await Promise.allSettled([foreground])
    expect(mockStorage.REFRESH_TOKEN).toBe('r2')
    expect(mockStorage.ACCESS_TOKEN).toBe('a2')
    expect(mockLogout).not.toHaveBeenCalled()
  })
})
