/**
 * The questions of an answer sheet that changed since the last confirmed send, in sheet order.
 * The server keeps the answers of the questions a send leaves out.
 */
export const pickChangedQuestions = <T extends { questionId: number }>(questions: T[], changed: ReadonlySet<number>): T[] =>
  questions.filter(question => changed.has(question.questionId))

/** A quiet pause after the last change before the changed answers are sent. */
export const ANSWER_IDLE_MS = 2000
/** Random extra wait, picked once per batch of changes, so a whole class does not send at the same moment. */
export const ANSWER_JITTER_MS = 2000
/** The longest an unsent change waits, counted from the first unsent change. */
export const ANSWER_MAX_WAIT_MS = 5000

/** 0..ANSWER_JITTER_MS-1. */
export const pickJitter = (random: () => number = Math.random): number => Math.floor(random() * ANSWER_JITTER_MS)

/** When to send: idle + jitter after the latest change, but never later than MAX_WAIT after the first unsent one. */
export const nextSendAt = (now: number, firstChangeAt: number, jitterMs: number): number =>
  Math.min(now + ANSWER_IDLE_MS + jitterMs, firstChangeAt + ANSWER_MAX_WAIT_MS)

/** The limit of an exam answer request: one that hangs must not hold back the sends behind it. A pop quiz has its own. */
export const ANSWER_REQUEST_TIMEOUT_MS = 15000

/** A pop quiz sends the full list this long after the last change (the pacing above is for exams only). */
export const POP_QUIZ_DEBOUNCE_MS = 500

/**
 * Whether the exam's question set differs from the screen's. The ids the server returns decide (set equality, in any
 * order); a server that sends none keeps the old one-shot flag, honoured for full sends only. Same rule as the web.
 */
export const shouldReloadQuestions = (
  examQuestionIds: number[] | undefined,
  screenIds: readonly number[],
  questionsChanged: boolean,
  isPartialSend: boolean
): boolean => {
  if (!examQuestionIds) return questionsChanged && !isPartialSend
  const screen = new Set(screenIds)
  const server = new Set(examQuestionIds)
  return screen.size !== server.size || examQuestionIds.some(id => !screen.has(id))
}

/**
 * Whether the server saved a sent question without a choice the student selected: the teacher deleted that option. The
 * response holds the saved choices as strings in `answers`. A question it lacks, or one with text answers, is not
 * compared. Same rule as the web.
 */
export const isSelectionDropped = (
  sent: readonly { questionId: number; selectedAnswers?: number[]; textualAnswers?: string[] }[],
  returned?: readonly { questionId: number; answers?: string[] }[]
): boolean => {
  const saved = new Map(returned?.map(row => [row.questionId, row.answers]))
  return sent.some(({ questionId, selectedAnswers, textualAnswers }) => {
    const answers = saved.get(questionId)
    if (!answers || textualAnswers?.length) return false
    return !!selectedAnswers?.some(choice => !answers.includes(String(choice)))
  })
}

/**
 * A partial send refused because it does not carry every question: a server that still requires the full list. The
 * same sheet is then sent once as a full send. A refused full send is a real refusal. Same rule as the web.
 */
export const shouldResendFull = (isPartialSend: boolean, body?: { status?: number; message?: unknown } | null): boolean =>
  isPartialSend &&
  body?.status === 0 &&
  typeof body.message === 'string' &&
  /^InvalidRequest:\s*QuestionIdsDoNotMatch\s*$/.test(body.message)

/** Waits before a quick resend after a temporary failure (409, 5xx); a send that still fails after these is shown. */
export const ANSWER_RETRY_DELAYS_MS = [2000, 3500, 5000]
/** Each wait before an automatic resend is up to 30% shorter or longer, so a class hit by the same failure does not resend together. */
const spread = (ms: number, random: () => number): number => Math.round(ms * (0.7 + 0.6 * random()))

/** A class that comes back online together does not send at the same moment. */
const RECONNECT_SPREAD_MS = 3000
export const reconnectDelay = (random: () => number = Math.random): number => Math.round(random() * RECONNECT_SPREAD_MS)

