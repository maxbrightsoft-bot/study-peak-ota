// The history of an exam answer backup: what the unsent taps changed. One tap after the exam's end gets the whole sheet
// refused, so the app then sends the last sheet made before the end instead.
// Same rules as the web (touchstudyfe TouchStudy.Student src/services/answerBackupHistory.ts): change both together.

/** About 100 KB in the worst case; the oldest entries go first. */
export const MAX_EARLIER_SHEETS = 500

/** Typing in one text answer: steps closer than this to the last kept step are merged into it. */
export const TYPING_MERGE_MS = 5000

/** The JSON size of the history, in characters: a long essay typed over many seconds must not fill the device. */
export const MAX_EARLIER_CHARS = 200_000

interface SheetQuestion {
  id: number
  textualAnswers?: unknown[]
  duration?: number
}

/** The sheet as it was before a tap: only the questions that tap changed. */
export interface EarlierSheet {
  lastAnswerTime: number
  runningTime?: number
  questions: SheetQuestion[]
}

export interface AnswerSheet {
  lastAnswerTime?: number
  runningTime?: number
  questions?: SheetQuestion[]
  earlier?: EarlierSheet[]
}

/** The question without what every typing step changes: the text, and the duration that grows with each edit. */
const withoutTyping = (question: SheetQuestion) =>
  JSON.stringify(question, (key, value) => (key === 'textualAnswers' || key === 'duration' ? undefined : value))

/** `next` plus the history of the unsent sheet before it. */
export const keepEarlierSheets = <T extends AnswerSheet>(
  previous: AnswerSheet | null | undefined,
  next: T
): T & { earlier: EarlierSheet[] } => {
  const before = previous?.questions
  const after = next.questions
  const isSameAttempt =
    !!before && !!after && before.length === after.length && before.every((question, i) => question.id === after[i].id)
  if (!isSameAttempt || previous?.lastAnswerTime === undefined) return { ...next, earlier: [] }
  const entry: EarlierSheet = {
    lastAnswerTime: previous.lastAnswerTime,
    runningTime: previous.runningTime,
    questions: before.filter((question, i) => JSON.stringify(question) !== JSON.stringify(after[i]))
  }
  const earlier = previous.earlier ?? []
  const lastStep = earlier[earlier.length - 1]
  const touched = before.findIndex((question, i) => JSON.stringify(question) !== JSON.stringify(after[i]))
  // Only the text of one question changed, soon after the step before it and the last kept one, which holds only that question and differs from
  // this sheet only in text too: that step stands in for it, so at most TYPING_MERGE_MS of typing is lost and no other
  // tap (another question, confidence, star, choice) is ever merged away.
  const isTyping =
    entry.questions.length === 1 &&
    !!before[touched]?.textualAnswers?.length &&
    !!after[touched]?.textualAnswers?.length &&
    lastStep?.questions.length === 1 &&
    lastStep.questions[0].id === entry.questions[0].id &&
    withoutTyping(before[touched]) === withoutTyping(after[touched]) &&
    withoutTyping(lastStep.questions[0]) === withoutTyping(before[touched]) &&
    previous.lastAnswerTime - lastStep.lastAnswerTime < TYPING_MERGE_MS &&
    next.lastAnswerTime !== undefined &&
    next.lastAnswerTime - previous.lastAnswerTime < TYPING_MERGE_MS
  const kept = (isTyping ? earlier : [...earlier, entry]).slice(-MAX_EARLIER_SHEETS)
  while (kept.length && JSON.stringify(kept).length > MAX_EARLIER_CHARS) kept.shift()
  return { ...next, earlier: kept }
}

/**
 * The newest earlier sheet made no later than endTime, with the history before it. Nothing when the refused sheet itself
 * was in time: that refusal was not about the time, so going further back can't help.
 */
export const sheetBefore = <T extends AnswerSheet>(backup: T, endTime: number): T | undefined => {
  if (backup.lastAnswerTime !== undefined && backup.lastAnswerTime <= endTime) return undefined
  const earlier = backup.earlier ?? []
  let questions = backup.questions ?? []
  for (let i = earlier.length - 1; i >= 0; i--) {
    const changed = new Map(earlier[i].questions.map(question => [question.id, question]))
    questions = questions.map(question => changed.get(question.id) ?? question)
    if (earlier[i].lastAnswerTime <= endTime) {
      const restored: T & { rejected?: boolean; rejectedAt?: number; retry?: unknown } = {
        ...backup,
        lastAnswerTime: earlier[i].lastAnswerTime,
        runningTime: earlier[i].runningTime,
        questions,
        earlier: earlier.slice(0, i)
      }
      if (!i) delete restored.earlier
      delete restored.rejected
      delete restored.rejectedAt
      delete restored.retry
      return restored
    }
  }
  return undefined
}

/** The end time in a 420 "Exam has finished"; undefined for anything else (also from an older backend). */
export const getExamEndTime = (error: unknown): number | undefined => {
  const response = (error as { response?: { status?: number; data?: { errorKey?: unknown; examEndTime?: unknown } } } | undefined)?.response
  const endTime = response?.data?.examEndTime
  return response?.status === 420 && response.data?.errorKey === 'ExamHasFinished' && typeof endTime === 'number'
    ? endTime
    : undefined
}
