import type { StoredAnswerBackup } from '@/utils/helpers/answerBackup'
import { isBlankTextAnswer } from '@/utils/helpers/html'
import { isTextType } from '@/utils/helpers/textbook'
import { QuestionAnswerType } from '@/utils/enums'
import type { StudentAnswerRequest } from '@/utils/types'

export type PopQuizSheetQuestion = {
  id: number
  selectedAnswers?: number[]
  textualAnswers?: string[]
  duration: number
  isStar: boolean
  /** Server time (ms) of the last tap; 0 when unanswered. */
  answerTime: number
}

/** All the student's answers, as of their last tap: what is saved on the phone and sent to the server. */
export type PopQuizSheet = Omit<StoredAnswerBackup, 'questions'> & {
  lastAnswerTime: number
  runningTime: number
  questions: PopQuizSheetQuestion[]
}

export type PopQuizTiming = {
  now: number
  questionStartTime: number
  sessionStartTime: number
  initialRunningTime: number
}

type BuildInput = {
  /** The screen's question list, with the last saved values. */
  questions: any[]
  /** The unsent sheet, if any. */
  previous: PopQuizSheet | null
  questionId: number
  selected: number[]
  textual: string[]
  timing: PopQuizTiming
  studentExamSessionId?: number
}

const MIN_DURATION_MS = 1000

/** Text boxes with something in them, in order: a blank box is never sent. */
export const nonBlankTextAnswers = (answers: string[]): string[] => answers.filter(answer => !isBlankTextAnswer(answer))

/** True when any box of a text answer is blank (the student must fill or delete it before moving on). */
export const hasBlankTextBox = (answers: string[]): boolean => answers.some(answer => isBlankTextAnswer(answer))

/** Next/Finish is refused while a text question being taken (not previewed) has a blank box. */
export const blocksNextOnBlankBox = (isPreview: boolean, isText: boolean, answers: string[]): boolean =>
  !isPreview && isText && hasBlankTextBox(answers)

/** One box removed by position; the others keep their order and content. */
export const removeTextBox = (answers: string[], index: number): string[] => answers.filter((_, i) => i !== index)

export type PopQuizChoiceMode = 'text' | 'single' | 'multiple'

export const popQuizChoiceMode = (type: QuestionAnswerType): PopQuizChoiceMode => {
  if (isTextType(type)) return 'text'
  return type === QuestionAnswerType.MultipleChoice || type === QuestionAnswerType.MultipleCorrectAnswers ? 'multiple' : 'single'
}

const answersOf = (question: any, selected: number[], textual: string[]) =>
  isTextType(question.questionAnswerType) ? { textualAnswers: nonBlankTextAnswers(textual) } : { selectedAnswers: selected }

const isAnswered = (question: any, selected: number[], textual: string[]) =>
  isTextType(question.questionAnswerType) ? nonBlankTextAnswers(textual).length > 0 : selected.length > 0

const plainText = (answer: string) =>
  (answer || '')
    .replace(/[\u200B\uFEFF]/g, '')
    .replace(/&nbsp;|\u00A0/g, ' ')
    .replace(/^<p>([\s\S]*)<\/p>$/, '$1');

/** The editor wraps a saved answer in <p> and adds invisible characters when it shows it: that is no edit. */
export const isSameTextAnswer = (a: string, b: string) => plainText(a) === plainText(b);

const savedQuestion = (question: any, now: number): PopQuizSheetQuestion => {
  const selected = question.selectedAnswers ?? []
  const textual = question.textualAnswers ?? []
  const base = { id: question.id, ...answersOf(question, selected, textual), isStar: false }
  if (!isAnswered(question, selected, textual)) return { ...base, duration: 0, answerTime: 0 }
  const answerTime = question.answerTime ? new Date(question.answerTime).getTime() : 0
  return {
    ...base,
    duration: Math.round(question.duration > 0 ? question.duration : MIN_DURATION_MS),
    answerTime: answerTime > 0 ? answerTime : now
  }
}

/** The sheet after a tap on one question: the others keep their unsent answer, else their saved one. */
export const buildPopQuizSheet = ({
  questions,
  previous,
  questionId,
  selected,
  textual,
  timing,
  studentExamSessionId
}: BuildInput): PopQuizSheet => {
  const { now, questionStartTime, sessionStartTime, initialRunningTime } = timing
  const unsent = previous?.studentExamSessionId === studentExamSessionId ? previous?.questions : undefined
  const sheetQuestions = questions.map((question): PopQuizSheetQuestion => {
    if (question.id !== questionId) return unsent?.find(item => item.id === question.id) ?? savedQuestion(question, now)
    // The server refuses clearing a saved answer.
    if (!isAnswered(question, selected, textual)) return savedQuestion(question, now)
    return {
      id: question.id,
      ...answersOf(question, selected, textual),
      duration: Math.round(Math.max(MIN_DURATION_MS, (question.duration || 0) + now - questionStartTime)),
      isStar: false,
      answerTime: now
    }
  })
  const answeredTime = sheetQuestions.reduce((sum, question) => sum + question.duration, 0)
  return {
    lastAnswerTime: now,
    runningTime: Math.round(Math.max(initialRunningTime + now - sessionStartTime, answeredTime)),
    questions: sheetQuestions,
    studentExamSessionId
  }
}

/** `isUnsent`: restored from the phone, so the server doesn't have it. */
const savedTime = (question: any) => (question?.answerTime && !question.isUnsent ? new Date(question.answerTime).getTime() : 0)

/** A sheet refused for a reason other than the end, to send again: the answers the server doesn't have count as made now. */
export const restampRefused = (refused: PopQuizSheet, questions: any[], now: number): PopQuizSheet => ({
  ...refused,
  questions: refused.questions.map(item => {
    const saved = questions.find(question => question.id === item.id)
    // Answered meanwhile elsewhere (e.g. another device): the server's answer and time are the base.
    if (item.answerTime === 0) return saved && savedTime(saved) > 0 ? savedQuestion(saved, now) : item
    const isSaved = item.answerTime === savedTime(saved)
    // The server refuses a duration below the saved one.
    return isSaved ? item : { ...item, answerTime: now, duration: Math.max(item.duration, Math.round(saved?.duration || 0)) }
  })
})

export const toAnswerRequest = (sheet: PopQuizSheet): StudentAnswerRequest => ({
  lastAnswerTime: sheet.lastAnswerTime,
  runningTime: sheet.runningTime,
  questions: sheet.questions.map(({ id, ...question }) => ({ questionId: id, ...question })),
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
})
