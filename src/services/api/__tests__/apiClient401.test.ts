import { beginSessionSwitch, endSessionSwitch } from '../sessionGuard'
import { bumpSessionEpoch } from '@/services/auth/sessionEpoch'
import { api } from '../apiClient'

const mockStorage: Record<string, string | undefined> = {}
jest.mock('@/utils/storage', () => ({
  getDataStorage: jest.fn(async (key: string) => mockStorage[key] ?? null),
  setDataStorage: jest.fn(async (key: string, value: string) => { mockStorage[key] = value }),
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
  getAccessToken: jest.fn(async () => mockStorage.ACCESS_TOKEN ?? null),
  getRefreshToken: jest.fn(async () => mockStorage.REFRESH_TOKEN ?? null),
}))
jest.mock('react-native-device-info', () => ({ getVersion: () => '1.0.0' }))
jest.mock('@/containers/Login/apiClients/authTokenService', () => ({
  apiRefreshToken: jest.fn(),
  apiBootstrapRefreshToken: jest.fn(),
  apiRevokeToken: jest.fn(() => Promise.resolve()),
}))
const { apiRefreshToken: mockApiRefreshToken, apiRevokeToken: mockApiRevokeToken } = jest.requireMock('@/containers/Login/apiClients/authTokenService')
jest.mock('@/services/socket', () => ({ updateSocketToken: jest.fn() }))
jest.mock('@/services/auth/deviceBinding', () => ({ discardRefreshTokenIfRestored: jest.fn(() => Promise.resolve()) }))
jest.mock('@/demoData/mockInterceptor', () => ({ applyMockAdapter: jest.fn(() => Promise.resolve()) }))
jest.mock('@/hooks/useActivityTracking', () => ({ trackErrorStandalone: jest.fn() }))
jest.mock('@/store/useAppStore', () => ({
  __esModule: true,
  default: { getState: () => ({ bundleVersion: '0' }) },
  waitForAppStoreHydration: jest.fn(() => Promise.resolve()),
}))

const mockLogout = jest.fn(() => Promise.resolve())
const mockAuthState: { user: unknown; logout: typeof mockLogout } = { user: null, logout: mockLogout }
jest.mock('@/store/useAuthStore', () => ({ __esModule: true, default: { getState: () => mockAuthState } }))

const mockGuest = { code: 'EXAM1', token: 'guest-token', domain: 'academy', isLearningSpace: false }
let mockGuestActive = false
let mockGuestTokenRoute = true
jest.mock('@/containers/GuestExam/utils/guestSession', () => ({
  getGuestSession: () => (mockGuestActive ? mockGuest : undefined),
  getGuestAcademyHeaders: () => ({}),
  isGuestAcademyOnlyRoute: () => false,
  isGuestTokenRoute: () => mockGuestTokenRoute,
}))
jest.mock('@/containers/GuestExam/utils/guestNavigation', () => ({ expireGuestSession: jest.fn(() => Promise.resolve()) }))
const { expireGuestSession: mockExpireGuestSession } = jest.requireMock('@/containers/GuestExam/utils/guestNavigation')

type SentConfig = { url?: string; headers: Record<string, string> }
let sent: SentConfig[] = []

/** Every first request answers 401; a retried request (sent with `a2`) answers 200. */
const install401Adapter = () => {
  api.defaults.adapter = async (config: any) => {
    sent.push({ url: config.url, headers: { ...config.headers } })
    if (config.headers.Authorization === 'Bearer a2') {
      return { data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config }
    }
    throw Object.assign(new Error('Unauthorized'), { config, response: { status: 401, data: {}, headers: {}, config } })
  }
}

const signInStudent = () => {
  mockAuthState.user = { id: 7, academyDomain: 'academy', isLearningSpace: false }
  mockStorage.ACCESS_TOKEN = 'a1'
  mockStorage.REFRESH_TOKEN = 'r1'
}

beforeEach(() => {
  jest.clearAllMocks()
  sent = []
  mockGuestActive = false
  mockGuestTokenRoute = true
  mockAuthState.user = null
  for (const k of Object.keys(mockStorage)) delete mockStorage[k]
  install401Adapter()
})

