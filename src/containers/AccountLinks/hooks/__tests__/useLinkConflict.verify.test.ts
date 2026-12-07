import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import { isSessionSwitching } from '@/services/api/sessionGuard'
import useLinkConflict from '../useLinkConflict'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
jest.mock('@/utils/helpers', () => ({ toast: { success: jest.fn(), info: jest.fn(), error: jest.fn() } }))
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: { getState: () => ({ logout: jest.fn(() => Promise.resolve()) }) }
}))
jest.mock('../../apiClients', () => ({
  getConflictProfilesApi: jest.fn(() => Promise.resolve({ data: { current: {}, other: {} } })),
  requestAdminMergeApi: jest.fn(),
  sendConflictCodeApi: jest.fn(),
  verifyConflictApi: jest.fn()
}))
const { verifyConflictApi: mockVerifyConflictApi } = jest.requireMock('../../apiClients')
jest.mock('../../utils/profileChoices', () => ({ defaultChoicesFor: jest.fn(() => ({})), fromApiProfile: (p: unknown) => p }))
jest.mock('../../utils/linkRules', () => ({ getAccountLinkErrorMessage: () => 'error', isValidCode: () => true }))
const mockSwitchToLoginResponse = jest.fn(() => Promise.resolve())
jest.mock('../useSwitchSession', () => ({
  __esModule: true,
  default: () => ({ switchToLoginResponse: mockSwitchToLoginResponse, refreshUser: jest.fn(() => Promise.resolve()) })
}))

const mockEnsureValidToken = jest.fn((): Promise<string | null> => Promise.resolve('fresh'))
jest.mock('@/services/api/apiClient', () => ({ ensureValidToken: () => mockEnsureValidToken() }))

type Conflict = ReturnType<typeof useLinkConflict>

const setup = (direction: 'MergeMeIntoOther' | 'MergeOtherIntoMe') => {
  const ref: { current?: Conflict } = {}
  const Host = () => {
    ref.current = useLinkConflict({
      conflict: { conflictToken: 'ct', otherAccountMaskedEmail: 'a***@x.com' } as never,
      provider: 'Google' as never,
      onClose: jest.fn(),
      onMerged: jest.fn()
    })
    return null
  }
  act(() => {
    create(createElement(Host))
  })
  act(() => {
    ref.current?.setDirection(direction)
    ref.current?.setChoices({} as never)
  })
  return ref
}

const verify = async (ref: { current?: Conflict }) => {
  await act(async () => {
    await ref.current?.handleVerify()
  })
}

beforeEach(() => jest.clearAllMocks())

describe('useLinkConflict handleVerify session switch guard', () => {
  test('is already switching while the merge verify is in flight', async () => {
    let switchingDuringVerify = false
    mockVerifyConflictApi.mockImplementationOnce(async () => {
      switchingDuringVerify = isSessionSwitching()
      return { data: { loginResponse: { token: 't' }, providerLinked: true } }
    })
    await verify(setup('MergeMeIntoOther'))
    expect(switchingDuringVerify).toBe(true)
    expect(mockSwitchToLoginResponse).toHaveBeenCalledTimes(1)
    expect(isSessionSwitching()).toBe(false)
  })

  test('a rejected verify does not leave the app switching', async () => {
    mockVerifyConflictApi.mockRejectedValueOnce({ response: { status: 400 } })
    await verify(setup('MergeMeIntoOther'))
    expect(mockSwitchToLoginResponse).not.toHaveBeenCalled()
    expect(isSessionSwitching()).toBe(false)
  })

  test('MergeOtherIntoMe does not start a switch', async () => {
    let switchingDuringVerify = true
    mockVerifyConflictApi.mockImplementationOnce(async () => {
      switchingDuringVerify = isSessionSwitching()
      return { data: { loginResponse: null, providerLinked: true } }
    })
    await verify(setup('MergeOtherIntoMe'))
    expect(switchingDuringVerify).toBe(false)
  })

  test('refreshes a near-expiry token before the guard blocks refreshing', async () => {
    let switchingDuringEnsure = true
    mockEnsureValidToken.mockImplementationOnce(async () => {
      switchingDuringEnsure = isSessionSwitching()
      return 'fresh'
    })
    mockVerifyConflictApi.mockResolvedValueOnce({ data: { loginResponse: { token: 't' }, providerLinked: true } })
    await verify(setup('MergeMeIntoOther'))
    expect(mockEnsureValidToken).toHaveBeenCalledTimes(1)
    expect(switchingDuringEnsure).toBe(false)
    expect(mockEnsureValidToken.mock.invocationCallOrder[0]).toBeLessThan(mockVerifyConflictApi.mock.invocationCallOrder[0])
  })

  test('a failing token check still lets the verify run', async () => {
    mockEnsureValidToken.mockRejectedValueOnce(new Error('offline'))
    mockVerifyConflictApi.mockResolvedValueOnce({ data: { loginResponse: { token: 't' }, providerLinked: true } })
    await verify(setup('MergeMeIntoOther'))
    expect(mockVerifyConflictApi).toHaveBeenCalledTimes(1)
    expect(isSessionSwitching()).toBe(false)
  })
})
