import React from 'react'
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import GuestIcon from '../components/GuestIcon'
import { ScaledSheet } from 'react-native-size-matters'
import { ConfirmDialog } from '@/components/ModalBase/ConfirmDialog'
import { useAnnounce } from '@/hooks/useAnnounce'
import { retakeText } from '@/utils/retakeText'
import BlankAttemptNotice from '@/components/BlankAttemptNotice'
import { showBlankAttemptNotice } from '@/utils/blankAttempt'
import { palette } from '@/theme'
import useGuestResult from '../hooks/useGuestResult'
import { formatGuestElapsed } from '../configs/helpers'
import GuestAttemptChooser from './GuestAttemptChooser'

const GuestResult = () => {
  const {
    t,
    result,
    error,
    isResultUnavailable,
    isReady,
    secondsLeft,
    isLeaving,
    isRetaking,
    retakeError,
    isRetakeConfirmOpen,
    isChooserOpen,
    pickedId,
    setPickedId,
    isSelecting,
    selectError,
    isScreenReaderOn,
    handleLeave,
    handleRetry,
    openRetakeConfirm,
    cancelRetakeConfirm,
    confirmRetake,
    openChooser,
    closeChooser,
    handleSelectAttempt
  } = useGuestResult()
  useAnnounce(retakeError)

  const isBusy = isLeaving || isRetaking
  // The countdown is paused then (the hook): no frozen "in N s".
  const isDialogOpen = isRetakeConfirmOpen || isChooserOpen
  const isCountdownPaused = isRetaking || isDialogOpen || isSelecting || isScreenReaderOn
  const attemptNumber = result?.attemptNumber ?? 1
  const countedAttempt = result?.canSelect ? result.attempts?.find(i => i.isSelected) : undefined

  const rows = result
    ? [
        ...(countedAttempt
          ? [
              {
                label: t('guest_attempt_counted'),
                value: [
                  t('guest_attempt_number', { number: countedAttempt.attemptNumber }),
                  `${countedAttempt.earned} / ${countedAttempt.total} ${t('points_unit')}`,
                  countedAttempt.isProvisional && t('score_provisional')
                ]
                  .filter(Boolean)
                  .join(' · ')
              }
            ]
          : []),
        { label: t('exam'), value: result.examTitle },
        { label: t('guest_answered'), value: `${result.answeredCount} / ${result.totalQuestions}` },
        { label: t('guest_time_taken'), value: formatGuestElapsed(t, result.elapsedSeconds) },
        ...(attemptNumber > 1 ? [{ label: t('guest_attempt_label'), value: `#${attemptNumber}` }] : [])
      ]
    : []

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScrollView
        contentContainerStyle={styles.content}
        // The dialogs are not native modals: keep the screen reader out of what they cover.
        importantForAccessibility={isDialogOpen ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={isDialogOpen}
      >
        {!isReady ? (
          <ActivityIndicator size="large" color={palette.main[600]} />
        ) : (
          <>
            <View style={[styles.icon, !!error && styles.iconError]}>
              <GuestIcon
                name={error ? 'alert' : 'checkmark'}
                size={40}
                color={error ? palette.red[900] : palette.success.main}
              />
            </View>
            {!error && <Text style={styles.title}>{t('guest_result_title')}</Text>}
            {!!error && <Text style={styles.error}>{error}</Text>}

            {result && (
              <>
                <View style={styles.score}>
                  <Text style={styles.scoreLabel}>{t('score')}</Text>
                  <Text style={styles.scoreValue}>{`${result.earned} / ${result.total} ${t('points_unit')}`}</Text>
                  {result.isProvisional && (
                    <View style={styles.provisional}>
                      <Text style={styles.provisionalText}>{t('score_provisional')}</Text>
                    </View>
                  )}
                </View>
                {showBlankAttemptNotice(result) && <BlankAttemptNotice />}
                <View style={styles.card}>
                  {rows.map(row => (
                    <View key={row.label} style={styles.row}>
                      <Text style={styles.rowLabel}>{row.label}</Text>
                      <Text style={styles.rowValue} numberOfLines={2}>
                        {row.value}
                      </Text>
                    </View>
                  ))}
                  <View style={styles.row}>
                    <Text style={styles.rowLabel}>{t('parent_phone')}</Text>
                    <Text style={styles.rowValue}>{result.maskedParentPhone}</Text>
                  </View>
                </View>
              </>
            )}

            {!isResultUnavailable && (
              <>
                <Text style={styles.share}>{t('guest_result_share_note')}</Text>
                <View style={styles.paper}>
                  <GuestIcon name="document-text-outline" size={18} color={palette.main[600]} />
                  <Text style={styles.paperText}>{t('guest_paper_return_note')}</Text>
                </View>
              </>
            )}

            {!!error && !isResultUnavailable && (
              <TouchableOpacity style={styles.retry} onPress={handleRetry}>
                <Text style={styles.retryText}>{t('retry')}</Text>
              </TouchableOpacity>
            )}
            {result?.canSelect && (
              <TouchableOpacity
                style={[styles.choose, isBusy && styles.nextBusy]}
                onPress={openChooser}
                disabled={isBusy}
                accessibilityRole="button"
                accessibilityState={{ disabled: isBusy }}
              >
                <Text style={styles.chooseText}>{t('guest_choose_attempt')}</Text>
              </TouchableOpacity>
            )}
            {!!retakeError && (
              <Text style={styles.error} accessibilityRole="alert">
                {retakeError}
              </Text>
            )}
            {result?.canRetake && (
              <TouchableOpacity
                style={[styles.retry, isBusy && styles.nextBusy]}
                onPress={openRetakeConfirm}
                disabled={isBusy}
                accessibilityRole="button"
                accessibilityLabel={t('guest_retake')}
                accessibilityState={{ disabled: isBusy, busy: isRetaking }}
              >
                {isRetaking ? (
                  <ActivityIndicator color={palette.grey[0]} />
                ) : (
                  <Text style={styles.retryText}>{t('guest_retake')}</Text>
                )}
              </TouchableOpacity>
            )}
            <TouchableOpacity style={[styles.next, isBusy && styles.nextBusy]} onPress={handleLeave} disabled={isBusy}>
              {isLeaving ? (
                <ActivityIndicator color={palette.main[600]} />
              ) : (
                <Text style={styles.nextText}>
                  {error || isCountdownPaused ? t('guest_result_leave') : t('next_student_countdown', { seconds: Math.max(0, secondsLeft) })}
                </Text>
              )}
            </TouchableOpacity>
          </>
        )}
      </ScrollView>

      <ConfirmDialog
        open={isRetakeConfirmOpen}
        title={t('guest_retake_confirm_title')}
        text={retakeText(t, t('guest_retake_confirm_body', { attempt: attemptNumber + 1 }), {
          isPopQuiz: !!result?.isPopQuiz,
          isInProgress: false
        })}
        okText={t('guest_retake')}
        onConfirm={confirmRetake}
        toggle={cancelRetakeConfirm}
      />
      <GuestAttemptChooser
        open={isChooserOpen}
        attempts={result?.attempts ?? []}
        isSaving={isSelecting}
        error={selectError}
        pickedId={pickedId}
        onPick={setPickedId}
        onSave={handleSelectAttempt}
        onClose={closeChooser}
      />
    </SafeAreaView>
  )
}

