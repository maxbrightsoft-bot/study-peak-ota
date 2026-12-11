import React, { FC } from 'react'
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import GuestIcon from '../components/GuestIcon'
import { ScaledSheet } from 'react-native-size-matters'
import ModalBase from '@/components/ModalBase/ModalBase'
import { useAnnounce } from '@/hooks/useAnnounce'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { palette } from '@/theme'
import { GuestAttempt } from '../configs/types'

type GuestAttemptChooserProps = {
  open: boolean
  /** Newest first. */
  attempts: GuestAttempt[]
  pickedId?: number
  isSaving: boolean
  error?: string
  onPick: (studentExamSessionId: number) => void
  onSave: (studentExamSessionId: number) => void
  onClose: () => void
}

/** Which attempt counts for the score: pick a row, then Save. */
const GuestAttemptChooser: FC<GuestAttemptChooserProps> = ({ open, attempts, pickedId, isSaving, error, onPick, onSave, onClose }) => {
  const { t } = useTranslation()
  const titleRef = useDialogFocus(open)
  useAnnounce(error)
  const picked = attempts.find(i => i.studentExamSessionId === pickedId)

  return (
    <ModalBase isVisible={open} onClose={onClose} styleContainer={styles.container}>
      <View style={styles.header}>
        <Text ref={titleRef} style={styles.title} accessibilityRole="header">{t('guest_choose_attempt')}</Text>
        <TouchableOpacity
          style={styles.close}
          onPress={onClose}
          disabled={isSaving}
          accessibilityRole="button"
          accessibilityLabel={t('close')}
        >
          <GuestIcon name="close" size={22} color={palette.grey[900]} />
        </TouchableOpacity>
      </View>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.list}
        accessibilityRole="radiogroup"
        accessibilityLabel={t('guest_choose_attempt')}
      >
        {attempts.map(attempt => (
          <TouchableOpacity
            key={attempt.studentExamSessionId}
            style={[styles.row, attempt === picked ? styles.rowPicked : isSaving && styles.rowDisabled]}
            onPress={() => onPick(attempt.studentExamSessionId)}
            disabled={isSaving}
            accessibilityRole="radio"
            accessibilityLabel={[
              t('guest_attempt_number', { number: attempt.attemptNumber }),
              `${attempt.earned} / ${attempt.total} ${t('points_unit')}`,
              attempt.isProvisional && t('score_provisional'),
              attempt.isSelected && t('guest_attempt_counted')
            ]
              .filter(Boolean)
              .join(', ')}
            accessibilityState={{ checked: attempt === picked, disabled: isSaving }}
          >
            <GuestIcon
              name={attempt === picked ? 'radio-button-on' : 'radio-button-off'}
              size={22}
              color={attempt === picked ? palette.main[600] : palette.grey[500]}
            />
            <View style={styles.info}>
              <Text style={styles.number}>{t('guest_attempt_number', { number: attempt.attemptNumber })}</Text>
              {attempt.isSelected && <Text style={styles.counted}>{t('guest_attempt_counted')}</Text>}
              {attempt.isProvisional && (
                <View style={styles.provisional}>
                  <Text style={styles.provisionalText}>{t('score_provisional')}</Text>
                </View>
              )}
            </View>
            <Text style={styles.score}>{`${attempt.earned} / ${attempt.total} ${t('points_unit')}`}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      {!!error && (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      <TouchableOpacity
        style={[styles.save, !picked && styles.rowDisabled]}
        onPress={() => picked && onSave(picked.studentExamSessionId)}
        disabled={!picked || isSaving}
        accessibilityRole="button"
        accessibilityLabel={t('save')}
        accessibilityState={{ disabled: !picked || isSaving, busy: isSaving }}
      >
        {isSaving ? <ActivityIndicator color={palette.grey[0]} /> : <Text style={styles.saveText}>{t('save')}</Text>}
      </TouchableOpacity>
    </ModalBase>
  )
}

export default GuestAttemptChooser

const styles = ScaledSheet.create({
  container: {
    borderRadius: '20@ms'
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8@ms',
    paddingLeft: '20@ms',
    paddingRight: '8@ms',
    paddingVertical: '8@ms'
  },
  title: {
    flex: 1,
    fontSize: '16@ms',
    fontWeight: '600',
    color: palette.grey[900]
  },
  close: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center'
  },
  error: {
    paddingHorizontal: '20@ms',
    paddingTop: '10@ms',
    fontSize: '14@ms',
    color: palette.error.dark
  },
  scroll: {
    flexShrink: 1
  },
  list: {
    paddingHorizontal: '20@ms',
    gap: '8@ms'
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '10@ms',
    minHeight: 60,
    paddingHorizontal: '14@ms',
    paddingVertical: '10@ms',
    borderRadius: '14@ms',
    borderWidth: 1.5,
    borderColor: palette.grey[200]
  },
  rowPicked: {
    borderColor: palette.main[600],
    backgroundColor: palette.main[50]
  },
  rowDisabled: {
    opacity: 0.6
  },
  number: {
    fontSize: '15@ms',
    fontWeight: '600',
    color: palette.grey[900]
  },
  info: {
    flex: 1,
    minWidth: 0,
    gap: '4@ms'
  },
  score: {
    flexShrink: 0,
    fontSize: '16@ms',
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    color: palette.grey[900]
  },
  provisional: {
    alignSelf: 'flex-start',
    paddingHorizontal: '10@ms',
    paddingVertical: '3@ms',
    borderRadius: '10@ms',
    backgroundColor: palette.grey[100]
  },
  provisionalText: {
    fontSize: '12@ms',
    fontWeight: '600',
    color: palette.grey[700]
  },
  counted: {
    fontSize: '12@ms',
    fontWeight: '600',
    color: palette.main[600]
  },
  save: {
    minHeight: 48,
    marginHorizontal: '20@ms',
    marginTop: '12@ms',
    marginBottom: '20@ms',
    borderRadius: '12@ms',
    backgroundColor: palette.main[600],
    alignItems: 'center',
    justifyContent: 'center'
  },
  saveText: {
    fontSize: '16@ms',
    fontWeight: '700',
    color: palette.grey[0]
  }
})
