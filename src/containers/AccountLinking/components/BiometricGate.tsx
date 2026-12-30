import React from 'react'
import { View, ActivityIndicator, Text, TouchableOpacity } from 'react-native'
import { useTranslation } from 'react-i18next'
import { ScaledSheet } from 'react-native-size-matters'
import { palette } from '@/theme'
import { useBiometricGate } from '@/containers/Setting/hooks/useBiometric'

interface BiometricGateProps {
  children: React.ReactNode
}

/** Renders children (and so mounts their effects) only after the biometric check is granted. */
const BiometricGate = ({ children }: BiometricGateProps) => {
  const { t } = useTranslation()
  const { status, retry, leave } = useBiometricGate()
  if (status === 'timedOut') {
    // The prompt never answered: let the user try again or leave (system back still works too).
    return (
      <View style={styles.container}>
        <Text style={styles.message}>{t('biometric_auth_failed')}</Text>
        <TouchableOpacity style={styles.retryButton} onPress={retry}>
          <Text style={styles.retryText}>{t('retry')}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.backButton} onPress={leave}>
          <Text style={styles.backText}>{t('go_back')}</Text>
        </TouchableOpacity>
      </View>
    )
  }
  if (status !== 'granted') {
    return (
      <View style={styles.container}>
        {status === 'pending' && <ActivityIndicator size="small" color={palette.primary.main} />}
      </View>
    )
  }
  return <>{children}</>
}

const styles = ScaledSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: '24@ms',
  },
  message: {
    fontSize: '14@ms',
    color: palette.grey[800],
    textAlign: 'center',
  },
  retryButton: {
    marginTop: '16@ms',
    paddingHorizontal: '20@ms',
    paddingVertical: '10@ms',
    borderRadius: '8@ms',
    backgroundColor: palette.main[500],
  },
  retryText: {
    fontSize: '14@ms',
    fontWeight: '600',
    color: palette.common.white,
  },
  backButton: {
    marginTop: '8@ms',
    paddingHorizontal: '20@ms',
    paddingVertical: '10@ms',
  },
  backText: {
    fontSize: '14@ms',
    fontWeight: '600',
    color: palette.grey[600],
  },
})

export default BiometricGate
