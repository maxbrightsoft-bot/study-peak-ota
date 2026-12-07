import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import { isSessionSwitching } from '@/services/api/sessionGuard'
import useSwitchSession from '../useSwitchSession'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
jest.mock('@/utils/helpers', () => ({ toast: { error: jest.fn() } }))
const { toast: mockToast } = jest.requireMock('@/utils/helpers')
jest.mock('@/utils/storage', () => ({ setDataStorage: jest.fn(() => Promise.resolve()) }))
jest.mock('@/utils/constants', () => ({ ACCESS_TOKEN: 'ACCESS_TOKEN' }))
jest.mock('@/utils/enums', () => ({ Role: { Student: 'Student' } }))
jest.mock('@/containers/Login/apiClients/accountService', () => ({ getInfo: jest.fn() }))
const { getInfo: mockGetInfo } = jest.requireMock('@/containers/Login/apiClients/accountService')
jest.mock('@/services/socket', () => ({ disconnectSocket: jest.fn() }))
const { disconnectSocket: mockDisconnectSocket } = jest.requireMock('@/services/socket')

jest.mock('@/services/auth/sessionEpoch', () => ({ bumpSessionEpoch: jest.fn() }))
const { bumpSessionEpoch: mockBumpSessionEpoch } = jest.requireMock('@/services/auth/sessionEpoch')
jest.mock('@/containers/Login/apiClients/authTokenService', () => ({ apiRevokeToken: jest.fn(() => Promise.resolve()) }))
const { apiRevokeToken: mockApiRevokeToken } = jest.requireMock('@/containers/Login/apiClients/authTokenService')
const { setDataStorage: mockSetDataStorage } = jest.requireMock('@/utils/storage')

const mockHandleLogin = jest.fn()
jest.mock('@/containers/Login/hooks/useLogin', () => ({
  __esModule: true,
  default: () => ({ handleLogin: (...args: unknown[]) => mockHandleLogin(...args) })
}))

const mockLogout = jest.fn(() => Promise.resolve())
const mockState: Record<string, unknown> = {}
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: {
    getState: () => mockState,
    setState: (patch: Record<string, unknown>) => Object.assign(mockState, patch)
  }
}))

type Switch = ReturnType<typeof useSwitchSession>

const setup = () => {
  const ref: { current?: Switch } = {}
  const Host = () => {
    ref.current = useSwitchSession()
    return null
  }
  act(() => {
    create(createElement(Host))
  })
  return ref.current as Switch
}

const response = { token: 'new', user: { id: 2 } } as never

beforeEach(() => {
  jest.clearAllMocks()
  Object.assign(mockState, {
    user: { id: 1 },
    selectedAcademy: { id: 9 },
    timers: [{ id: 1 }],
    alarm: { id: 5 },
    activeTimerId: 3,
    activeTimerSeconds: 30,
    disconnectPusher: jest.fn(() => Promise.resolve()),
    logout: mockLogout
  })
})

describe('useSwitchSession', () => {
  test('the switching flag is set during the switch and cleared after a failing switch', async () => {
    let flagDuringLogin = false
    mockHandleLogin.mockImplementation(async () => {
      flagDuringLogin = isSessionSwitching()
    })
    await setup().switchToLoginResponse(response)
    expect(flagDuringLogin).toBe(true)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(mockToast.error).toHaveBeenCalledWith('please_log_in_again')
    expect(mockLogout).toHaveBeenCalledTimes(1)
    expect(mockHandleLogin).toHaveBeenCalledWith(expect.any(Function), false)
    expect(isSessionSwitching()).toBe(false)
  })

  test('keeps the flag set while the failure logout runs', async () => {
    mockHandleLogin.mockResolvedValue(undefined)
    let flagDuringLogout = false
    mockLogout.mockImplementationOnce(async () => {
      flagDuringLogout = isSessionSwitching()
    })
    await setup().switchToLoginResponse(response)
    expect(flagDuringLogout).toBe(true)
    expect(isSessionSwitching()).toBe(false)
  })

  test('a rejecting handleLogin logs out with one toast and clears the flag', async () => {
    mockHandleLogin.mockRejectedValue(new Error('boom'))
    await setup().switchToLoginResponse(response)
    expect(mockLogout).toHaveBeenCalledTimes(1)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(isSessionSwitching()).toBe(false)
  })

  test('a successful switch resets per-user state and clears the flag', async () => {
    mockHandleLogin.mockImplementation(async () => {
      mockState.user = { id: 2 }
      return true
    })
    await setup().switchToLoginResponse(response)
    expect(mockLogout).not.toHaveBeenCalled()
    expect(mockApiRevokeToken).not.toHaveBeenCalled()
    expect(mockState.selectedAcademy).toBeNull()
    expect(mockState.timers).toEqual([])
    expect(mockState.academies).toEqual([])
    expect(mockState.alarm).toBeNull()
    expect(mockState.activeTimerId).toBeUndefined()
    expect(mockState.activeTimerSeconds).toBeUndefined()
    expect((mockState.disconnectPusher as jest.Mock)).toHaveBeenCalledTimes(1)
    expect(mockDisconnectSocket).toHaveBeenCalledTimes(1)
    expect(isSessionSwitching()).toBe(false)
  })

  test('bumps the session epoch before storing the new token', async () => {
    mockHandleLogin.mockResolvedValue(true)
    await setup().switchToLoginResponse(response)
    expect(mockBumpSessionEpoch).toHaveBeenCalledTimes(1)
    expect(mockBumpSessionEpoch.mock.invocationCallOrder[0]).toBeLessThan(mockSetDataStorage.mock.invocationCallOrder[0])
  })

  test('treats handleLogin returning false as a failed switch even for the same user id', async () => {
    mockState.user = { id: 5 }
    mockHandleLogin.mockImplementation(async () => {
      // The reused AppUser row keeps the id: the id alone cannot tell success from failure.
      mockState.user = { id: 5 }
      return false
    })
    const sameIdResponse = { token: 't', refreshToken: 'rN', user: { id: 5, academyDomain: 'd', isLearningSpace: false } } as never
    await setup().switchToLoginResponse(sameIdResponse)
    expect(mockLogout).toHaveBeenCalledTimes(1)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('rN', 'd', false)
    expect(isSessionSwitching()).toBe(false)
  })

  test('logs no request headers when refreshing the user fails', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
    mockState.user = { id: 1 }
    mockState.setUser = jest.fn()
    mockGetInfo.mockRejectedValueOnce({
      message: 'boom',
      config: { headers: { Authorization: 'Bearer secret' } },
      response: { status: 500 }
    })
    await setup().refreshUser()
    expect(warnSpy).toHaveBeenCalled()
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('secret')
    warnSpy.mockRestore()
  })
})
