import { ExamStatus } from '@/utils/enums'

type AttemptState = { isLate?: boolean; status?: ExamStatus; lateStatus?: ExamStatus }

/**
 * Whether the attempt follows the live part's pause / end. An own-timer (late) attempt has its own timer;
 * it still takes the teacher's extra time like every unfinished attempt.
 */
export const followsLiveTimer = (exam?: Pick<AttemptState, 'isLate'>) => !exam?.isLate

/**
 * Whether this attempt is paused: a late attempt reads its own `lateStatus`; the session `status` belongs to
 * the live part. Same rule as the web exam screen (touchstudyfe TouchStudy.Student Exam config/helpers).
 */
export const isAttemptPaused = (exam?: AttemptState) =>
  !!exam && (exam.isLate ? exam.lateStatus === ExamStatus.Paused : exam.status === ExamStatus.Paused)
