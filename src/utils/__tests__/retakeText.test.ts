import { ExamSessionType, ExamStatus, SubjectType } from '@/utils/enums'
import { retakeFlags, retakeText } from '../retakeText'

const t = (key: string) => key

describe('retakeText', () => {
  it('adds the score sentence after a finished attempt', () => {
    expect(retakeText(t, 'base', { isPopQuiz: false, isInProgress: false })).toBe('base\n\nretake_score_replace')
  })

  it('says first that the attempt in progress ends now', () => {
    expect(retakeText(t, 'base', { isPopQuiz: false, isInProgress: true })).toBe(
      'base\n\nretake_ends_current\n\nretake_score_replace'
    )
  })

  it('leaves a pop quiz dialog as it is', () => {
    expect(retakeText(t, 'base', { isPopQuiz: true, isInProgress: false })).toBe('base')
    expect(retakeText(t, 'base', { isPopQuiz: true, isInProgress: true })).toBe('base')
  })
})

describe('retakeFlags', () => {
  const normal = { examSessionType: ExamSessionType.Default }
  // The result's `type` is the subject: Korean has the same number as ExamType.PopQuiz.
  const koreanResult = { ...normal, type: SubjectType.Korean }
  const text = (latest: Parameters<typeof retakeFlags>[0], result: Parameters<typeof retakeFlags>[1]) =>
    retakeText(t, 'base', retakeFlags(latest, result))

  it.each([ExamStatus.InProgress, ExamStatus.Paused])('a Korean-subject exam with lateStatus %s gets both sentences', lateStatus => {
    expect(text({ ...normal, lateStatus }, koreanResult)).toBe('base\n\nretake_ends_current\n\nretake_score_replace')
  })

  it('a finished attempt gets only the score sentence', () => {
    expect(text({ ...normal, lateStatus: ExamStatus.Completed }, koreanResult)).toBe('base\n\nretake_score_replace')
  })

  it('a pop quiz session gets neither', () => {
    const latest = { examSessionType: ExamSessionType.PopQuiz, lateStatus: ExamStatus.InProgress }
    expect(text(latest, undefined)).toBe('base')
  })

  it('takes the session type from the result when the latest session is missing', () => {
    expect(text(undefined, { examSessionType: ExamSessionType.PopQuiz })).toBe('base')
    expect(text(undefined, koreanResult)).toBe('base\n\nretake_score_replace')
    expect(text(null, koreanResult)).toBe('base\n\nretake_score_replace')
  })
})
