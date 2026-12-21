import React from 'react'
import { Image, Text, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Ionicons } from '@expo/vector-icons'
import { ScaledSheet, ms } from 'react-native-size-matters'
import { palette } from '@/theme'
import { utcToLocalTime } from '@/utils/helpers'

type PublicResultBannerProps = {
  academyName: string
  academyLogo: string | null
  studentName: string
  examCount: number
  expiresAt: string | null
  expiresInDays: number | null
}

const PublicResultBanner = ({
  academyName,
  academyLogo,
  studentName,
  examCount,
  expiresAt,
  expiresInDays
}: PublicResultBannerProps) => {
  const { t } = useTranslation()

  // expiresInDays null = no expiry. expiresAt null with a lifetime = the message is not accepted yet: no line.
  const expiryText =
    expiresInDays == null
      ? t('public_result_no_expiry')
      : expiresAt
        ? t('public_result_valid_until', { date: utcToLocalTime(expiresAt, t('date_format')) })
        : ''

  return (
    <View style={styles.container}>
      <View style={styles.academyRow}>
        {!!academyLogo && <Image source={{ uri: academyLogo }} style={styles.logo} resizeMode="contain" />}
        <Text style={styles.academyName} numberOfLines={1} accessibilityRole="header">
          {academyName}
        </Text>
      </View>
      <Text style={styles.studentLine} numberOfLines={1}>
        {`${studentName} · ${t('public_result_exam_count', { count: examCount })}`}
      </Text>
      {!!expiryText && (
        <View style={styles.metaRow}>
          <Ionicons name="time-outline" size={ms(14)} color={palette.grey[600]} />
          <Text style={styles.metaText}>{expiryText}</Text>
        </View>
      )}
      <View style={styles.metaRow}>
        <Ionicons name="eye-outline" size={ms(14)} color={palette.grey[600]} />
        <Text style={styles.metaText}>{t('public_result_view_only')}</Text>
      </View>
    </View>
  )
}

export default PublicResultBanner

const styles = ScaledSheet.create({
  container: {
    // Shown inside the link-info bottom sheet: align with the sheet title.
    paddingHorizontal: '20@ms',
    paddingTop: '4@ms',
    paddingBottom: '24@ms',
    gap: '6@ms'
  },
  academyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '8@ms'
  },
  logo: {
    width: '28@ms',
    height: '28@ms',
    borderRadius: '6@ms'
  },
  academyName: {
    flexShrink: 1,
    fontSize: '16@ms',
    fontWeight: '800',
    color: palette.grey[900]
  },
  studentLine: {
    fontSize: '14@ms',
    fontWeight: '600',
    color: palette.grey[700]
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '6@ms'
  },
  metaText: {
    flexShrink: 1,
    fontSize: '12@ms',
    color: palette.grey[600]
  }
})
