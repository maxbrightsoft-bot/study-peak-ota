import CommonDialog from '@/components/ModalBase/CommonDialog'
import TextTooltip from '@/components/Tooltip/TextTooltip'
import { palette } from '@/theme'
import { InfoExamSessionByCode } from '@/utils/types'
import { keepWords } from '@/utils/keepWords'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { View, Text } from 'react-native'
import { ScaledSheet } from 'react-native-size-matters'

interface Props {
  open: boolean
  onClose: () => void
  examSession?: InfoExamSessionByCode
}

// At a large font a label wraps at its spaces, not inside a Korean word
const Label = ({ text }: { text: string }) => (
  <Text style={styles.label} accessibilityLabel={text}>{keepWords(text)}</Text>
)

const InfoExamCode = ({ onClose, open, examSession }: Props) => {
  const { t } = useTranslation()
  return (
    <CommonDialog isVisible={open} onClose={onClose} title={t('confirm_exam_info')}>
      <View style={styles.container}>
        <View style={styles.row}>
          <Label text={t('exam_name')} />
          <View style={{ width: '60%' }}>
            <TextTooltip
              text={examSession?.title || ''}
              containerStyle={{ width: '100%' }}
            >
              <Text style={[styles.value, { width: '100%', maxWidth: '100%' }]} numberOfLines={2} ellipsizeMode="tail">
                {examSession?.title || ''}
              </Text>
            </TextTooltip>
          </View>
        </View>
        <View style={styles.row}>
          <Label text={t('exam_code')} />
          <Text style={styles.value} numberOfLines={1} ellipsizeMode="tail">{examSession?.code}</Text>
        </View>

        <View style={styles.row}>
          <Label text={t('exam_subject')} />
          <Text style={styles.value} numberOfLines={2} ellipsizeMode="tail">{examSession?.subject}</Text>
        </View>

        <View style={styles.row}>
          <Label text={t('grade_class')} />
          <Text style={styles.value}>
            {t('number_grade', { number: examSession?.grade })} {examSession?.classes.join(', ')}
          </Text>
        </View>

        <View style={styles.row}>
          <Label text={t('teacher_name')} />
          <Text style={styles.value} numberOfLines={2} ellipsizeMode="tail">{examSession?.teacherName}</Text>
        </View>

      </View>
    </CommonDialog>
  )
}

const styles = ScaledSheet.create({
  container: {},

  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '8@ms'
  },

  label: {
    fontSize: '14@ms',
    color: palette.grey[500],
    fontWeight: '500',
    flexShrink: 1,
    marginRight: '8@ms'
  },

  value: {
    maxWidth: '60%',
    fontSize: '13@ms',
    fontWeight: '500',
    color: '#222222',
    textAlign: 'right'
  },

  startText: {
    marginTop: '16@ms',
    fontSize: '14@ms',
    color: palette.main[600],
    textAlign: 'center',
    fontWeight: '600'
  }
})

export default InfoExamCode
