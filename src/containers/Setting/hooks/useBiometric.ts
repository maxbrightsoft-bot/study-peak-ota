import { useState, useEffect, useCallback } from 'react'
import { Alert, Linking, Platform } from 'react-native'
import { useTranslation } from 'react-i18next'
import * as LocalAuthentication from 'expo-local-authentication'
import { getDataStorage, setDataStorage } from '@/utils/storage'
import { getBiometricStorageKey } from '@/utils/constants'
import useAuthStore from '@/store/useAuthStore'
import { useNavigation } from '@react-navigation/native'
import { resetToHome } from '@/navigators/NavigationHelpers'
import { clearRecentBiometricAuth, hasRecentBiometricAuth, markBiometricAuth } from '@/utils/biometricSession'

export { clearRecentBiometricAuth }

const getCurrentBiometricKey = () => getBiometricStorageKey(useAuthStore.getState().user?.superId)

type BiometricCheck = { success: boolean; error?: string }

/** Prompts only when biometric is on for the current user (reads just that flag); success when allowed. */
const authenticateIfEnabled = async (promptMessage: string, fallbackLabel: string): Promise<BiometricCheck> => {
  const key = getCurrentBiometricKey()
  if (!key) return { success: true }
  const biometricStored = await getDataStorage(key)
  if (biometricStored !== 'true') return { success: true }
  if (hasRecentBiometricAuth(key)) return { success: true }
  const authResult = await LocalAuthentication.authenticateAsync({ promptMessage, fallbackLabel })
  if (authResult.success) {
    markBiometricAuth(key)
    return { success: true }
  }
  return { success: false, error: authResult.error }
}

/** The OS (not the user) closed the prompt: Android cancelAuthenticate / system, iOS app or system interruption. */
const isSystemCancel = (error?: string) => error === 'system_cancel' || error === 'app_cancel'

export const useBiometric = () => {
  const { t } = useTranslation()
  const [isBiometricEnabled, setIsBiometricEnabled] = useState(false)

  const openSecuritySettings = useCallback(async () => {
    if (Platform.OS === 'android') {
      try {
        await Linking.sendIntent('android.settings.BIOMETRIC_ENROLL')
      } catch {
        try {
          await Linking.sendIntent('android.settings.SECURITY_SETTINGS')
        } catch {
          await Linking.openSettings()
        }
      }
    } else if (Platform.OS === 'ios') {
      try {
        const url = 'App-Prefs:root=TOUCHID_PASSCODE'
        const canOpen = await Linking.canOpenURL(url)
        if (canOpen) {
          await Linking.openURL(url)
        } else {
          await Linking.openSettings()
        }
      } catch {
        await Linking.openSettings()
      }
    } else {
      await Linking.openSettings()
    }
  }, [])

  const checkBiometricStatus = useCallback(async () => {
    try {
      const key = getCurrentBiometricKey()
      const val = key ? await getDataStorage(key) : null
      setIsBiometricEnabled(val === 'true')
    } catch {
      setIsBiometricEnabled(false)
    }
  }, [])

  useEffect(() => {
    checkBiometricStatus()
  }, [])

  const handleToggleBiometric = async (nextValue: boolean): Promise<boolean> => {
    if (nextValue) {
      // Yêu cầu bật tính năng sinh trắc học
      const hasHardware = await LocalAuthentication.hasHardwareAsync()
      const enrolledLevel = await LocalAuthentication.getEnrolledLevelAsync()

      if (!hasHardware) {
        Alert.alert(
          t('biometric_not_supported_title'),
          t('biometric_not_supported_desc'),
          [{ text: t('ok') }]
        )
        return false
      }

      // Kiểm tra phải có Vân tay hoặc Face ID được cài đặt (cấp độ BIOMETRIC_WEAK hoặc BIOMETRIC_STRONG)
      const hasBiometricEnrolled = enrolledLevel >= LocalAuthentication.SecurityLevel.BIOMETRIC_WEAK

      if (!hasBiometricEnrolled) {
        Alert.alert(
          t('biometric_not_enrolled_title'),
          t('biometric_not_enrolled_desc'),
          [
            { text: t('cancel'), style: 'cancel' },
            {
              text: t('open_settings'),
              onPress: openSecuritySettings
            }
          ]
        )
        return false
      }

      const authResult = await LocalAuthentication.authenticateAsync({
        promptMessage: t('biometric_prompt_enable'),
        fallbackLabel: t('use_passcode')
      })

      if (authResult.success) {
        const key = getCurrentBiometricKey()
        if (!key) return false
        await setDataStorage(key, 'true')
        setIsBiometricEnabled(true)
        return true
      }
      return false
    } else {
      // Tắt tính năng -> yêu cầu xác thực trước khi tắt
      const authResult = await LocalAuthentication.authenticateAsync({
        promptMessage: t('biometric_prompt_disable'),
        fallbackLabel: t('use_passcode')
      })

      if (authResult.success) {
        const key = getCurrentBiometricKey()
        if (key) await setDataStorage(key, 'false')
        clearRecentBiometricAuth()
        setIsBiometricEnabled(false)
        return true
      }
      return false
    }
  }

  const authenticateBiometric = (customPromptMessage?: string): Promise<boolean> =>
    authenticateIfEnabled(customPromptMessage || t('biometric_prompt_access'), t('use_passcode')).then(
      (result) => result.success
    )

  return {
    isBiometricEnabled,
    handleToggleBiometric,
    authenticateBiometric,
    checkBiometricStatus,
  }
}

export type BiometricGateStatus = 'pending' | 'granted' | 'denied' | 'timedOut'

/** The OS prompt can fail to resolve (it never showed, or the app was backgrounded under it): stop waiting then. */
export const BIOMETRIC_GATE_TIMEOUT_MS = 60_000

export type BiometricGate = {
  status: BiometricGateStatus
  /** Prompts again (after 'timedOut'). */
  retry: () => void
  /** Leaves the screen: back, or Home when there is nothing to go back to. */
  leave: () => void
}

/**
 * Gate for protected screens: 'pending' while checking/prompting, 'granted' once allowed
 * (immediately when biometric is off for the user), 'denied' after a failed prompt, in which
 * case it leaves the screen, 'timedOut' when the prompt did not answer within 60 s (retry or leave).
 * Reads only the user's biometric flag (not the whole useBiometric state).
 */
export const useBiometricGate = (): BiometricGate => {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const [status, setStatus] = useState<BiometricGateStatus>('pending')
  const [attempt, setAttempt] = useState(0)

  const leave = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack()
    else resetToHome()
  }, [navigation])

  useEffect(() => {
    let active = true
    setStatus('pending')
    const timer = setTimeout(() => {
      if (!active) return
      // This attempt's late answer is ignored from now on; close the prompt if the OS can (Android only).
      active = false
      LocalAuthentication.cancelAuthenticate().catch(() => {})
      setStatus('timedOut')
    }, BIOMETRIC_GATE_TIMEOUT_MS)
    authenticateIfEnabled(t('biometric_prompt_access'), t('use_passcode'))
      .catch((): BiometricCheck => ({ success: false }))
      .then((result) => {
        clearTimeout(timer)
        if (!active) return
        if (result.success) {
          setStatus('granted')
          return
        }
        // A retry whose prompt the OS closed (e.g. the timed-out prompt's cancel still landing): back to retry / back.
        if (attempt > 0 && isSystemCancel(result.error)) {
          setStatus('timedOut')
          return
        }
        setStatus('denied')
        leave()
      })
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [attempt])

  const retry = useCallback(() => setAttempt((count) => count + 1), [])

  return { status, retry, leave }
}

export default useBiometric