export default GuestResult

const styles = ScaledSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: palette.grey[0]
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'stretch',
    paddingHorizontal: '24@ms',
    paddingVertical: '32@ms',
    gap: '16@ms'
  },
  icon: {
    alignSelf: 'center',
    width: '76@ms',
    height: '76@ms',
    borderRadius: '38@ms',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.success.lighter
  },
  iconError: {
    backgroundColor: palette.red[300]
  },
  title: {
    textAlign: 'center',
    fontSize: '22@ms',
    fontWeight: '700',
    color: palette.grey[900]
  },
  error: {
    textAlign: 'center',
    fontSize: '14@ms',
    color: palette.red[900]
  },
  score: {
    alignItems: 'center',
    gap: '4@ms'
  },
  scoreLabel: {
    fontSize: '14@ms',
    color: palette.grey[500]
  },
  scoreValue: {
    fontSize: '34@ms',
    fontWeight: '700',
    color: palette.main[600]
  },
  provisional: {
    paddingHorizontal: '10@ms',
    paddingVertical: '3@ms',
    borderRadius: '10@ms',
    backgroundColor: palette.main[50]
  },
  provisionalText: {
    fontSize: '12@ms',
    fontWeight: '600',
    color: palette.main[600]
  },
  card: {
    padding: '16@ms',
    borderRadius: '14@ms',
    backgroundColor: palette.grey[50],
    gap: '10@ms'
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: '12@ms'
  },
  rowLabel: {
    fontSize: '14@ms',
    color: palette.grey[500]
  },
  rowValue: {
    flexShrink: 1,
    textAlign: 'right',
    fontSize: '14@ms',
    fontWeight: '600',
    color: palette.grey[900]
  },
  share: {
    textAlign: 'center',
    fontSize: '14@ms',
    color: palette.grey[700]
  },
  paper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6@ms'
  },
  paperText: {
    fontSize: '14@ms',
    fontWeight: '600',
    color: palette.main[600]
  },
  retry: {
    height: '52@ms',
    borderRadius: '14@ms',
    backgroundColor: palette.main[600],
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: '12@ms'
  },
  retryText: {
    textAlign: 'center',
    fontSize: '15@ms',
    fontWeight: '600',
    color: palette.grey[0]
  },
  next: {
    height: '52@ms',
    borderRadius: '14@ms',
    borderWidth: 1.5,
    borderColor: palette.main[600],
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: '12@ms'
  },
  choose: {
    alignSelf: 'center',
    marginVertical: '-12@ms',
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: '16@s'
  },
  chooseText: {
    fontSize: '13@ms',
    fontWeight: '600',
    color: palette.main[600],
    textDecorationLine: 'underline'
  },
  nextBusy: {
    opacity: 0.6
  },
  nextText: {
    textAlign: 'center',
    fontSize: '15@ms',
    fontWeight: '600',
    color: palette.main[600]
  }
})
