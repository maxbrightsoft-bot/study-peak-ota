import { ExamSessionType, ExamStatus } from '@/utils/enums'

type SessionInfo = { examSessionType?: ExamSessionType; lateStatus?: ExamStatus }

/**
 * Flags for a retake from the result screen. The latest attempt decides; the result on screen (maybe an older attempt)
 * only stands in for the session type when the latest one could not be loaded. A result's `type` is the subject.
 */
export const retakeFlags = (latestSession: SessionInfo | null | undefined, resultData: SessionInfo | undefined) => ({
  isPopQuiz: (latestSession?.examSessionType ?? resultData?.examSessionType) === ExamSessionType.PopQuiz,
  isInProgress: latestSession?.lateStatus === ExamStatus.InProgress || latestSession?.lateStatus === ExamStatus.Paused
})

/**
 * Body of a retake confirm dialog: the existing sentence, then what the retake does to the current attempt and score,
 * each as its own paragraph. A pop quiz dialog stays as it is.
 */
export const retakeText = (
  t: (key: string) => string,
  base: string,
  { isPopQuiz, isInProgress }: { isPopQuiz: boolean; isInProgress: boolean }
): string =>
  isPopQuiz
    ? base
    : [base, ...(isInProgress ? [t('retake_ends_current')] : []), t('retake_score_replace')].join('\n\n')
