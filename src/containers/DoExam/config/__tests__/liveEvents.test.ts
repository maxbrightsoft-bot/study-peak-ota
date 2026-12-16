import { ExamStatus } from '@/utils/enums'
import { followsLiveTimer, isAttemptPaused } from '../liveEvents'

describe('isAttemptPaused', () => {
  it.each([
    ['late attempt running while the live part is paused', { isLate: true, lateStatus: ExamStatus.InProgress, status: ExamStatus.Paused }, false],
    ['late attempt paused', { isLate: true, lateStatus: ExamStatus.Paused, status: ExamStatus.InProgress }, true],
    ['live-part attempt while the session is paused', { isLate: false, lateStatus: undefined, status: ExamStatus.Paused }, true],
    ['live-part attempt running', { isLate: false, status: ExamStatus.InProgress }, false],
    ['no exam yet', undefined, false],
  ])('%s', (_name, exam, expected) => {
    expect(isAttemptPaused(exam as any)).toBe(expected)
  })
})

describe('followsLiveTimer', () => {
  it('is false only for an own-timer (late) attempt', () => {
    expect(followsLiveTimer({ isLate: true })).toBe(false)
    expect(followsLiveTimer({ isLate: false })).toBe(true)
    expect(followsLiveTimer(undefined)).toBe(true)
  })
})