/** The wait before a restarted exam is joined once more: a short loss of the network or a 503 may be over by then. */
export const rejoinDelay = (random: () => number = Math.random): number => Math.round(2000 + random() * 1000)

/** The 4xx answers that may pass by waiting: sign-in, timeout, conflict, pause, too early, too many requests. */
const PASSING_4XX = [401, 408, 409, 423, 425, 429]
export const isPermanentRefusal = (status?: number): boolean =>
  status !== undefined && status >= 400 && status < 500 && !PASSING_4XX.includes(status)

/**
 * The wait before quick resend number `attempt` (0-based), or undefined when they are used up (see slowResendDelay). Only for a
 * temporary failure that is not the network (see networkResendDelay) and not a pause (the screen syncs the pause and
 * the resume sends again). Same rule as the web.
 */
export const autoResendDelay = (
  attempt: number,
  isNetworkError: boolean,
  isPaused: boolean,
  random: () => number = Math.random
): number | undefined =>
  isNetworkError || isPaused || attempt >= ANSWER_RETRY_DELAYS_MS.length
    ? undefined
    : spread(ANSWER_RETRY_DELAYS_MS[attempt], random)

/** The wait between the resends after the quick ones, and after a pause or 429: until the server takes the answers. */
const SLOW_RETRY_DELAY_MS = 30000
export const slowResendDelay = (random: () => number = Math.random): number =>
  spread(SLOW_RETRY_DELAY_MS, random)

/** Waits before an automatic resend after a network error; the last one repeats. */
const NETWORK_RETRY_DELAYS_MS = [5000, 10000, 20000, 30000]

/**
 * The wait before automatic resend number `attempt` (0-based) after a network error: it never gives up. Not on the web:
 * its app flusher also sends the backup of the open exam, the mobile one leaves that to the screen.
 */
export const networkResendDelay = (attempt: number, random: () => number = Math.random): number =>
  spread(NETWORK_RETRY_DELAYS_MS[Math.min(attempt, NETWORK_RETRY_DELAYS_MS.length - 1)], random)

/**
 * A full send refused because its question ids are not the exam's (a server that requires the full list, while the
 * teacher added or deleted a question). The answers are not wrong: reload the questions, keep the answers and send the
 * full list again. Same rule as the web.
 */
export const isQuestionSetRefusal = (isPartialSend: boolean, body?: { status?: number; message?: unknown } | null): boolean =>
  !isPartialSend &&
  body?.status === 0 &&
  typeof body.message === 'string' &&
  /^InvalidRequest:\s*QuestionIdsDoNotMatch\s*$/.test(body.message)

/** The answer stamps may run this far ahead of the server clock; further, the device clock was wrong and is now corrected. */
export const STAMP_AHEAD_LIMIT_MS = 5000
/** How far ahead of its own clock the server still takes an answer time (BE ExamConstants.ClientClockToleranceMs). */
export const SERVER_CLOCK_TOLERANCE_MS = 60000

/** A send refused because its time is ahead of the server's clock: the device clock was wrong, the answers are fine. */
export const isFutureStampRefusal = (body?: { status?: number; message?: unknown } | null): boolean =>
  body?.status === 0 && body.message === 'InvalidRequest: LastAnswerTimeInFuture'

/**
 * lastAnswerTime above now becomes now, and every answerTime above the result becomes the result (the server refuses a
 * question answered after its sheet). The same object when nothing changes.
 */
export const clampAnswerTimes = <T extends { lastAnswerTime: number; questions: { answerTime?: number }[] }>(sheet: T, now: number): T => {
  const lastAnswerTime = Math.min(sheet.lastAnswerTime, now)
  const isAhead = (question: { answerTime?: number }) => (question.answerTime ?? 0) > lastAnswerTime
  if (lastAnswerTime === sheet.lastAnswerTime && !sheet.questions.some(isAhead)) return sheet
  return {
    ...sheet,
    lastAnswerTime,
    questions: sheet.questions.map(question => (isAhead(question) ? { ...question, answerTime: lastAnswerTime } : question))
  }
}

