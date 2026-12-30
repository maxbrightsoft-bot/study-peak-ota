import { bumpSessionEpoch } from '@/services/auth/sessionEpoch'
import { clearTokenRotation, recordTokenRotation } from '@/services/auth/tokenRotation'
import { performAcademySwitch } from '../academySwitch'

jest.mock('@/layouts/apiClients/academyServices', () => ({ switchAcademy: jest.fn() }))
const { switchAcademy: mockSwitchAcademy } = jest.requireMock('@/layouts/apiClients/academyServices')
jest.mock('@/containers/Login/apiClients/authTokenService', () => ({ apiRevokeToken: jest.fn(() => Promise.resolve()) }))
const { apiRevokeToken: mockApiRevokeToken } = jest.requireMock('@/containers/Login/apiClients/authTokenService')
jest.mock('@/utils/helpers', () => ({
  getRefreshToken: jest.fn(),
  getCurrentRole: () => 'Parent'
}))
const { getRefreshToken: mockGetRefreshToken } = jest.requireMock('@/utils/helpers')
const mockStorage = new Map<string, string>()
let mockOnStorageWrite: (() => void) | null = null
jest.mock('@/utils/storage', () => ({
  getDataStorage: jest.fn((key: string) => Promise.resolve(mockStorage.get(key) ?? null)),
  setDataStorage: jest.fn((key: string, value: string) => {
    mockStorage.set(key, value)
    mockOnStorageWrite?.()
    return Promise.resolve()
  }),
  removeDataStorage: jest.fn((key: string) => {
    mockStorage.delete(key)
    mockOnStorageWrite?.()
    return Promise.resolve()
  })
}))
jest.mock('@/utils/constants', () => ({
  ACADEMY_DOMAIN: 'ACADEMY_DOMAIN',
  LEARNING_SPACE: 'LEARNING_SPACE',
  ACCESS_TOKEN: 'ACCESS_TOKEN',
  REFRESH_TOKEN: 'REFRESH_TOKEN'
}))
jest.mock('@/services/api/apiClient', () => ({ waitForPendingTokenRefresh: () => Promise.resolve() }))

const mockState: Record<string, unknown> = {}
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: { getState: () => mockState }
}))

const CHILD_A = 21
const CHILD_B = 22
const academy = { id: 3, name: 'Sample', image: '', domain: 'sample', roles: ['Parent'] }

const handleLoginAccessToken = jest.fn()
const onError = jest.fn()
const deps = { handleLoginAccessToken, onError }

const switchToChildB = () =>
  performAcademySwitch(
    { isLearningSpace: false, selectedAcademy: academy, targetRole: 'Parent' as never, targetChild: { studentSuperId: CHILD_B } },
    deps
  )

beforeEach(() => {
  jest.clearAllMocks()
  mockSwitchAcademy.mockReset()
  mockOnStorageWrite = null
  mockStorage.clear()
  mockStorage.set('ACADEMY_DOMAIN', 'other')
  Object.assign(mockState, {
    user: { id: 1, email: 'p@example.com', roles: ['Parent'], academyDomain: 'other' },
    selectedStudentSuperId: CHILD_A,
    setSelectedStudentSuperId: jest.fn((id: number | null) => {
      mockState.selectedStudentSuperId = id
    }),
    setSelectAcademy: jest.fn()
  })
  mockGetRefreshToken.mockResolvedValue('old-refresh')
})

