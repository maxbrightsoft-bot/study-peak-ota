import { createElement } from 'react'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as LocalAuthentication from 'expo-local-authentication'
import { clearRecentBiometricAuth } from '@/utils/biometricSession'
import { BiometricGate, BiometricGateStatus, BIOMETRIC_GATE_TIMEOUT_MS, useBiometricGate } from '../useBiometric'

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
jest.mock('expo-local-authentication', () => ({
  authenticateAsync: jest.fn(),
  hasHardwareAsync: jest.fn(),
  getEnrolledLevelAsync: jest.fn(),
  cancelAuthenticate: jest.fn(() => Promise.resolve()),
  SecurityLevel: { BIOMETRIC_WEAK: 2 }
}))
const mockGoBack = jest.fn()
const mockCanGoBack = jest.fn()
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: mockGoBack, canGoBack: mockCanGoBack })
}))
const mockResetToHome = jest.fn()
jest.mock('@/navigators/NavigationHelpers', () => ({ resetToHome: () => mockResetToHome() }))
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: { getState: () => ({ user: { superId: 42 } }) }
}))

const auth = LocalAuthentication.authenticateAsync as jest.Mock
let last: BiometricGateStatus = 'pending'
let gate: BiometricGate | null = null
const Probe = () => {
  gate = useBiometricGate()
  last = gate.status
  return null
}
const mounted: ReactTestRenderer[] = []
const mount = async () => {
  await act(async () => {
    mounted.push(create(createElement(Probe)))
  })
}

beforeEach(async () => {
  jest.clearAllMocks()
  last = 'pending'
  clearRecentBiometricAuth()
  await AsyncStorage.clear()
})

afterEach(() => {
  // A gate left mounted would keep writing `last` / `gate` in the next test.
  act(() => {
    mounted.splice(0).forEach((renderer) => renderer.unmount())
  })
})

describe('useBiometricGate', () => {
  test('is granted without a prompt when biometric is off', async () => {
    await mount()
    expect(last).toBe('granted')
    expect(auth).not.toHaveBeenCalled()
  })

  test('stays pending while the prompt is open', async () => {
    await AsyncStorage.setItem('IS_BIOMETRIC_ENABLED_42', 'true')
    auth.mockReturnValue(new Promise(() => {}))
    await mount()
    expect(last).toBe('pending')
    expect(mockGoBack).not.toHaveBeenCalled()
  })

  test('denied goes back', async () => {
    await AsyncStorage.setItem('IS_BIOMETRIC_ENABLED_42', 'true')
    auth.mockResolvedValue({ success: false })
    mockCanGoBack.mockReturnValue(true)
    await mount()
    expect(last).toBe('denied')
    expect(mockGoBack).toHaveBeenCalled()
    expect(mockResetToHome).not.toHaveBeenCalled()
  })

  test('denied with nothing to go back to resets to Home', async () => {
    await AsyncStorage.setItem('IS_BIOMETRIC_ENABLED_42', 'true')
    auth.mockResolvedValue({ success: false })
    mockCanGoBack.mockReturnValue(false)
    await mount()
    expect(last).toBe('denied')
    expect(mockResetToHome).toHaveBeenCalled()
  })

  test('success grants', async () => {
    await AsyncStorage.setItem('IS_BIOMETRIC_ENABLED_42', 'true')
    auth.mockResolvedValue({ success: true })
    await mount()
    expect(last).toBe('granted')
  })

  test('reads only the biometric flag (one storage read)', async () => {
    // The async-storage jest mock's getItem is a jest.fn (cleared in beforeEach).
    const getItem = AsyncStorage.getItem as jest.Mock
    await mount()
    expect(getItem).toHaveBeenCalledTimes(1)
    expect(getItem).toHaveBeenCalledWith('IS_BIOMETRIC_ENABLED_42')
  })

  describe('prompt that never answers', () => {
    beforeEach(() => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })
    })
    afterEach(() => {
      jest.useRealTimers()
    })

    test('times out after 60 s with retry / back, and a late answer is ignored', async () => {
      await AsyncStorage.setItem('IS_BIOMETRIC_ENABLED_42', 'true')
      let answerFirst: (result: { success: boolean }) => void = () => {}
      auth.mockReturnValueOnce(new Promise((resolve) => { answerFirst = resolve }))
      await mount()
      expect(last).toBe('pending')

      await act(async () => {
        jest.advanceTimersByTime(BIOMETRIC_GATE_TIMEOUT_MS - 1)
      })
      expect(last).toBe('pending')
      await act(async () => {
        jest.advanceTimersByTime(1)
      })
      expect(last).toBe('timedOut')
      expect(LocalAuthentication.cancelAuthenticate).toHaveBeenCalled()
      // Stays on the gate: the user picks retry or back.
      expect(mockGoBack).not.toHaveBeenCalled()

      // The first prompt answering late (here: cancelled by the timeout) changes nothing.
      await act(async () => {
        answerFirst({ success: false })
      })
      expect(last).toBe('timedOut')

      auth.mockResolvedValueOnce({ success: true })
      await act(async () => {
        gate?.retry()
      })
      expect(auth).toHaveBeenCalledTimes(2)
      expect(last).toBe('granted')
    })

    test('a retry the OS cancels returns to retry / back instead of leaving', async () => {
      await AsyncStorage.setItem('IS_BIOMETRIC_ENABLED_42', 'true')
      auth.mockReturnValueOnce(new Promise(() => {}))
      await mount()
      await act(async () => {
        jest.advanceTimersByTime(BIOMETRIC_GATE_TIMEOUT_MS)
      })
      expect(last).toBe('timedOut')

      for (const error of ['system_cancel', 'app_cancel']) {
        auth.mockResolvedValueOnce({ success: false, error })
        await act(async () => {
          gate?.retry()
        })
        expect(last).toBe('timedOut')
      }
      expect(mockGoBack).not.toHaveBeenCalled()
      expect(mockResetToHome).not.toHaveBeenCalled()

      // The user cancelling the retry still leaves.
      auth.mockResolvedValueOnce({ success: false, error: 'user_cancel' })
      mockCanGoBack.mockReturnValue(true)
      await act(async () => {
        gate?.retry()
      })
      expect(last).toBe('denied')
      expect(mockGoBack).toHaveBeenCalledTimes(1)
    })

    test('a first prompt the OS cancels is denied as before', async () => {
      await AsyncStorage.setItem('IS_BIOMETRIC_ENABLED_42', 'true')
      auth.mockResolvedValueOnce({ success: false, error: 'system_cancel' })
      mockCanGoBack.mockReturnValue(true)
      await mount()
      expect(last).toBe('denied')
      expect(mockGoBack).toHaveBeenCalledTimes(1)
    })

    test('back from the timed-out gate leaves the screen', async () => {
      await AsyncStorage.setItem('IS_BIOMETRIC_ENABLED_42', 'true')
      auth.mockReturnValue(new Promise(() => {}))
      mockCanGoBack.mockReturnValue(false)
      await mount()
      await act(async () => {
        jest.advanceTimersByTime(BIOMETRIC_GATE_TIMEOUT_MS)
      })
      expect(last).toBe('timedOut')

      await act(async () => {
        gate?.leave()
      })
      expect(mockResetToHome).toHaveBeenCalled()
    })
  })
})
