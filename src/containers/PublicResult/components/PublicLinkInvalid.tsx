import React, { useEffect } from 'react'
import { AccessibilityInfo, Text, TouchableOpacity, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Ionicons } from '@expo/vector-icons'
import { ScaledSheet, ms } from 'react-native-size-matters'
import { palette } from '@/theme'
import { utcToLocalTime } from '@/utils/helpers'
import type { PublicLinkError } from '../configs/publicLinkError'

type PublicLinkInvalidProps = {
  error: PublicLinkError
  /** From the 410 body, or from the summary when it listed no exam. Never shown for an unknown token. */
  academyName?: string
  /** Signed-in users are already in the app: no student login link. */
  isSignedIn: boolean
  onClose: () => void
  onStudentLogin: () => void
}

/** Whole-screen "link no longer valid" state (expired / revoked / not found). No retry: it cannot succeed. */
const PublicLinkInvalid = ({ error, academyName, isSignedIn, onClose, onStudentLogin }: PublicLinkInvalidProps) => {
  const { t } = useTranslation()

  const isExpired = error.kind === 'expired'
  const isRevoked = error.kind === 'revoked'
  const expiredAt = error.kind === 'expired' ? error.expiredAt : undefined
  const name = academyName || (error.kind === 'expired' || error.kind === 'revoked' ? error.academyName : undefined)

  const title = isExpired
    ? t('public_result_expired_title')
    : isRevoked
      ? t('public_result_revoked_title')
      : t('public_result_not_found_title')
  const body = isExpired
    ? expiredAt
      ? t('public_result_expired_body', { date: utcToLocalTime(expiredAt, t('date_format')) })
      : t('public_result_expired_body_nodate')
    : isRevoked
      ? t('public_result_revoked_body')
      : t('public_result_not_found_body')
  const nextStep = name ? t('public_result_next_step_academy', { academy: name }) : t('public_result_next_step')

  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(title)
  }, [title])

  return (
    <View style={styles.container} accessibilityRole="alert">
      <Ionicons name={isExpired ? 'time-outline' : 'unlink-outline'} size={ms(48)} color={palette.grey[500]} />
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      <Text style={styles.body}>{body}</Text>
      <View style={styles.nextStep}>
        <Text style={styles.nextStepText}>{nextStep}</Text>
      </View>
      <TouchableOpacity style={styles.primaryButton} onPress={onClose} accessibilityRole="button">
        <Text style={styles.primaryButtonText}>{t('close')}</Text>
      </TouchableOpacity>
      {!isSignedIn && (
        <View style={styles.loginRow}>
          <Text style={styles.loginHint}>{t('public_result_are_you_student')}</Text>
          <TouchableOpacity onPress={onStudentLogin} accessibilityRole="link" hitSlop={ms(10)}>
            <Text style={styles.loginLink}>{t('public_result_student_login')}</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  )
}

export default PublicLinkInvalid

const styles = ScaledSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: '20@ms',
    paddingTop: '48@ms',
    gap: '12@ms',
    backgroundColor: palette.bg[100]
  },
  title: {
    marginTop: '8@ms',
    fontSize: '20@ms',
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
  nextStep: {
    alignSelf: 'stretch',
    backgroundColor: palette.grey[100],
    borderRadius: '12@ms',
    padding: '14@ms'
  },
  nextStepText: {
    fontSize: '14@ms',
    lineHeight: '22@ms',
    color: palette.grey[800],
    textAlign: 'center'
  },
  primaryButton: {
    alignSelf: 'stretch',
    height: '48@ms',
    borderRadius: '12@ms',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.main[600]
  },
  primaryButtonText: {
    fontSize: '15@ms',
    fontWeight: '700',
    color: palette.common.white
  },
  loginRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '6@ms'
  },
  loginHint: {
    fontSize: '13@ms',
    color: palette.grey[600]
  },
  loginLink: {
    fontSize: '13@ms',
    fontWeight: '700',
    color: palette.main[600],
    textDecorationLine: 'underline'
  }
})