describe('switchChildRollback', () => {
  test('switchAcademy rejecting after picking child B keeps child A', async () => {
    mockSwitchAcademy.mockRejectedValue(new Error('Network Error'))

    const ok = await switchToChildB()

    expect(ok).toBe(false)
    expect(mockState.selectedStudentSuperId).toBe(CHILD_A)
    expect(handleLoginAccessToken).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
  })

  test('a failed login (handleLoginAccessToken gives false) puts child A back', async () => {
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockImplementation(async () => {
      // setUserCustom inside the login picks the child from the store: it must see B.
      expect(mockState.selectedStudentSuperId).toBe(CHILD_B)
      return false
    })

    const ok = await switchToChildB()

    expect(ok).toBe(false)
    expect(mockState.selectedStudentSuperId).toBe(CHILD_A)
    expect(mockApiRevokeToken).not.toHaveBeenCalled()
  })

  test('a login that throws puts child A back', async () => {
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockRejectedValue(new Error('boom'))

    const ok = await switchToChildB()

    expect(ok).toBe(false)
    expect(mockState.selectedStudentSuperId).toBe(CHILD_A)
    expect(onError).toHaveBeenCalledTimes(1)
  })

  test('a successful switch keeps child B and revokes the old refresh token', async () => {
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockImplementation(async () => {
      mockGetRefreshToken.mockResolvedValue('new-refresh')
      return true
    })

    const ok = await switchToChildB()

    expect(ok).toBe(true)
    expect(mockState.selectedStudentSuperId).toBe(CHILD_B)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('old-refresh', 'other', undefined)
    expect(mockState.setSelectAcademy).toHaveBeenCalledWith(academy)
  })

  test("switchOwnRotationRevoked: the switch's own 401 rotating the old session gets its token revoked on success", async () => {
    mockSwitchAcademy.mockImplementation(async () => {
      recordTokenRotation({ accessToken: 'old-access-2', refreshToken: 'old-refresh-2', replacedRefreshToken: 'old-refresh' })
      return { data: { accessToken: 'switch-token' } }
    })
    handleLoginAccessToken.mockImplementation(async () => {
      mockGetRefreshToken.mockResolvedValue('new-refresh')
      return true
    })

    expect(await switchToChildB()).toBe(true)

    expect(mockApiRevokeToken).toHaveBeenCalledWith('old-refresh', 'other', undefined)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('old-refresh-2', 'other', undefined)
  })

  test('refreshStoredBeforeLoginWrite: an old-session refresh the login waited for is revoked once B is stored', async () => {
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockImplementation(async () => {
      // The login waits for a refresh of the old session: it stores A1, then the login writes B over it.
      recordTokenRotation({ accessToken: 'old-access-2', refreshToken: 'old-refresh-2', replacedRefreshToken: 'old-refresh' })
      mockGetRefreshToken.mockResolvedValue('new-refresh')
      return true
    })

    expect(await switchToChildB()).toBe(true)

    expect(mockApiRevokeToken).toHaveBeenCalledWith('old-refresh-2', 'other', undefined)
  })

  test('newSessionRotationKept: a rotation of the new session is not revoked on success', async () => {
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockImplementation(async () => {
      recordTokenRotation({ accessToken: 'new-access-2', refreshToken: 'new-refresh-2', replacedRefreshToken: 'new-refresh' })
      mockGetRefreshToken.mockResolvedValue('new-refresh-2')
      return true
    })

    expect(await switchToChildB()).toBe(true)

    expect(mockApiRevokeToken).toHaveBeenCalledTimes(1)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('old-refresh', 'other', undefined)
  })

  test('a logout during a failed switch is not undone by the rollback', async () => {
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockImplementation(async () => {
      bumpSessionEpoch()
      mockState.selectedStudentSuperId = null
      return false
    })

    await switchToChildB()

    expect(mockState.selectedStudentSuperId).toBeNull()
  })

  test('switchLoginFailureRestoresStorage: a failed login step leaves the stored academy as it was', async () => {
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockImplementation(async () => {
      // What handleLogin's catch does when login/access-token fails.
      mockStorage.delete('ACADEMY_DOMAIN')
      mockStorage.delete('LEARNING_SPACE')
      return false
    })

    const ok = await switchToChildB()

    expect(ok).toBe(false)
    expect(mockStorage.get('ACADEMY_DOMAIN')).toBe('other')
    expect(mockStorage.has('LEARNING_SPACE')).toBe(false)
  })

  test('switchLoginFailureRestoresStorage: a login that fails after storing the new session puts all four keys back', async () => {
    mockStorage.delete('ACADEMY_DOMAIN')
    mockStorage.set('LEARNING_SPACE', 'true')
    mockStorage.set('ACCESS_TOKEN', 'a-access')
    mockStorage.set('REFRESH_TOKEN', 'a-refresh')
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockImplementation(async () => {
      // handleRedirectAfterSuccess writes the new tokens before the domain...
      mockStorage.set('ACCESS_TOKEN', 'b-access')
      mockStorage.set('REFRESH_TOKEN', 'b-refresh')
      mockStorage.set('ACADEMY_DOMAIN', 'sample')
      mockStorage.delete('LEARNING_SPACE')
      // ...then a later step fails and handleLogin's catch clears the academy keys and gives false.
      mockStorage.delete('ACADEMY_DOMAIN')
      mockStorage.delete('LEARNING_SPACE')
      return false
    })

    const ok = await switchToChildB()

    expect(ok).toBe(false)
    expect(mockStorage.has('ACADEMY_DOMAIN')).toBe(false)
    expect(mockStorage.get('LEARNING_SPACE')).toBe('true')
    expect(mockStorage.get('ACCESS_TOKEN')).toBe('a-access')
    expect(mockStorage.get('REFRESH_TOKEN')).toBe('a-refresh')
    expect(mockApiRevokeToken).toHaveBeenCalledWith('b-refresh', 'sample', false)
  })

  test('switchFailureRevokesNewToken: restoring over the failed switch tokens revokes its new refresh token', async () => {
    mockStorage.set('ACCESS_TOKEN', 'a-access')
    mockStorage.set('REFRESH_TOKEN', 'a-refresh')
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockImplementation(async () => {
      mockStorage.set('ACCESS_TOKEN', 'b-access')
      mockStorage.set('REFRESH_TOKEN', 'b-refresh')
      return false
    })

    await switchToChildB()

    expect(mockStorage.get('REFRESH_TOKEN')).toBe('a-refresh')
    expect(mockApiRevokeToken).toHaveBeenCalledTimes(1)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('b-refresh', 'sample', false)
  })

  test('refreshRotatedDuringFailingSwitch: the rotated refresh token stays stored after the rollback', async () => {
    mockStorage.set('ACCESS_TOKEN', 'a-access')
    mockStorage.set('REFRESH_TOKEN', 'a-refresh')
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockImplementation(async () => {
      // A token refresh of the current session rotates a-refresh (now revoked server-side) while the login runs.
      mockStorage.set('ACCESS_TOKEN', 'a-access-2')
      mockStorage.set('REFRESH_TOKEN', 'a-refresh-2')
      recordTokenRotation({ accessToken: 'a-access-2', refreshToken: 'a-refresh-2', replacedRefreshToken: 'a-refresh' })
      return false
    })

    await switchToChildB()

    expect(mockStorage.get('REFRESH_TOKEN')).toBe('a-refresh-2')
    expect(mockStorage.get('ACCESS_TOKEN')).toBe('a-access-2')
    expect(mockApiRevokeToken).not.toHaveBeenCalled()
  })

  test('refreshRotatedDuringFailingSwitch: a rotation followed by the failed login puts back the rotated tokens, not the revoked snapshot', async () => {
    mockStorage.set('ACCESS_TOKEN', 'a-access')
    mockStorage.set('REFRESH_TOKEN', 'a-refresh')
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockImplementation(async () => {
      mockStorage.set('ACCESS_TOKEN', 'a-access-2')
      mockStorage.set('REFRESH_TOKEN', 'a-refresh-2')
      recordTokenRotation({ accessToken: 'a-access-2', refreshToken: 'a-refresh-2', replacedRefreshToken: 'a-refresh' })
      mockStorage.set('ACCESS_TOKEN', 'b-access')
      mockStorage.set('REFRESH_TOKEN', 'b-refresh')
      return false
    })

    await switchToChildB()

    expect(mockStorage.get('REFRESH_TOKEN')).toBe('a-refresh-2')
    expect(mockStorage.get('ACCESS_TOKEN')).toBe('a-access-2')
    expect(mockApiRevokeToken).toHaveBeenCalledWith('b-refresh', 'sample', false)
  })

  test('failedSwitchTokensRotated: a refresh of the failed switch tokens does not count as the previous session', async () => {
    mockStorage.set('ACCESS_TOKEN', 'a-access')
    mockStorage.set('REFRESH_TOKEN', 'a-refresh')
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockImplementation(async () => {
      mockStorage.set('ACCESS_TOKEN', 'b-access')
      mockStorage.set('REFRESH_TOKEN', 'b-refresh')
      // A request of the new session 401s and rotates the switch's own tokens, then the login fails.
      mockStorage.set('ACCESS_TOKEN', 'b-access-2')
      mockStorage.set('REFRESH_TOKEN', 'b-refresh-2')
      recordTokenRotation({ accessToken: 'b-access-2', refreshToken: 'b-refresh-2', replacedRefreshToken: 'b-refresh' })
      return false
    })

    await switchToChildB()

    expect(mockStorage.get('ACCESS_TOKEN')).toBe('a-access')
    expect(mockStorage.get('REFRESH_TOKEN')).toBe('a-refresh')
    expect(mockApiRevokeToken).toHaveBeenCalledWith('b-refresh-2', 'sample', false)
  })

  test('preLoginRotation: a rotation of the current session before the login is the session to put back', async () => {
    mockStorage.set('ACCESS_TOKEN', 'a-access')
    mockStorage.set('REFRESH_TOKEN', 'a-refresh')
    mockSwitchAcademy.mockImplementation(async () => {
      mockStorage.set('ACCESS_TOKEN', 'a-access-2')
      mockStorage.set('REFRESH_TOKEN', 'a-refresh-2')
      recordTokenRotation({ accessToken: 'a-access-2', refreshToken: 'a-refresh-2', replacedRefreshToken: 'a-refresh' })
      return { data: { accessToken: 'switch-token' } }
    })
    handleLoginAccessToken.mockImplementation(async () => {
      mockStorage.set('ACCESS_TOKEN', 'b-access')
      mockStorage.set('REFRESH_TOKEN', 'b-refresh')
      return false
    })

    await switchToChildB()

    expect(mockStorage.get('ACCESS_TOKEN')).toBe('a-access-2')
    expect(mockStorage.get('REFRESH_TOKEN')).toBe('a-refresh-2')
    expect(mockApiRevokeToken).toHaveBeenCalledWith('b-refresh', 'sample', false)
  })

  test('rotationChainDuringLogin: A to A2 to A3 while the login runs is still the session to put back', async () => {
    mockStorage.set('ACCESS_TOKEN', 'a-access')
    mockStorage.set('REFRESH_TOKEN', 'a-refresh')
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockImplementation(async () => {
      recordTokenRotation({ accessToken: 'a-access-2', refreshToken: 'a-refresh-2', replacedRefreshToken: 'a-refresh' })
      recordTokenRotation({ accessToken: 'a-access-3', refreshToken: 'a-refresh-3', replacedRefreshToken: 'a-refresh-2' })
      mockStorage.set('ACCESS_TOKEN', 'b-access')
      mockStorage.set('REFRESH_TOKEN', 'b-refresh')
      return false
    })

    await switchToChildB()

    expect(mockStorage.get('ACCESS_TOKEN')).toBe('a-access-3')
    expect(mockStorage.get('REFRESH_TOKEN')).toBe('a-refresh-3')
    expect(mockApiRevokeToken).toHaveBeenCalledWith('b-refresh', 'sample', false)
  })

  test('rotationChainAcrossLogin: a rotation before the login continued during it puts back the latest tokens', async () => {
    mockStorage.set('ACCESS_TOKEN', 'a-access')
    mockStorage.set('REFRESH_TOKEN', 'a-refresh')
    mockSwitchAcademy.mockImplementation(async () => {
      recordTokenRotation({ accessToken: 'a-access-2', refreshToken: 'a-refresh-2', replacedRefreshToken: 'a-refresh' })
      return { data: { accessToken: 'switch-token' } }
    })
    handleLoginAccessToken.mockImplementation(async () => {
      recordTokenRotation({ accessToken: 'a-access-3', refreshToken: 'a-refresh-3', replacedRefreshToken: 'a-refresh-2' })
      mockStorage.set('ACCESS_TOKEN', 'b-access')
      mockStorage.set('REFRESH_TOKEN', 'b-refresh')
      return false
    })

    await switchToChildB()

    expect(mockStorage.get('ACCESS_TOKEN')).toBe('a-access-3')
    expect(mockStorage.get('REFRESH_TOKEN')).toBe('a-refresh-3')
  })

  test('rollbackStopsWhenSessionEnds: a logout in the middle of the rollback stops the remaining writes', async () => {
    mockStorage.set('ACCESS_TOKEN', 'a-access')
    mockStorage.set('REFRESH_TOKEN', 'a-refresh')
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockImplementation(async () => {
      mockStorage.set('ACCESS_TOKEN', 'b-access')
      mockStorage.set('REFRESH_TOKEN', 'b-refresh')
      mockStorage.delete('ACADEMY_DOMAIN')
      return false
    })
    // The logout starts right after the rollback's first write.
    mockOnStorageWrite = () => {
      mockOnStorageWrite = null
      bumpSessionEpoch()
    }

    await switchToChildB()

    expect(mockStorage.get('ACCESS_TOKEN')).toBe('a-access')
    expect(mockStorage.get('REFRESH_TOKEN')).toBe('b-refresh')
    expect(mockStorage.has('ACADEMY_DOMAIN')).toBe(false)
  })

  test('a login that succeeds after a newer switch started does not finish this switch', async () => {
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockImplementationOnce(async () => {
      // A newer switch starts while this login runs.
      handleLoginAccessToken.mockResolvedValueOnce(true)
      await performAcademySwitch({ isLearningSpace: true }, deps)
      return true
    })

    const ok = await switchToChildB()

    expect(ok).toBe(false)
    expect(mockState.setSelectAcademy).toHaveBeenCalledTimes(1)
    expect(mockState.setSelectAcademy).toHaveBeenCalledWith(undefined)
  })

  test("overlappingSwitchRollback: switch A failing after switch B started keeps B's child", async () => {
    const CHILD_C = 23
    let failA: (e: Error) => void = () => {}
    mockSwitchAcademy.mockImplementationOnce(() => new Promise((_r, reject) => { failA = reject }))
    const switchA = switchToChildB()
    // A is past its waits and its switch request is in flight (a switch superseded during its waits never sends one).
    for (let i = 0; i < 50 && mockSwitchAcademy.mock.calls.length === 0; i++) await Promise.resolve()
    expect(mockSwitchAcademy).toHaveBeenCalledTimes(1)

    mockSwitchAcademy.mockResolvedValueOnce({ data: { accessToken: 'switch-token-b' } })
    handleLoginAccessToken.mockResolvedValue(true)
    const okB = await performAcademySwitch(
      { isLearningSpace: false, selectedAcademy: academy, targetRole: 'Parent' as never, targetChild: { studentSuperId: CHILD_C } },
      deps
    )
    expect(okB).toBe(true)

    failA(new Error('Network Error'))
    const okA = await switchA

    expect(okA).toBe(false)
    expect(mockState.selectedStudentSuperId).toBe(CHILD_C)
  })
})

