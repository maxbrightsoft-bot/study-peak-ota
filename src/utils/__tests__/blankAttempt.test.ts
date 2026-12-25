import { ExamSessionType, ExamStatus, ExamType } from '@/utils/enums'
import { needsLatestAttempt, ownLatestAttempt, showBlankAttemptNotice } from '../blankAttempt'

type Result = Parameters<typeof showBlankAttemptNotice>[0]
type Latest = Parameters<typeof showBlankAttemptNotice>[1]

const choice = (selectedAnswers: number[]) => ({ selectedAnswers, textualAnswers: null, duration: 0 })
const textual = (textualAnswers: string[]) => ({ selectedAnswers: null, textualAnswers, duration: 0 })
const blankQuestions = [choice([]), textual([])]

// The student result of a blank attempt while another attempt counts.
const student = {
  isSelected: false,
  studentTotalAttemptTime: 2,
  studentExamSessionId: 12,
  studentAttemptNumber: 1,
  status: ExamStatus.Completed,
  examSessionType: ExamSessionType.Default,
  questions: blankQuestions
}
// The result has no late fields: they come with the latest attempt (results/latest).
const latest = {
  studentExamSessionId: 12,
  studentAttemptNumber: 1,
  status: ExamStatus.Completed,
  isLate: true,
  lateStatus: ExamStatus.Completed
}
const studentShows = (change: object, latestChange: object = {}) =>
  showBlankAttemptNotice(
    { ...student, ...change } as unknown as Result,
    { ...latest, ...latestChange } as unknown as Latest
  )

const attempt = (attemptNumber: number, isSelected: boolean) => ({ attemptNumber, isSelected })
// The guest result of the same: attempt 2 is blank, attempt 1 counts.
const guest = {
  answeredCount: 0,
  isProvisional: false,
  isPopQuiz: false,
  attemptNumber: 2,
  attempts: [attempt(2, false), attempt(1, true)]
}
const guestShows = (change: object) => showBlankAttemptNotice({ ...guest, ...change } as unknown as Result)

describe('showBlankAttemptNotice: student result', () => {
  it('shows for a finished blank attempt while another attempt counts', () => {
    expect(studentShows({})).toBe(true)
  })

  it('shows for a finished attempt of a live exam', () => {
    expect(studentShows({}, { isLate: false, lateStatus: ExamStatus.Default })).toBe(true)
  })

  it('shows for an older attempt while the latest one is still going', () => {
    const older = { studentExamSessionId: 11, studentAttemptNumber: 0 }
    expect(studentShows(older, { lateStatus: ExamStatus.InProgress })).toBe(true)
  })

  it.each([
    ['it is in progress', { lateStatus: ExamStatus.InProgress }],
    ['it is paused', { lateStatus: ExamStatus.Paused }],
    ['its live exam is not completed', { isLate: false, status: ExamStatus.InProgress }],
    ['the latest attempt cannot be matched', { studentExamSessionId: undefined }],
    ['the latest attempt is an earlier one than the result', { studentExamSessionId: 11, studentAttemptNumber: 0 }]
  ])('is hidden when %s', (_, latestChange) => {
    expect(studentShows({}, latestChange)).toBe(false)
  })

  it('treats pop quiz content in an ordinary session as the ordinary session', () => {
    expect(studentShows({ examType: ExamType.PopQuiz, type: ExamType.PopQuiz })).toBe(true)
  })

  it('shows when the server says so, without the latest attempt and while the exam is open', () => {
    const said = { ...student, isBlankNotCounted: true, status: ExamStatus.InProgress, isSelected: true } as unknown as Result
    expect(showBlankAttemptNotice(said)).toBe(true)
    expect(needsLatestAttempt(said as Parameters<typeof needsLatestAttempt>[0])).toBe(false)
  })

  it('is hidden without the latest attempt', () => {
    expect(showBlankAttemptNotice(student as unknown as Result, undefined)).toBe(false)
    expect(showBlankAttemptNotice(student as unknown as Result, null)).toBe(false)
  })

  it.each([
    ['the attempt counts (only attempt, or chosen)', { isSelected: true }],
    ['there is only this attempt', { studentTotalAttemptTime: 1 }],
    ['the exam is not completed', { status: ExamStatus.InProgress }],
    ['a choice question is answered, right or wrong', { questions: [choice([2]), textual([])] }],
    ['a text question is answered', { questions: [choice([]), textual(['x'])] }],
    ['it is a pop quiz', { examSessionType: ExamSessionType.PopQuiz }]
  ])('is hidden when %s', (_, change) => {
    expect(studentShows(change)).toBe(false)
  })

  it.each(['isSelected', 'studentTotalAttemptTime', 'status', 'studentExamSessionId', 'examSessionType', 'questions'])(
    'is hidden without %s',
    field => {
      expect(studentShows({ [field]: undefined })).toBe(false)
    }
  )

  it('is hidden without questions or without their answer fields', () => {
    expect(studentShows({ questions: [] })).toBe(false)
    expect(studentShows({ questions: [choice([]), { duration: 0 }] })).toBe(false)
  })

  it('accepts a response that leaves null fields out', () => {
    expect(studentShows({ questions: [{ selectedAnswers: [] }, { textualAnswers: [] }] })).toBe(true)
  })
})

describe('showBlankAttemptNotice: guest result', () => {
  it('shows for a finished blank attempt while another attempt counts', () => {
    expect(guestShows({})).toBe(true)
  })

  it.each([
    ['the attempt has an answer', { answeredCount: 1 }],
    ['the score is provisional', { isProvisional: true }],
    ['it is a pop quiz', { isPopQuiz: true }],
    ['the blank attempt counts', { attempts: [attempt(2, true), attempt(1, false)] }],
    ['there is only this attempt', { attemptNumber: 1, attempts: [attempt(1, true)] }],
    ['no attempt counts', { attempts: [attempt(2, false), attempt(1, false)] }],
    ['the shown attempt is not among the finished ones', { attemptNumber: 3 }]
  ])('is hidden when %s', (_, change) => {
    expect(guestShows(change)).toBe(false)
  })

  it.each(['answeredCount', 'isProvisional', 'isPopQuiz', 'attemptNumber', 'attempts'])('is hidden without %s', field => {
    expect(guestShows({ [field]: undefined })).toBe(false)
  })
})

describe('showBlankAttemptNotice', () => {
  it('is hidden without a result', () => {
    expect(showBlankAttemptNotice(undefined)).toBe(false)
  })
})

describe('ownLatestAttempt', () => {
  it('gives the latest attempt to a student reading their own result', () => {
    expect(ownLatestAttempt(true, false, latest)).toBe(latest)
  })

  it.each([
    ['a shared link', true, true],
    ['a teacher', false, false],
    ['a visitor without an account', undefined, true]
  ])('gives nothing on %s', (_, isStudent, isShareLink) => {
    expect(ownLatestAttempt(isStudent, isShareLink, latest)).toBeUndefined()
  })
})
