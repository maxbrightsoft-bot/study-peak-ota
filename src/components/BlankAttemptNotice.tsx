import React from 'react'
import { Text } from 'react-native'
import { useTranslation } from 'react-i18next'
import { ScaledSheet } from 'react-native-size-matters'
import { palette } from '@/theme'
import { keepWords } from '@/utils/keepWords'

/** Shown next to a score of 0 that does not count: see showBlankAttemptNotice. */
const BlankAttemptNotice = () => {
  const { t } = useTranslation()
  const text = t('blank_attempt_not_counted')
  return (
    <Text style={styles.notice} accessibilityLabel={text}>
      {keepWords(text)}
    </Text>
  )
}

export default BlankAttemptNotice

const styles = ScaledSheet.create({
  notice: {
    paddingHorizontal: '12@ms',
    paddingVertical: '8@ms',
    borderRadius: '10@ms',
    backgroundColor: palette.main[50],
    textAlign: 'center',
    fontSize: '13@ms',
    color: palette.grey[700]
  }
})