/**
 * A sheet stamped by a clock that was ahead, brought back to now. The first answer tapped on that clock also counted
 * the error as its duration: it comes off that question and the running time alike, so the durations still fit in it.
 * A question answered before keeps its duration (the server may have saved it and takes no shorter one).
 */
export const lowerSheetTimes = <T extends { lastAnswerTime: number; runningTime?: number; questions: { answerTime?: number; duration?: number }[] }>(
  sheet: T,
  now: number
): T => {
  const ahead = sheet.lastAnswerTime - now
  const lowered = clampAnswerTimes(sheet, now)
  const isHolder = (question: { answerTime?: number; duration?: number }) => (question.answerTime ?? 0) > now && (question.duration ?? 0) - ahead >= 1000
  const holder = ahead > 0 ? sheet.questions.findIndex(isHolder) : -1
  if (holder < 0 || sheet.runningTime === undefined) return lowered
  return {
    ...lowered,
    runningTime: sheet.runningTime - ahead,
    questions: lowered.questions.map((question, i) => (i === holder ? { ...question, duration: question.duration! - ahead } : question))
  }
}

/** How long a send waits for the server time: the answers behind it wait too. */
export const CLOCK_CHECK_BOUND_MS = 5000

/** HTTP 420 "Exam has finished": the sheet's time is after the exam's end. An older server sends no errorKey. */
const isExamFinishedRefusal = (error: unknown): boolean => {
  const response = (error as { response?: { status?: number; data?: { errorKey?: unknown } } } | undefined)?.response
  const errorKey = response?.data?.errorKey
  return response?.status === 420 && (errorKey === undefined || errorKey === 'ExamHasFinished')
}

/** The sent sheet's time is before the one the server holds. */
const isOlderStampRefusal = (body?: { status?: number; message?: unknown } | null): boolean =>
  body?.status === 0 && body.message === 'InvalidRequest: LastAnswerTimeMustBeGreaterThanOldLastAnswerTime'

/** What the sends of one entry say about a question. */
type SentQuestion = {
  answerTime: number
  duration: number
  shortestDuration: number
  contents: readonly string[]
  /** The student's newest answer as far as this app knew, not an older one shown by a list read before a save. order: of its send. */
  newest?: { content: string; order: number }
}
/** One send, or several merged. endedAt: by the app's own running clock, which a correction does not move. */
type SentSheet = { lastAnswerTime: number; runningTime: number; questions: ReadonlyMap<number, SentQuestion>; endedAt?: number; isConfirmed?: boolean }
/**
 * By attempt (sentTimesKey): the sheets this app sent and the server did not refuse. It may hold them, also when its response
 * was lost. A clock that was ahead and is corrected gives newer answers earlier times than these.
 * One entry for all the server confirmed, and one for each other send that can still matter (see withEnded).
 */
const sentTimes = new Map<string, readonly SentSheet[]>()
let sendCount = 0
/** For tests. */
export const countSentSheets = (key: string): number => sentTimes.get(key)?.length ?? 0
/** Attempts with a clock that was ahead and is corrected: the server may hold a longer duration than the sheet has. */
const correctedAttempts = new Set<string>()
/** By attempt and question: the answer the student gave last, also when the server refused it. */
const newestAnswers = new Map<string, Map<number, string>>()
/** The backup key alone is not enough: a student's next attempt at the exam has the same one. */
export const sentTimesKey = (backupKey: string, studentExamSessionId?: number): string => `${backupKey}~${studentExamSessionId ?? ''}`
export const getSentTime = (key: string): number | undefined => {
  const sent = sentTimes.get(key)
  return sent && Math.max(...sent.map(({ lastAnswerTime }) => lastAnswerTime))
}
/** The attempt was restarted: the server holds nothing of it any more. */
export const forgetSentTimes = (key: string): void => {
  sentTimes.delete(key)
  correctedAttempts.delete(key)
  newestAnswers.delete(key)
}

