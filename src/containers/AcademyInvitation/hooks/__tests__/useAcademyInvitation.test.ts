import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import { getSessionEpoch } from '@/services/auth/sessionEpoch'
import { isSessionSwitching } from '@/services/api/sessionGuard'
import { recordTokenRotation } from '@/services/auth/tokenRotation'
import useAcademyInvitation from '../useAcademyInvitation'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
const mockNavigate = jest.fn()
jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({ params: { domain: 'academy-b', token: 'invite-token' } }),
  useNavigation: () => ({ navigate: mockNavigate })
}))
jest.mock('@/navigators/RouteName', () => ({ Routes: { Auth: { Home: 'Home' } } }))

const mockStorage: Record<string, string | undefined> = {}
jest.mock('@/utils/storage', () => ({
  getDataStorage: jest.fn(async (key: string) => mockStorage[key] ?? null),
  setDataStorage: jest.fn(async (key: string, value: string) => {
    mockStorage[key] = value
  }),
  removeDataStorage: jest.fn(async (key: string) => {
    delete mockStorage[key]
  })
}))
jest.mock('@/utils/constants', () => ({
  ACADEMY_DOMAIN: 'ACADEMY_DOMAIN',
  ACCESS_TOKEN: 'ACCESS_TOKEN',
  REFRESH_TOKEN: 'REFRESH_TOKEN',
  LEARNING_SPACE: 'LEARNING_SPACE'
}))
jest.mock('@/utils/helpers', () => ({
  getErrorMessage: (_t: unknown, e: Error) => e?.message,
  getCurrentRole: () => 'Student',
  getAccessToken: jest.fn(async () => mockStorage.ACCESS_TOKEN ?? null),
  getRefreshToken: jest.fn(async () => mockStorage.REFRESH_TOKEN ?? null),
  getAcademyDomain: jest.fn(async () => mockStorage.ACADEMY_DOMAIN ?? null),
  getLearningSpace: jest.fn(async () => !!mockStorage.LEARNING_SPACE)
}))

let releaseRefresh: () => void = () => {}
const mockWaitForPendingTokenRefresh = jest.fn(
  () =>
    new Promise<void>((resolve) => {
      releaseRefresh = resolve
    })
)
jest.mock('@/services/api/apiClient', () => ({
  waitForPendingTokenRefresh: () => mockWaitForPendingTokenRefresh()
}))
jest.mock('@/layouts/apiClients/academyServices', () => ({ switchAcademy: jest.fn() }))
jest.mock('@/services/api/academyService', () => ({
  acceptEmailInvitations: jest.fn(() => Promise.resolve({ data: { accessToken: 'invite-access', email: 's@example.com' } })),
  getAcademyByDomainApi: jest.fn(() => Promise.resolve({ data: { id: 9, domain: 'academy-b' } }))
}))
jest.mock('@/containers/Login/apiClients/authTokenService', () => ({ apiRevokeToken: jest.fn(() => Promise.resolve()) }))
const { apiRevokeToken: mockApiRevokeToken } = jest.requireMock('@/containers/Login/apiClients/authTokenService')

const mockHandleLoginAccessToken = jest.fn()
jest.mock('@/containers/Login/hooks/useLogin', () => ({
  __esModule: true,
  default: () => ({ handleLoginAccessToken: (...args: unknown[]) => mockHandleLoginAccessToken(...args) })
}))
const mockAuthState: Record<string, unknown> = {}
jest.mock('@/store/useAuthStore', () => ({ __esModule: true, default: { getState: () => mockAuthState } }))

const flush = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r))
}

const mount = async () => {
  await act(async () => {
    create(
      createElement(() => {
        useAcademyInvitation()
        return null
      })
    )
    await flush()
  })
}

