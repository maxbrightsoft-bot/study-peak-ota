import { useMemo } from 'react'
import { ActivityIndicator, Text, TouchableOpacity, View, ScrollView } from 'react-native'
import { Button } from 'react-native-paper'
import useLiveResult from '../hooks/useLiveResult'
import { utcToLocalTime } from '@/utils/helpers'
import { palette, TYPO } from '@/theme'
import SlideDrawerRoot from '@/components/ModalBase/SlideDrawerRoot'
import TextTooltip from '@/components/Tooltip/TextTooltip'
import { Ionicons } from '@expo/vector-icons'
import { ScaledSheet } from 'react-native-size-matters'
import { ExamStatus } from '@/utils/enums'
import { isTextType } from '@/utils/helpers/textbook'
import { isQuestionAnswered } from '../hooks/useExam'
import BlankAttemptNotice from '@/components/BlankAttemptNotice'
import { showBlankAttemptNotice } from '@/utils/blankAttempt'

interface Props {
  open: boolean
  examCode: string
  studentExamSessionId?: number | string
  hasPendingAnswers?: () => boolean
  onClose?: () => void
  handleExamEnd: () => void
  handleDetailExamResult: () => void
}

const LiveResultDialog = ({ open, onClose = () => {}, examCode, studentExamSessionId, hasPendingAnswers, handleExamEnd, handleDetailExamResult }: Props) => {
  const { t, examResult, totalTime, resultData, latestAttempt, isLoading, isError, isSettled, refetch } = useLiveResult({ examCode, studentExamSessionId, hasPendingAnswers })

  const hasUnsolved = useMemo(() => {
    if (!resultData?.questions?.length) return false
    const isCompleted = resultData.isLate
      ? resultData.lateStatus === ExamStatus.Completed
      : resultData.status === ExamStatus.Completed
    if (isCompleted) return false
    return resultData.questions.some((q: any) => !isQuestionAnswered(q))
  }, [resultData])

  const scoreDisplay = useMemo(() => {
    if (examResult?.score && examResult.score > 0) {
      return examResult.score
    }
    if (resultData?.questions?.length) {
      const correctQuestions = resultData.questions.filter((q: any) => q.isCorrect)
      const hasQuestionScore = resultData.questions.some((q: any) => q.score !== undefined && q.score !== null && Number(q.score) > 0)
      if (hasQuestionScore) {
        return correctQuestions.reduce((sum: number, q: any) => sum + (Number(q.score) || 0), 0)
      }
      return correctQuestions.length
    }
    return examResult?.score ?? 0
  }, [examResult?.score, resultData?.questions])

  return (
    <SlideDrawerRoot onClose={onClose} visible={open}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={onClose}
          activeOpacity={0.7}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          <Ionicons name="close" size={24} color={palette.grey[900]} />
        </TouchableOpacity>
        <View>
          <Text style={{ fontSize: 16, fontWeight: '600', color: '#222222' }}>{t('exam_end')}</Text>
        </View>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView
        style={styles.scrollWrapper}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {isLoading ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={palette.main[600]} />
            <Text style={styles.loadingTitle}>{t('calculating_exam_score')}</Text>
            <Text style={styles.loadingSub}>{t('please_wait_a_moment')}</Text>
          </View>
        ) : isError || !examResult ? (
          <View style={styles.loadingContainer}>
            <Ionicons name="alert-circle-outline" size={48} color={palette.red[500]} />
            <Text style={styles.loadingTitle}>{t('failed_to_load_exam_result')}</Text>
            <Text style={styles.loadingSub}>{t('check_network_and_try_again')}</Text>
            <View style={[styles.buttonContainer, { width: '100%', marginTop: 24 }]}>
              <Button mode="contained" style={styles.filledButton} labelStyle={styles.filledText} onPress={refetch}>
                {t('try_again')}
              </Button>
              <Button mode="outlined" style={styles.outlineButton} labelStyle={styles.outlineText} onPress={handleExamEnd}>
                {t('exam_end')}
              </Button>
            </View>
          </View>
        ) : (
          <View style={styles.container}>
            <TextTooltip
              text={examResult?.title || ''}
              numberOfLines={2}
              textStyle={styles.examTitle}
              placement='bottom'
            />

            <Text style={styles.score}>{t('score_format', { score: scoreDisplay })}</Text>

            {/* Empty until the server has the final figure; the line keeps its height. */}
            <Text style={styles.percentage}>
              {isSettled ? `${t('percentage_among_students')}: ${Number(examResult.percentageAmongStudents ?? 0).toFixed(2)}%` : ' '}
            </Text>

            {/* Below the score's own lines: it can arrive late and must not push them apart. */}
            {showBlankAttemptNotice(resultData, latestAttempt) && (
              <View style={styles.notice}>
                <BlankAttemptNotice />
              </View>
            )}

            <View style={styles.infoBlock}>
              <InfoRow label={t('exam_date')} value={utcToLocalTime(examResult?.startTime, t('full_date_time_format'))} />
              <InfoRow label={t('exam_duration')} value={totalTime} />
              <InfoRow label={t('number_of_questions')} value={`${resultData?.questions?.length || 0} ${t('questions')}`} />
            </View>

            <View style={styles.buttonContainer}>
              {hasUnsolved && (
                <Button
                  mode="contained"
                  style={[styles.filledButton, { backgroundColor: palette.main[500] }]}
                  labelStyle={styles.filledText}
                  onPress={onClose}
                >
                  {t('solve_undone_questions')}
                </Button>
              )}

              <Button
                mode="outlined"
                style={styles.outlineButton}
                labelStyle={styles.outlineText}
                onPress={handleDetailExamResult}
              >
                {t('view_details')}
              </Button>

              <Button mode="contained" style={styles.filledButton} labelStyle={styles.filledText} onPress={handleExamEnd}>
                {t('exam_end')}
              </Button>
            </View>
          </View>
        )}
      </ScrollView>
    </SlideDrawerRoot>
  )
}