type TimedSheet = { lastAnswerTime: number; runningTime?: number; questions: { questionId: number; answerTime?: number; duration?: number }[] }

/** What the student answered, without its times. */
const contentOf = (question: object): string => {
  const { selectedAnswers, textualAnswers, unit, isStar, confidence } = question as Partial<SheetAnswer>
  return JSON.stringify([selectedAnswers ?? [], textualAnswers ?? [], unit ?? '', !!isStar, confidence ?? null])
}

/** The sends the server can hold, those it confirmed always: it refuses a time after the exam's end, or more than the tolerance ahead of the moment it gets the sheet. */
const heldSheets = (sent: readonly SentSheet[], now: number, endTime = Infinity): SentSheet[] => {
  const uptime = performance.now()
  return sent.filter(({ lastAnswerTime, isConfirmed, endedAt = uptime }) => isConfirmed || lastAnswerTime <= Math.min(endTime, now - (uptime - endedAt) + SERVER_CLOCK_TOLERANCE_MS))
}

const longestDuration = (held: readonly SentSheet[], questionId: number): number =>
  Math.max(0, ...held.map(({ questions }) => questions.get(questionId)?.duration ?? 0))

/**
 * Whether the sheet's answer is the one sent last (`lastGiven`: also when refused), or the student changed it since: tapped now, with more time than was
 * sent, or never sent and with more time than the question had in an earlier send. Any other one may be older than the saved one.
 */
const isNewestAnswer = (sent: readonly SentSheet[], held: readonly SentSheet[], question: TimedSheet['questions'][number], lastGiven?: string): boolean => {
  if ((question as Partial<SheetAnswer>).isActivelyAnswered) return true
  const answers = sent.flatMap(({ questions }) => questions.get(question.questionId) ?? [])
  const last = answers.flatMap(({ newest }) => newest ?? []).sort((a, b) => a.order - b.order).pop()
  const content = contentOf(question)
  const duration = question.duration ?? 0
  if (!last || last.content === content || lastGiven === content || duration > longestDuration(held, question.questionId)) return true
  return answers.every(({ contents }) => !contents.includes(content)) && answers.some(({ shortestDuration }) => duration > shortestDuration)
}

/**
 * Just after the latest sent time the server may hold, when that is between the two times; undefined when there is none.
 */
const timeAfterSent = (held: readonly SentSheet[], after: number, now: number, endTime = Infinity): number | undefined => {
  const times = held.map(({ lastAnswerTime }) => lastAnswerTime + 1)
  const taken = times.filter(time => time > after && time <= Math.min(now + SERVER_CLOCK_TOLERANCE_MS, endTime))
  return taken.length ? Math.max(...taken) : undefined
}

const mergeSheets = (a: SentSheet, b: SentSheet): SentSheet => {
  const questions = new Map(a.questions)
  b.questions.forEach((sent, id) => {
    const other = questions.get(id)
    questions.set(id, other ? {
      answerTime: Math.max(other.answerTime, sent.answerTime),
      duration: Math.max(other.duration, sent.duration),
      shortestDuration: Math.min(other.shortestDuration, sent.shortestDuration),
      contents: Array.from(new Set([...other.contents, ...sent.contents])),
      newest: (other.newest?.order ?? -1) > (sent.newest?.order ?? -1) ? other.newest : sent.newest
    } : sent)
  })
  return { ...a, lastAnswerTime: Math.max(a.lastAnswerTime, b.lastAnswerTime), runningTime: Math.max(a.runningTime, b.runningTime), questions }
}

/** Whether `sheet` has at least every time of `other`, and the server can hold it whenever it can hold that one. */
const covers = (sheet: SentSheet, other: SentSheet, endTime?: number): boolean => {
  const isHeldToo =
    sheet.isConfirmed ||
    (sheet.endedAt !== undefined && other.endedAt !== undefined &&
      sheet.lastAnswerTime - sheet.endedAt <= other.lastAnswerTime - other.endedAt &&
      (sheet.lastAnswerTime === other.lastAnswerTime || (endTime !== undefined && sheet.lastAnswerTime <= endTime)))
  return isHeldToo && sheet.lastAnswerTime >= other.lastAnswerTime && sheet.runningTime >= other.runningTime &&
    Array.from(other.questions).every(([id, { answerTime, duration }]) => {
      const sent = sheet.questions.get(id)
      return !!sent && sent.answerTime >= answerTime && sent.duration >= duration
    })
}

