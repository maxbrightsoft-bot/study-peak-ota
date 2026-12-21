import React from 'react'
import { Pressable, ScrollView, Text } from 'react-native'
import { useTranslation } from 'react-i18next'
import { ScaledSheet } from 'react-native-size-matters'
import { palette } from '@/theme'
import { utcToLocalTime } from '@/utils/helpers'
import type { PublicResultExam } from '../configs/type'

type PublicExamChipsProps = {
  exams: PublicResultExam[]
  selectedId?: number
  onSelect: (studentExamSessionId: number) => void
}

/** Horizontal exam selector (shown only for 2+ exams). The selected chip is filled. */
const PublicExamChips = ({ exams, selectedId, onSelect }: PublicExamChipsProps) => {
  const { t } = useTranslation()
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      accessibilityRole="tablist"
      accessibilityLabel={t('select_exam')}
    >
      {exams.map(exam => {
        const isSelected = exam.studentExamSessionId === selectedId
        const date = utcToLocalTime(exam.startTime, t('date_format'))
        return (
          <Pressable
            key={exam.studentExamSessionId}
            onPress={() => onSelect(exam.studentExamSessionId)}
            style={[styles.chip, isSelected && styles.chipSelected]}
            accessibilityRole="tab"
            accessibilityState={{ selected: isSelected }}
            accessibilityLabel={`${exam.title ?? ''} ${date}`}
          >
            <Text style={[styles.title, isSelected && styles.textSelected]} numberOfLines={1}>
              {exam.title || exam.examCode || '—'}
            </Text>
            <Text style={[styles.date, isSelected && styles.textSelected]} numberOfLines={1}>
              {date}
            </Text>
          </Pressable>
        )
      })}
    </ScrollView>
  )
}

export default PublicExamChips

const styles = ScaledSheet.create({
  row: {
    gap: '8@ms',
    paddingVertical: '2@ms'
  },
  chip: {
    minHeight: '44@ms',
    maxWidth: '220@ms',
    justifyContent: 'center',
    paddingVertical: '6@ms',
    paddingHorizontal: '14@ms',
    borderRadius: '22@ms',
    borderWidth: 1,
    borderColor: palette.grey[200],
    backgroundColor: palette.common.white
  },
  chipSelected: {
    backgroundColor: palette.main[600],
    borderColor: palette.main[600]
  },
  title: {
    fontSize: '13@ms',
    fontWeight: '700',
    color: palette.grey[700]
  },
  date: {
    fontSize: '11@ms',
    color: palette.grey[600]
  },
  textSelected: {
    color: palette.common.white
  }
})
