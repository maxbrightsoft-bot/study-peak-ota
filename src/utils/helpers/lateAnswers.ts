/**
 * Answers made after the exam's end, which the server did not save: left out of a saved sheet (a guest: status 1,
 * refusedQuestionIds), or refused with the whole sheet, whose last sheet made in time is sent instead (420, examEndTime).
 * The exam is closing then and may show no message, so they wait here, by backup key, until the ended exam or the guest
 * result tells the student once. In memory only. Never log them.
 */

/** How long the app's toast stays (the default of react-native-toast-message). */
const TOAST_MS = 4000
/** A message the app hides sooner than this counts as not read. */
const READ_MS = 2000

type LateAnswer = { questionId: number; selectedAnswers?: unknown[]; textualAnswers?: unknown[]; answerTime?: number }
type Notes = { waiting: Map<string, LateAnswer>; told: Set<string>; shown: Map<string, LateAnswer>; shownAt: number }
type SheetQuestion = Omit<LateAnswer, 'questionId'> & { id: number }

const notesByKey = new Map<string, Notes>()
let listener: (() => void) | undefined

const idOf = ({ questionId, selectedAnswers, textualAnswers }: LateAnswer) => JSON.stringify([questionId, selectedAnswers ?? [], textualAnswers ?? []])

/** A message about this attempt's late answers is on the screen now. */
export const markLateAnswersTold = (key: string): void => {
  const notes = notesByKey.get(key)
  if (!notes?.waiting.size) return
  notes.waiting.forEach((_, id) => notes.told.add(id))
  Object.assign(notes, { waiting: new Map(), shown: notes.waiting, shownAt: Date.now() })
}

/** isTold: the screen shows the message itself. The same answer is never noted twice. */
export const noteLateAnswers = (key: string, late: LateAnswer[], isTold = false): void => {
  if (!late.length) return
  const notes: Notes = notesByKey.get(key) ?? { waiting: new Map(), told: new Set(), shown: new Map(), shownAt: 0 }
  notesByKey.set(key, notes)
  late.forEach(answer => {
    if (!notes.told.has(idOf(answer))) notes.waiting.set(idOf(answer), answer)
  })
  if (isTold) markLateAnswersTold(key)
  else if (notes.waiting.size) listener?.()
}

/** The server saved these: a late answer is settled by a save of it, or of a newer answer. The sheet made in time has an older one. */
export const noteSavedAnswers = (key: string, saved: LateAnswer[]): void => {
  const waiting = notesByKey.get(key)?.waiting
  if (!waiting?.size) return
  saved.forEach(answer =>
    waiting.forEach((late, id) => {
      if (late.questionId === answer.questionId && (id === idOf(answer) || (answer.answerTime ?? 0) > (late.answerTime ?? 0))) waiting.delete(id)
    })
  )
}

/** The answers of a refused sheet that its last sheet made in time does not have. */
export const pickLateAnswers = (refused: readonly SheetQuestion[], inTime: readonly SheetQuestion[]): LateAnswer[] => {
  const toLate = ({ id, ...question }: SheetQuestion): LateAnswer => ({ ...question, questionId: id })
  const kept = new Set(inTime.map(question => idOf(toLate(question))))
  return refused.map(toLate).filter(answer => !kept.has(idOf(answer)))
}

/** The app hid the toast: a message nobody could read yet waits again. */
export const lateAnswersHidden = (key: string): void => {
  const notes = notesByKey.get(key)
  if (!notes || Date.now() - notes.shownAt >= READ_MS) return
  notes.shown.forEach((late, id) => {
    notes.told.delete(id)
    notes.waiting.set(id, late)
  })
  notes.shown = new Map()
}

/** True when the caller has to tell the student now. */
export const takeLateAnswers = (key: string): boolean => {
  if (!notesByKey.get(key)?.waiting.size) return false
  markLateAnswersTold(key)
  return true
}

/** Every late answer of the attempt is told. */
export const areLateAnswersTold = (key: string): boolean => {
  const notes = notesByKey.get(key)
  return !!notes?.told.size && !notes.waiting.size
}

/** Whether their message can still be on the screen. */
export const isLateAnswerMessageShown = (key: string): boolean => Date.now() - (notesByKey.get(key)?.shownAt ?? 0) < TOAST_MS

export const forgetLateAnswers = (key: string): void => void notesByKey.delete(key)

/** Called when an answer waits to be told (one listener). Returns the removal. */
export const onLateAnswer = (onWaiting: () => void): (() => void) => {
  listener = onWaiting
  return () => {
    if (listener === onWaiting) listener = undefined
  }
}