/** The sends after one of them ended: what the server confirmed is one entry, and a send another one covers goes into that. */
const withEnded = (sent: readonly SentSheet[], ended: SentSheet, endTime?: number): SentSheet[] => {
  let merged = ended
  const isMerged = (other: SentSheet) => {
    if (!(merged.isConfirmed && other.isConfirmed) && !(other.endedAt !== undefined && !other.isConfirmed && covers(merged, other, endTime))) return false
    merged = mergeSheets(merged, other)
    return true
  }
  const others = sent.filter(other => other !== ended)
  // The confirmed ones first: together they cover more.
  const rest = others.filter(other => !(other.isConfirmed && isMerged(other))).filter(other => !isMerged(other))
  return [...rest, merged]
}

/** The longest time this app sent for a question, and the running time sent, that the server may hold: more than the screen shows, when that send's response was lost. */
export const getSentDuration = (key: string, questionId: number, now: number): { duration: number; runningTime: number } => {
  const held = heldSheets(sentTimes.get(key) ?? [], now)
  return { duration: longestDuration(held, questionId), runningTime: Math.max(0, ...held.map(({ runningTime }) => runningTime)) }
}

/** Thrown by a send that made no request. */
export class NotSentError extends Error {
  readonly isNotSent = true
}

/** Sends the sheet and keeps its times, unless the server refuses it or it never went out. */
const sendAndKeepTimes = async <T extends TimedSheet, R extends { data?: any }>(sheet: T, send: (sheet: T) => Promise<R>, key: string, newest: ReadonlySet<number>, endTime?: number): Promise<R> => {
  const order = (sendCount += 1)
  const entry: SentSheet = {
    lastAnswerTime: sheet.lastAnswerTime,
    runningTime: sheet.runningTime ?? 0,
    // The server skips a question with no time or duration.
    questions: new Map(
      sheet.questions
        .filter(({ answerTime, duration }) => answerTime && duration)
        .map(question => {
          const content = contentOf(question)
          const duration = question.duration!
          return [question.questionId, { answerTime: question.answerTime!, duration, shortestDuration: duration, contents: [content], newest: newest.has(question.questionId) ? { content, order } : undefined }]
        })
    )
  }
  sentTimes.set(key, [...(sentTimes.get(key) ?? []), entry])
  /** isConfirmed undefined: refused, or it never went out. */
  const end = (isConfirmed?: boolean) => {
    const sent = sentTimes.get(key)
    // Forgotten meanwhile.
    if (!sent?.includes(entry)) return
    const left = isConfirmed === undefined ? sent.filter(other => other !== entry) : withEnded(sent.filter(other => other !== entry), { ...entry, endedAt: performance.now(), isConfirmed }, endTime)
    if (left.length) sentTimes.set(key, left)
    else sentTimes.delete(key)
  }
  try {
    const response = await send(sheet)
    const status = response?.data?.status
    end(status === 0 ? undefined : status === 1)
    return response
  } catch (error) {
    const { isNotSent, response } = (error ?? {}) as { isNotSent?: boolean; response?: { status?: number } }
    end(isNotSent || isPermanentRefusal(response?.status) ? undefined : false)
    throw error
  }
}

/**
 * The sheet with the times the server asks for beside what was sent before: an answer keeps at least the answer time it
 * was sent with (up to the sheet's own time), and the running time is not below the one sent and covers the durations
 * sent, also of an answer taken back since. A clock that was ahead made both too large; once it is corrected,
 * the newest answer also keeps at least the duration it was sent with. An older one does not: the server names it by its shorter duration.
 * The same object when nothing changes.
 */