describe('apiClient 401 handling', () => {
  it('expires the guest session on a guest-token 401 and never refreshes', async () => {
    mockGuestActive = true

    await expect(api.get('guest-exams/EXAM1/questions')).rejects.toBeTruthy()

    expect(sent[0].headers.Authorization).toBe('Bearer guest-token')
    expect(mockExpireGuestSession).toHaveBeenCalledTimes(1)
    expect(mockApiRefreshToken).not.toHaveBeenCalled()
    expect(mockLogout).not.toHaveBeenCalled()
  })

  it('does not refresh or log the student out on a guest public 401', async () => {
    signInStudent()

    await expect(api.get('guest-exams/public/EXAM1', { guestPublic: true })).rejects.toBeTruthy()

    expect(mockApiRefreshToken).not.toHaveBeenCalled()
    expect(mockLogout).not.toHaveBeenCalled()
  })

  it('neither refreshes nor logs out on a 401 during an account switch', async () => {
    signInStudent()
    beginSessionSwitch()
    try {
      await expect(api.get('students/me')).rejects.toBeTruthy()
    } finally {
      endSessionSwitch()
    }

    expect(mockApiRefreshToken).not.toHaveBeenCalled()
    expect(mockLogout).not.toHaveBeenCalled()
  })

  it('refreshes once and retries a student 401 with the new token', async () => {
    signInStudent()
    mockApiRefreshToken.mockResolvedValueOnce({ data: { accessToken: 'a2', refreshToken: 'r2' } })

    const res = await api.get('students/me')

    expect(res.status).toBe(200)
    expect(mockApiRefreshToken).toHaveBeenCalledTimes(1)
    expect(sent.map(s => s.headers.Authorization)).toEqual(['Bearer a1', 'Bearer a2'])
    expect(mockStorage.REFRESH_TOKEN).toBe('r2')
  })

  it('does not retry a request sent before the session changed', async () => {
    signInStudent()
    api.defaults.adapter = async (config: any) => {
      sent.push({ url: config.url, headers: { ...config.headers } })
      // The session changes (account switch) while this request is in flight.
      bumpSessionEpoch()
      mockStorage.ACCESS_TOKEN = 'b1'
      throw Object.assign(new Error('Unauthorized'), { config, response: { status: 401, data: {}, headers: {}, config } })
    }

    await expect(api.get('students/me')).rejects.toBeTruthy()

    expect(sent).toHaveLength(1)
    expect(mockApiRefreshToken).not.toHaveBeenCalled()
    expect(mockLogout).not.toHaveBeenCalled()
  })

  it('a refresh rejected while switching does not log out', async () => {
    signInStudent()
    mockApiRefreshToken.mockImplementationOnce(async () => {
      beginSessionSwitch()
      throw Object.assign(new Error('Unauthorized'), { response: { status: 401 } })
    })

    try {
      await expect(api.get('students/me')).rejects.toBeTruthy()
    } finally {
      endSessionSwitch()
    }

    expect(mockLogout).not.toHaveBeenCalled()
  })

  it('a refresh that returns after the session changed writes no tokens and revokes them', async () => {
    signInStudent()
    mockApiRefreshToken.mockImplementationOnce(async () => {
      bumpSessionEpoch()
      return { data: { accessToken: 'a2', refreshToken: 'r2' } }
    })

    await expect(api.get('students/me')).rejects.toBeTruthy()

    expect(mockStorage.REFRESH_TOKEN).toBe('r1')
    expect(mockApiRevokeToken).toHaveBeenCalledWith('r2', 'academy', false)
    expect(mockLogout).not.toHaveBeenCalled()
  })

  it('sends no stored student token while a guest is active and nobody is signed in', async () => {
    mockGuestActive = true
    mockGuestTokenRoute = false
    mockStorage.ACCESS_TOKEN = 'leftover'
    api.defaults.adapter = async (config: any) => {
      sent.push({ url: config.url, headers: { ...config.headers } })
      return { data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config }
    }

    await api.get('students/me')

    expect(sent[0].headers.Authorization).toBeUndefined()
  })
})