describe('switchChildRollback (deferred fixes)', () => {
  test("rollbackKeepsOldSessionContinuation: an old-session rotation followed by one of the failed switch's tokens puts back the old session's latest", async () => {
    clearTokenRotation()
    mockStorage.set('ACCESS_TOKEN', 'a-access')
    mockStorage.set('REFRESH_TOKEN', 'a-refresh')
    mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
    handleLoginAccessToken.mockImplementation(async () => {
      // The previous session rotates while the login runs, then the login stores B and B's tokens rotate last.
      recordTokenRotation({ accessToken: 'a-access-2', refreshToken: 'a-refresh-2', replacedRefreshToken: 'a-refresh' })
      mockStorage.set('ACCESS_TOKEN', 'b-access')
      mockStorage.set('REFRESH_TOKEN', 'b-refresh')
      recordTokenRotation({ accessToken: 'b-access-2', refreshToken: 'b-refresh-2', replacedRefreshToken: 'b-refresh' })
      mockStorage.set('ACCESS_TOKEN', 'b-access-2')
      mockStorage.set('REFRESH_TOKEN', 'b-refresh-2')
      return false
    })

    await switchToChildB()

    expect(mockStorage.get('ACCESS_TOKEN')).toBe('a-access-2')
    expect(mockStorage.get('REFRESH_TOKEN')).toBe('a-refresh-2')
    expect(mockApiRevokeToken).toHaveBeenCalledWith('b-refresh-2', 'sample', false)
  })

  test('bootstrapRotationsRevokedAfterSwitch: bootstrap tokens of the previous session are revoked once B is stored', async () => {
    clearTokenRotation()
    // Before the switch (the epoch it leaves) and while it runs, before the login: both bootstraps of the session A.
    recordTokenRotation({ accessToken: 'a-access', refreshToken: 'boot-refresh-1', replacedRefreshToken: null })
    mockSwitchAcademy.mockImplementation(async () => {
      recordTokenRotation({ accessToken: 'a-access', refreshToken: 'boot-refresh-2', replacedRefreshToken: null })
      recordTokenRotation({ accessToken: 'a-access-3', refreshToken: 'boot-refresh-3', replacedRefreshToken: 'boot-refresh-2' })
      return { data: { accessToken: 'switch-token' } }
    })
    handleLoginAccessToken.mockImplementation(async () => {
      mockGetRefreshToken.mockResolvedValue('new-refresh')
      // A bootstrap of the new session (its login stored no refresh token) is not the previous session's.
      recordTokenRotation({ accessToken: 'b-access', refreshToken: 'boot-refresh-b', replacedRefreshToken: null })
      return true
    })

    expect(await switchToChildB()).toBe(true)

    expect(mockApiRevokeToken).toHaveBeenCalledWith('boot-refresh-1', 'other', undefined)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('boot-refresh-2', 'other', undefined)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('boot-refresh-3', 'other', undefined)
    expect(mockApiRevokeToken).not.toHaveBeenCalledWith('boot-refresh-b', expect.anything(), expect.anything())
  })
})