const keepSentTimes = <T extends TimedSheet>(sheet: T, held: readonly SentSheet[], keepsDurationOf: ReadonlySet<number>): T => {
  if (!held.length) return sheet
  const questions = sheet.questions.map(question => {
    const { questionId, answerTime, duration } = question
    if (!answerTime) return question
    const sentTime = Math.max(0, ...held.map(sheet => sheet.questions.get(questionId)?.answerTime ?? 0))
    return {
      ...question,
      answerTime: Math.max(answerTime, Math.min(sentTime, sheet.lastAnswerTime)),
      duration: duration && keepsDurationOf.has(questionId) ? Math.max(duration, longestDuration(held, questionId)) : duration
    }
  })
  const ids = new Set([...held.flatMap(({ questions: answers }) => Array.from(answers.keys())), ...questions.map(({ questionId }) => questionId)])
  const durations = new Map(questions.map(({ questionId, duration }) => [questionId, duration ?? 0]))
  const total = Array.from(ids).reduce((sum, id) => sum + Math.max(durations.get(id) ?? 0, longestDuration(held, id)), 0)
  const runningTime = sheet.runningTime === undefined ? undefined : Math.max(sheet.runningTime, total, ...held.map(sheet => sheet.runningTime))
  const isSame = (question: T['questions'][number], i: number) => question.answerTime === sheet.questions[i].answerTime && question.duration === sheet.questions[i].duration
  return runningTime === sheet.runningTime && questions.every(isSame) ? sheet : { ...sheet, runningTime, questions }
}

/**
 * Sends a sheet; refused for a time ahead of the server's clock, it reads the server time again and sends the sheet
 * once more with its times lowered to it. On an exam shorter than the clock error that refusal is "Exam has finished":
 * it stands when the sheet was not ahead. Lowered to just after a time this app sent itself when that one is later. Rejects when the time is not read within the bound. Returns the last response and the sheet that went out with it.
 * `attempt` (its sentTimesKey and the exam's end, when known): refused for a time before one this app sent itself, the
 * sheet goes out once more just after that one. Not when the server would refuse that time too: then the refusal stands.
 */
export const sendWithRightClock = async <T extends { lastAnswerTime: number; runningTime?: number; questions: { questionId: number; answerTime?: number; duration?: number }[] }, R extends { data?: any }>(
  made: T,
  sendSheet: (sheet: T) => Promise<R>,
  resync: () => Promise<void>,
  getNow: () => number,
  attempt?: { key: string; endTime?: number }
): Promise<{ response: R; sheet: T }> => {
  const sent = (attempt && sentTimes.get(attempt.key)) ?? []
  const getHeld = () => heldSheets(sent, getNow(), attempt?.endTime)
  // As the sheet was made: lowered, a changed answer can have a shorter duration than the one before it.
  const given = (attempt && newestAnswers.get(attempt.key)) ?? new Map<number, string>()
  const newestQuestions = made.questions.filter(question => isNewestAnswer(sent, getHeld(), question, given.get(question.questionId)))
  const newest = new Set(newestQuestions.map(({ questionId }) => questionId))
  if (attempt) newestAnswers.set(attempt.key, new Map([...Array.from(given), ...newestQuestions.map(question => [question.questionId, contentOf(question)] as const)]))
  const send = (next: T) => (attempt ? sendAndKeepTimes(next, sendSheet, attempt.key, newest, attempt.endTime) : sendSheet(next))
  const keepTimes = (next: T) => keepSentTimes(next, getHeld(), attempt && correctedAttempts.has(attempt.key) ? newest : new Set())
  const sheet = keepTimes(made)
  let finished: unknown
  try {
    const response = await send(sheet)
    // The same time again: the server holds a later one from elsewhere.
    if (isOlderStampRefusal(response?.data)) {
      const lastAnswerTime = timeAfterSent(getHeld(), sheet.lastAnswerTime + 1, getNow(), attempt?.endTime)
      if (lastAnswerTime === undefined) return { response, sheet }
      correctedAttempts.add(attempt!.key)
      const raised = keepTimes({ ...sheet, lastAnswerTime })
      try {
        return { response: await send(raised), sheet: raised }
      } catch (error) {
        // The exam ended earlier than this app knows.
        if (isExamFinishedRefusal(error)) return { response, sheet }
        throw error
      }
    }
    if (!isFutureStampRefusal(response?.data)) return { response, sheet }
  } catch (error) {
    if (!isExamFinishedRefusal(error)) throw error
    finished = error
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const bound = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Server time not confirmed')), CLOCK_CHECK_BOUND_MS)
  })
  await Promise.race([resync(), bound]).finally(() => clearTimeout(timer))
  const now = getNow()
  if (finished && sheet.lastAnswerTime <= now) throw finished
  // Not before a time this app sent: the server refuses that too.
  const next = timeAfterSent(getHeld(), now, now, Math.min(attempt?.endTime ?? Infinity, sheet.lastAnswerTime - 1))
  if (attempt) correctedAttempts.add(attempt.key)
  // From the sheet as it was made: what the wrong clock let it keep may not be on the server.
  const lowered = keepTimes(lowerSheetTimes(made, next ?? now))
  return { response: await send(lowered), sheet: lowered }
}

