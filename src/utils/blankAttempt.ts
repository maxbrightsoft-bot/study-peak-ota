import type { GuestResultResponse } from '@/containers/GuestExam/configs/types'
import { ExamSessionType, ExamStatus } from '@/utils/enums'
import type { ExamResult } from '@/utils/types'

/** The student's latest attempt (results/latest). A result does not say whether a late attempt is finished. */
export type LatestAttempt = {
  studentExamSessionId?: number
  studentAttemptNumber?: number
  status?: ExamStatus
  isLate?: boolean
  lateStatus?: ExamStatus
}

const isFinished = (result: ExamResult, latest: LatestAttempt) => {
  if (result.studentExamSessionId === latest.studentExamSessionId)
    return (latest.isLate ? latest.lateStatus : latest.status) === ExamStatus.Completed
  // A retake ends the attempt before it.
  return latest.studentAttemptNumber !== undefined && result.studentAttemptNumber < latest.studentAttemptNumber
}

/**
 * Whether the result alone passes every check that needs no `latest`: only then is it worth asking for one.
 * Blank is as the backend counts it: no stored answer, right or wrong, whatever its duration.
 */
export const needsLatestAttempt = (result: ExamResult | undefined) => {
  // A newer server says it itself.
  if (!result || result.isBlankNotCounted) return false
  const { questions } = result
  return (
    result.isSelected === false &&
    result.studentTotalAttemptTime > 1 &&
    result.studentExamSessionId !== undefined &&
    result.status === ExamStatus.Completed &&
    // A pop quiz has its own choice rule: a blank attempt is not dropped for being blank there.
    result.examSessionType !== undefined &&
    result.examSessionType !== ExamSessionType.PopQuiz &&
    !!questions?.length &&
    questions.every(({ selectedAnswers, textualAnswers }) => {
      // Only one of the two is sent for a question type; neither means the answers are unknown.
      const known = Array.isArray(selectedAnswers) || Array.isArray(textualAnswers)
      return known && !selectedAnswers?.length && !textualAnswers?.length
    })
  )
}

const isGuestBlankNotCounted = (result: GuestResultResponse) =>
  result.answeredCount === 0 &&
  result.isProvisional === false &&
  result.isPopQuiz === false &&
  !!result.attempts?.some(i => i.attemptNumber === result.attemptNumber && i.isSelected === false) &&
  result.attempts.some(i => i.isSelected === true)

/** The latest attempt, only while the student reads their own result (not a teacher, not a shared link). */
export const ownLatestAttempt = <T>(isStudent: boolean | undefined, isShareLink: boolean, latest: T) =>
  isStudent && !isShareLink ? latest : undefined

/**
 * Whether the result on screen is a blank attempt that is not counted while another attempt of the person is.
 * False whenever that is not certain. For the student's or guest's own screens only.
 */
export const showBlankAttemptNotice = (
  result: ExamResult | GuestResultResponse | undefined,
  latest?: LatestAttempt | null
): boolean => {
  if (!result) return false
  // A guest result lists finished attempts only, so it needs no `latest`.
  // Also right while a self-paced exam is still open, which the older way below cannot tell.
  if ('questions' in result && result.isBlankNotCounted) return true
  if ('questions' in result) return !!latest && needsLatestAttempt(result) && isFinished(result, latest)
  return isGuestBlankNotCounted(result as GuestResultResponse)
}