const release = async () => {
  await act(async () => {
    releaseRefresh()
    await flush()
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  for (const key of Object.keys(mockStorage)) delete mockStorage[key]
  // Signed in without an academy (the only state the invite link is accepted from): A0 / R0.
  Object.assign(mockStorage, { ACCESS_TOKEN: 'a0', REFRESH_TOKEN: 'r0' })
  Object.assign(mockAuthState, { user: { id: 1, email: 's@example.com', academyDomain: '', isLearningSpace: false } })
})

describe('academy invitation accept', () => {
  test('invitationAcceptBumpsEpoch: waits for the pending refresh, bumps the epoch, brackets the login and revokes R0', async () => {
    const epochBefore = getSessionEpoch()
    let seenDuringLogin: { epoch: number; switching: boolean } | null = null
    mockHandleLoginAccessToken.mockImplementation(async (...args: unknown[]) => {
      seenDuringLogin = { epoch: getSessionEpoch(), switching: isSessionSwitching() }
      // The login stores the new session.
      Object.assign(mockStorage, { ACCESS_TOKEN: 'a1', REFRESH_TOKEN: 'r1', ACADEMY_DOMAIN: 'academy-b' })
      const opts = args[6] as { isCurrent?: () => boolean } | undefined
      expect(opts?.isCurrent?.()).toBe(true)
      return true
    })

    await mount()
    // The refresh in flight belongs to the current session: nothing happens before it is done.
    expect(mockWaitForPendingTokenRefresh).toHaveBeenCalled()
    expect(getSessionEpoch()).toBe(epochBefore)
    expect(mockHandleLoginAccessToken).not.toHaveBeenCalled()

    await release()

    expect(seenDuringLogin).toEqual({ epoch: epochBefore + 1, switching: true })
    expect(isSessionSwitching()).toBe(false)
    expect(mockHandleLoginAccessToken).toHaveBeenCalledTimes(1)
    expect(mockHandleLoginAccessToken.mock.calls[0][0]).toEqual(
      expect.objectContaining({ accessToken: 'invite-access', role: 'Student', isMobile: true })
    )
    expect(mockApiRevokeToken).toHaveBeenCalledTimes(1)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('r0', '', false)
  })

  test('invitationAcceptBumpsEpoch: a failed login puts back the four keys and revokes the half-stored token', async () => {
    mockHandleLoginAccessToken.mockImplementation(async () => {
      // Stored the new tokens, then failed and cleared the academy.
      Object.assign(mockStorage, { ACCESS_TOKEN: 'a1', REFRESH_TOKEN: 'r1', LEARNING_SPACE: 'true' })
      return false
    })

    await mount()
    await release()

    expect(mockStorage).toEqual({ ACCESS_TOKEN: 'a0', REFRESH_TOKEN: 'r0' })
    expect(isSessionSwitching()).toBe(false)
    expect(mockApiRevokeToken).toHaveBeenCalledTimes(1)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('r1', 'academy-b', false)
  })

  test('putBackFollowsChainFromFirstRead: a refresh between the two reads, then another during the login', async () => {
    const { getRefreshToken: mockGetRefreshToken } = jest.requireMock('@/utils/helpers')
    mockGetRefreshToken.mockImplementationOnce(async () => {
      // Read R0; a refresh then stores R0' before the snapshot reads the keys.
      recordTokenRotation({ accessToken: 'a0b', refreshToken: 'r0b', replacedRefreshToken: 'r0' })
      Object.assign(mockStorage, { ACCESS_TOKEN: 'a0b', REFRESH_TOKEN: 'r0b' })
      return 'r0'
    })
    mockHandleLoginAccessToken.mockImplementation(async () => {
      // The previous session rotates again (R0' -> R0'', chain start R0), then the login stores R1 and fails.
      recordTokenRotation({ accessToken: 'a0c', refreshToken: 'r0c', replacedRefreshToken: 'r0b' })
      Object.assign(mockStorage, { ACCESS_TOKEN: 'a1', REFRESH_TOKEN: 'r1' })
      return false
    })

    await mount()
    await release()

    // The live end of the previous chain is put back, not the snapshot's R0' (already rotated).
    expect(mockStorage).toEqual({ ACCESS_TOKEN: 'a0c', REFRESH_TOKEN: 'r0c' })
    expect(mockApiRevokeToken).toHaveBeenCalledTimes(1)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('r1', 'academy-b', false)
  })

  test('a logout during the login: R0 is revoked once the logout is done, nothing is put back', async () => {
    mockHandleLoginAccessToken.mockImplementation(async () => {
      // logout: bumps the epoch, clears the session and the user
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@/services/auth/sessionEpoch').bumpSessionEpoch()
      for (const key of Object.keys(mockStorage)) delete mockStorage[key]
      mockAuthState.user = null
      return false
    })

    await mount()
    await release()

    expect(mockStorage).toEqual({})
    expect(mockApiRevokeToken).toHaveBeenCalledWith('r0', '', false)
  })
})