/**
 * The sent questions the server names as not saved (refusedQuestionIds). Status 0: they are the reason nothing was saved;
 * status 1: the rest was saved. None: the sheet was refused as a whole, or the server is older. Same rule as the web.
 */
export const pickRefused = <T extends { questionId: number }>(
  questions: T[],
  body?: { data?: { refusedQuestionIds?: number[] } | null } | null
): T[] => {
  const ids = body?.data?.refusedQuestionIds
  return Array.isArray(ids) ? questions.filter(question => ids.includes(question.questionId)) : []
}

/** The server skips a question with no time or duration: a sheet of only such questions saves nothing. */
export const hasSavableAnswer = (questions: readonly { answerTime?: number; duration?: number }[]): boolean =>
  questions.some(question => !!question.answerTime && !!question.duration)

/**
 * Sends a stored sheet (see sendWithRightClock). Refused for the questions the server names, the others go out once more
 * without them. A server that takes only the full list leaves the first refusal standing. `key`: its sentTimesKey.
 */
export const sendBackupSheet = async <T extends { lastAnswerTime: number; runningTime?: number; questions: { questionId: number; answerTime?: number; duration?: number }[] }, R extends { data?: any }>(
  backup: T,
  send: (sheet: T) => Promise<R>,
  resync: () => Promise<void>,
  getNow: () => number,
  key: string
): Promise<R> => {
  const { response, sheet } = await sendWithRightClock(backup, send, resync, getNow, { key })
  const refused = response?.data?.status === 0 ? pickRefused(sheet.questions, response.data) : []
  const others = sheet.questions.filter(question => !refused.includes(question))
  if (!refused.length || !hasSavableAnswer(others)) return response
  const { response: second } = await sendWithRightClock({ ...sheet, questions: others }, send, resync, getNow, { key })
  return shouldResendFull(true, second?.data) ? response : second
}

/** The answer fields a sent sheet holds for one question. */
type SheetAnswer = {
  questionId: number
  selectedAnswers?: unknown
  textualAnswers?: unknown
  duration?: number
  isStar?: boolean
  confidence?: unknown
  answerTime?: number
  unit?: string
  isActivelyAnswered?: boolean
}

/**
 * Puts the answers of a refused sheet back onto the reloaded questions: questions still in the exam keep the sheet's
 * answer, new questions stay as the server sent them, deleted ones are gone with the reload.
 */
export const overlaySheetAnswers = <Q extends { id: number }>(questions: Q[], sheet: readonly SheetAnswer[]): Q[] => {
  const byId = new Map(sheet.map(answer => [answer.questionId, answer]))
  return questions.map(question => {
    const answer = byId.get(question.id)
    if (!answer) return question
    const { questionId: _questionId, isActivelyAnswered: _isActivelyAnswered, ...fields } = answer
    return { ...question, ...fields }
  })
}
