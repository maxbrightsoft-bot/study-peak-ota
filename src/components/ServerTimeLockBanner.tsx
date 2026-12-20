import React from 'react'
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native'
import { ScaledSheet } from 'react-native-size-matters'
import { useTranslation } from 'react-i18next'
import { palette, TYPO } from '@/theme'

type ServerTimeLockBannerProps = {
  visible: boolean
  syncing: boolean
  onRetry: () => void
}

/** Answering is locked until the server time is known: says so, and lets the student retry the sync at once. */
const ServerTimeLockBanner = ({ visible, syncing, onRetry }: ServerTimeLockBannerProps) => {
  const { t } = useTranslation()

  if (!visible) return null

  return (
    <View style={styles.container} accessibilityRole="alert">
      <View style={styles.texts}>
        <Text style={styles.title}>{t('answer_needs_connection')}</Text>
        <Text style={styles.description}>{t('answer_unlocks_when_online')}</Text>
      </View>
      <TouchableOpacity
        style={[styles.button, syncing && styles.buttonDisabled]}
        onPress={onRetry}
        disabled={syncing}
        accessibilityRole="button"
        accessibilityLabel={t('retry')}
        accessibilityState={{ disabled: syncing, busy: syncing }}
      >
        {syncing ? (
          <ActivityIndicator size="small" color={palette.common.white} />
        ) : (
          <Text style={styles.buttonText}>{t('retry')}</Text>
        )}
      </TouchableOpacity>
    </View>
  )
}

export default ServerTimeLockBanner

const styles = ScaledSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: '16@ms',
    paddingVertical: '10@ms',
    backgroundColor: palette.red[100],
    borderBottomWidth: 1,
    borderBottomColor: palette.red[300],
    gap: '12@ms'
  },
  texts: {
    flex: 1,
    gap: '2@ms'
  },
  title: {
    ...TYPO.body2,
    fontWeight: 'bold',
    color: palette.error.main
  },
  description: {
    ...TYPO.body3,
    color: palette.grey[700]
  },
  button: {
    minWidth: '72@ms',
    minHeight: '36@ms',
    paddingHorizontal: '12@ms',
    borderRadius: '8@ms',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.error.main
  },
  buttonDisabled: {
    opacity: 0.7
  },
  buttonText: {
    ...TYPO.body2,
    fontWeight: 'bold',
    color: palette.common.white
  }
})
