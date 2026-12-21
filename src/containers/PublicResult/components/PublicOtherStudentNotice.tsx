import React from 'react'
import { Text, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Ionicons } from '@expo/vector-icons'
import { ScaledSheet, ms } from 'react-native-size-matters'
import { palette } from '@/theme'

type PublicOtherStudentNoticeProps = {
  studentName: string
}

/** Signed-in user who is not the link's student: explain whose result this is. Stays visible on the page. */
const PublicOtherStudentNotice = ({ studentName }: PublicOtherStudentNoticeProps) => {
  const { t } = useTranslation()

  return (
    <View style={styles.notice} accessibilityRole="text">
      <Ionicons name="information-circle-outline" size={ms(16)} color={palette.main[600]} />
      <Text style={styles.noticeText}>{t('public_result_other_student_notice', { name: studentName })}</Text>
    </View>
  )
}

export default PublicOtherStudentNotice

const styles = ScaledSheet.create({
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '6@ms',
    backgroundColor: palette.main[50],
    borderRadius: '12@ms',
    paddingVertical: '8@ms',
    paddingHorizontal: '12@ms'
  },
  noticeText: {
    flexShrink: 1,
    fontSize: '12@ms',
    fontWeight: '700',
    color: palette.main[600]
  }
})
