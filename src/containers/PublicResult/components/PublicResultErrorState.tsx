import React, { useEffect, useState } from 'react'
import { Text, TouchableOpacity, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Ionicons } from '@expo/vector-icons'
import { ScaledSheet, ms } from 'react-native-size-matters'
import { palette } from '@/theme'

const RATE_LIMIT_WAIT_SECONDS = 60

type PublicResultErrorStateProps = {
  isRateLimited: boolean
  onRetry: () => void
}

/** Network / 5xx or 429 state with Retry. After a 429 Retry stays disabled for 60 s with a countdown. Remount to restart it. */
const PublicResultErrorState = ({ isRateLimited, onRetry }: PublicResultErrorStateProps) => {
  const { t } = useTranslation()
  const [secondsLeft, setSecondsLeft] = useState(isRateLimited ? RATE_LIMIT_WAIT_SECONDS : 0)

  useEffect(() => {
    if (secondsLeft <= 0) return
    const timer = setTimeout(() => setSecondsLeft(value => value - 1), 1000)
    return () => clearTimeout(timer)
  }, [secondsLeft])

  const isWaiting = secondsLeft > 0
  const title = isRateLimited ? t('public_result_rate_limited_title') : t('public_result_network_error_title')
  const body = isRateLimited ? t('public_result_rate_limited_body') : t('public_result_network_error_body')

  return (
    <View style={styles.container}>
      <Ionicons
        name={isRateLimited ? 'alert-circle-outline' : 'cloud-offline-outline'}
        size={ms(44)}
        color={palette.grey[500]}
      />
      <Text style={styles.title} accessibilityRole="alert">
        {title}
      </Text>
      <Text style={styles.body}>{body}</Text>
      <TouchableOpacity
        style={[styles.button, isWaiting && styles.buttonDisabled]}
        onPress={onRetry}
        disabled={isWaiting}
        accessibilityRole="button"
        accessibilityState={{ disabled: isWaiting }}
      >
        <Text style={styles.buttonText}>
          {isWaiting ? t('public_result_retry_in', { seconds: secondsLeft }) : t('retry')}
        </Text>
      </TouchableOpacity>
    </View>
  )
}

export default PublicResultErrorState

const styles = ScaledSheet.create({
  container: {
    alignItems: 'center',
    paddingHorizontal: '20@ms',
    paddingVertical: '40@ms',
    gap: '10@ms'
  },
  title: {
    fontSize: '18@ms',
    fontWeight: '800',
    color: palette.grey[900],
    textAlign: 'center'
  },
  body: {
    fontSize: '14@ms',
    lineHeight: '22@ms',
    color: palette.grey[700],
    textAlign: 'center'
  },
  button: {
    marginTop: '6@ms',
    minWidth: '160@ms',
    height: '48@ms',
    paddingHorizontal: '20@ms',
    borderRadius: '12@ms',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.main[600]
  },
  buttonDisabled: {
    backgroundColor: palette.grey[400]
  },
  buttonText: {
    fontSize: '15@ms',
    fontWeight: '700',
    color: palette.common.white
  }
})