const InfoRow = ({ label, value }: { label: string; value: string }) => (
  <View style={styles.infoRow}>
    <Text style={styles.infoLabel}>{label}</Text>
    <Text style={styles.infoValue}>{value}</Text>
  </View>
)

const styles = ScaledSheet.create({
  scrollWrapper: {
    flex: 1
  },
  scrollContent: {
    flexGrow: 1
  },
  container: {
    paddingHorizontal: '24@ms',
    paddingTop: '24@ms',
    paddingBottom: '32@ms'
  },
  loadingContainer: {
    paddingHorizontal: '24@ms',
    paddingVertical: '48@ms',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingTitle: {
    fontSize: '17@ms',
    fontWeight: '700',
    color: palette.grey[900],
    marginTop: '16@ms',
    marginBottom: '6@ms',
    textAlign: 'center',
  },
  loadingSub: {
    fontSize: '13@ms',
    color: palette.grey[500],
    textAlign: 'center',
  },
  examTitle: {
    ...TYPO.heading3,
    textAlign: 'center',
    marginBottom: '12@ms'
  },
  backButton: {
    width: '40@ms',
    height: '40@ms',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: {
    ...TYPO.button2,
    color: palette.main[500]
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: '16@ms',
    paddingHorizontal: '20@ms'
  },
  score: {
    fontSize: '36@ms',
    fontWeight: '700',
    textAlign: 'center',
    color: palette.main[600],
    marginBottom: '6@ms'
  },
  percentage: {
    textAlign: 'center',
    color: palette.grey[500],
    marginBottom: '24@ms'
  },
  notice: {
    marginBottom: '16@ms'
  },
  infoBlock: {
    marginBottom: '24@ms'
  },
  // A value that does not fit beside its label at a large font goes below it
  infoRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: '8@ms',
    marginBottom: '12@ms'
  },
  infoLabel: {
    ...TYPO.button4,
    color: palette.grey[500]
  },
  infoValue: {
    ...TYPO.button4,
    flexShrink: 1,
    color: palette.grey[800]
  },
  buttonContainer: {
    gap: '12@ms'
  },
  outlineButton: {
    borderRadius: '12@ms',
    paddingVertical: '8@ms',
    borderColor: palette.main[500]
  },
  outlineText: {
    color: palette.main[500]
  },
  filledButton: {
    borderRadius: '12@ms',
    paddingVertical: '8@ms',
    backgroundColor: palette.main[600]
  },
  filledText: {
    color: '#FFF'
  }
})

export default LiveResultDialog
