import AsyncStorage from '@react-native-async-storage/async-storage'
import { AnswerSheet, EarlierSheet, sheetBefore } from './answerBackupHistory'
import { pickLateAnswers } from './lateAnswers'

/**
 * Local exam answer backups (`rc.`/`grc.` keys) and the rules for when they may go (offline-answer-durability
 * contract): a backup is removed only after the server confirmed that same content, kept (marked `rejected`)
 * when the server refused it for good, and kept for a retry on anything temporary. Never log a backup:
 * it holds answers.
 */

/** Backups (also rejected ones) older than this after their last write may be swept. */
export const BACKUP_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

/** Final refusals: no such attempt (404), the 30-day window is over (410), answer after the end (420). */
const REJECTED_HTTP_STATUSES = [404, 410, 420]
/** late-answers 400s for a malformed body: final like a 404. */
const REJECTED_BAD_REQUEST_MESSAGES = ['InvalidDeviceKey', 'InvalidStudentExamSessionId']
const TOO_MANY_REQUESTS = 429

/** `throttled` (429): kept like `retry`, and the flusher ends its run (one per-IP limiter for all guest public routes). */
export type AnswerOutcome = 'delivered' | 'rejected' | 'retry' | 'throttled'

export type StoredAnswerBackup = {
  /** Server time (ms) of the last answer: compared with what was sent, so a newer write is never removed. */
  lastAnswerTime?: number
  runningTime?: number
  questions?: unknown[]
  /** Textbook: ids of the questions the student answered themselves since the last confirmed send (study time is counted for these). */
  activeQuestionIds?: number[]
  /** What the unsent taps changed (answerBackupHistory). */
  earlier?: EarlierSheet[]
  /** The server refused this content for good: no more retries, kept until the 30-day sweep. */
  rejected?: boolean
  /** Guest backups: what late-answers needs to deliver them without a token. */
  studentExamSessionId?: number
  code?: string
  domain?: string
  isLearningSpace?: boolean
  /** Device time (Date.now()) of the last local write: what the 30-day sweep ages by (the device clock it is compared with). */
  writtenAt?: number
}

export const getHttpStatus = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } } | undefined)?.response?.status

/** A teacher pause is temporary (BE: 423 ProblemDetails with `errorKey: 'ExamHasPaused'`): always retried, never rejected. */
const PAUSED_HTTP_STATUS = 423
const PAUSED_ERROR_KEY = 'ExamHasPaused'
/** The teacher deleted the guest attempt being answered (BE: 420 `ExamAttemptRemoved`): a final refusal, like any other 420. */
const ATTEMPT_REMOVED_ERROR_KEY = 'ExamAttemptRemoved'

type ResponseBody = { status?: unknown; message?: unknown; errorKey?: unknown }

const bodyOf = (data: unknown): ResponseBody | undefined =>
  data && typeof data === 'object' ? (data as ResponseBody) : undefined

/**
 * What a send of a backup came to: `response` is the axios response (body `{ status, data }`), `error` what it threw.
 * Only a body with `status === 1` is delivered: any other 2xx (a captive-portal HTML page, `{}`, empty) is retried.
 */
export const classifyAnswerOutcome = (response?: { data?: unknown } | null, error?: unknown): AnswerOutcome => {
  if (error !== undefined && error !== null) {
    const status = getHttpStatus(error)
    const body = bodyOf((error as { response?: { data?: unknown } }).response?.data)
    if (status === PAUSED_HTTP_STATUS || body?.errorKey === PAUSED_ERROR_KEY) return 'retry'
    if (status === TOO_MANY_REQUESTS) return 'throttled'
    if (status !== undefined && REJECTED_HTTP_STATUSES.includes(status)) return 'rejected'
    if (status === 400 && typeof body?.message === 'string' && REJECTED_BAD_REQUEST_MESSAGES.includes(body.message)) return 'rejected'
    return 'retry'
  }
  const body = bodyOf(response?.data)
  if (!body || body.errorKey === PAUSED_ERROR_KEY) return 'retry'
  if (body.status === 1) return 'delivered'
  return body.status === 0 ? 'rejected' : 'retry'
}

/** The send was refused because the teacher paused the exam (the screen may have missed that event while offline). */
export const isExamPausedOutcome = (response?: { data?: unknown } | null, error?: unknown): boolean => {
  if (error !== undefined && error !== null) {
    const body = bodyOf((error as { response?: { data?: unknown } }).response?.data)
    return getHttpStatus(error) === PAUSED_HTTP_STATUS || body?.errorKey === PAUSED_ERROR_KEY
  }
  return bodyOf(response?.data)?.errorKey === PAUSED_ERROR_KEY
}

/** The send was refused because the teacher deleted the attempt (the screen should end the guest exam). */
export const isAttemptRemovedOutcome = (response?: { data?: unknown } | null, error?: unknown): boolean => {
  if (error !== undefined && error !== null) {
    return bodyOf((error as { response?: { data?: unknown } }).response?.data)?.errorKey === ATTEMPT_REMOVED_ERROR_KEY
  }
  return bodyOf(response?.data)?.errorKey === ATTEMPT_REMOVED_ERROR_KEY
}

/** What to do with the stored backup after a send of the content stamped `sentLastAnswerTime`. */
export const backupAfterSend = (
  stored: StoredAnswerBackup | null,
  sentLastAnswerTime: number | undefined,
  outcome: AnswerOutcome
): 'remove' | 'mark-rejected' | 'keep' => {
  if (!stored || (outcome !== 'delivered' && outcome !== 'rejected') || stored.lastAnswerTime !== sentLastAnswerTime) return 'keep'
  return outcome === 'delivered' ? 'remove' : 'mark-rejected'
}

/** The ids answered by the student so far in the unsent backup, plus this tap's question (no duplicates). */
export const addActiveQuestion = (previous: number[] | undefined, questionId?: number): number[] | undefined => {
  if (questionId === undefined) return previous
  return previous?.includes(questionId) ? previous : [...(previous ?? []), questionId]
}

const keyLocks = new Map<string, Promise<unknown>>()

/** Runs `fn` after every earlier call for the same key finished: read-modify-write of one backup never interleaves. Never rejects the queue. */
export const withBackupKeyLock = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
  const run = (keyLocks.get(key) ?? Promise.resolve()).then(fn, fn)
  const tail = run.catch(() => undefined)
  keyLocks.set(key, tail)
  tail.then(() => {
    if (keyLocks.get(key) === tail) keyLocks.delete(key)
  })
  return run
}

/**
 * After a confirmed send of the content stamped `sentLastAnswerTime`: a NEWER backup (written while the send was in
 * flight) must not keep the ids that send delivered, or a later restore would mark them active again. `keep`: ids
 * tapped again after the send began. The sent backup itself is removed by settleBackup. Never throws.
 */
export const dropDeliveredActiveQuestions = async (
  key: string,
  sentLastAnswerTime: number | undefined,
  delivered: number[],
  keep: number[] = []
): Promise<void> => {
  if (!delivered.length) return
  try {
    // Under the key lock the screen's own write cannot land between this read and write; only activeQuestionIds changes.
    await withBackupKeyLock(key, async () => {
      const stored = parseBackup(await AsyncStorage.getItem(key))
      if (!stored?.activeQuestionIds || stored.lastAnswerTime === sentLastAnswerTime) return
      const remaining = stored.activeQuestionIds.filter(id => !delivered.includes(id) || keep.includes(id))
      if (remaining.length === stored.activeQuestionIds.length) return
      await AsyncStorage.setItem(key, JSON.stringify({ ...stored, activeQuestionIds: remaining }))
    })
  } catch {
    // Worst case a delivered id is marked active once more by a later restore.
  }
}

export const parseBackup = (raw: string | null | undefined): StoredAnswerBackup | null => {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as StoredAnswerBackup | null
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/**
 * The server refuses a running time below the sum of the durations. Each answered question counts at least 1 s, so after
 * quick taps the sum is more than the time that ran.
 */
export const validRunningTime = (runningTime: number | undefined, questions: readonly { duration?: number }[] | undefined): number =>
  Math.max(
    runningTime || 0,
    (questions ?? []).reduce((sum, question) => sum + Math.max(0, Math.round(question.duration || 0)), 0)
  )

/** The last sheet made before the end. */
const inTimeSheet = (stored: StoredAnswerBackup, examEndTime: number): AnswerSheet | undefined => {
  const sheet = sheetBefore(stored as AnswerSheet, examEndTime)
  if (!sheet) return undefined
  return { ...sheet, runningTime: validRunningTime(sheet.runningTime, sheet.questions) }
}

/**
 * Applies backupAfterSend to the stored backup. `rollbackKey` goes with a removed backup. Never throws.
 * `examEndTime` (getExamEndTime of the refusal): the refused backup gives way to its last sheet made before the end;
 * resolves true then, and the caller sends again. `earlier`: the refused backup's history when it did not fit in storage.
 * `onLateAnswers`: the answers that sheet does not have.
 * Takes the key lock, so a newer sheet written meanwhile is never removed: do not call it inside withBackupKeyLock.
 */
export const settleBackup = async (
  key: string,
  sentLastAnswerTime: number | undefined,
  outcome: AnswerOutcome,
  rollbackKey?: string,
  examEndTime?: number,
  earlier?: EarlierSheet[],
  onLateAnswers?: (late: ReturnType<typeof pickLateAnswers>) => void
): Promise<boolean> => {
  try {
    return await withBackupKeyLock(key, async () => {
      const stored = parseBackup(await AsyncStorage.getItem(key))
      const action = backupAfterSend(stored, sentLastAnswerTime, outcome)
      if (action === 'remove') {
        await AsyncStorage.multiRemove(rollbackKey ? [key, rollbackKey] : [key])
      } else if (action === 'mark-rejected' && stored) {
        const inTime = examEndTime === undefined ? undefined : inTimeSheet({ ...stored, earlier: stored.earlier ?? earlier }, examEndTime)
        if (inTime) {
          await AsyncStorage.setItem(key, JSON.stringify(inTime))
          onLateAnswers?.(pickLateAnswers((stored as AnswerSheet).questions ?? [], inTime.questions ?? []))
          return true
        }
        await AsyncStorage.setItem(key, JSON.stringify({ ...stored, earlier: undefined, rejected: true }))
      }
      return false
    })
  } catch {
    // Kept: the next trigger tries again.
  }
  return false
}

const hasAnswers = (backup: StoredAnswerBackup | null): backup is StoredAnswerBackup =>
  !!backup && Array.isArray(backup.questions) && backup.questions.length > 0

/** Aged by the local write time; backups from before writtenAt existed fall back to lastAnswerTime. */
const isExpired = (backup: StoredAnswerBackup, now: number) => {
  const written = typeof backup.writtenAt === 'number' ? backup.writtenAt : backup.lastAnswerTime
  return typeof written !== 'number' || now - written > BACKUP_MAX_AGE_MS
}

/** Still to be delivered: has answers, not refused, not older than 30 days. */
export const isPendingBackup = (backup: StoredAnswerBackup | null, now: number): boolean =>
  hasAnswers(backup) && !backup.rejected && !isExpired(backup, now)

/** May be dropped: unreadable, empty, or older than 30 days after its last write (rejected ones included). */
export const shouldSweepBackup = (backup: StoredAnswerBackup | null, now: number): boolean =>
  !hasAnswers(backup) || isExpired(backup, now)

const inFlight = new Map<string, Promise<AnswerOutcome>>()

/** One send per backup at a time (app flusher, guest result screen, Not me): a second caller shares the first one. */
export const runBackupFlight = (key: string, send: () => Promise<AnswerOutcome>): Promise<AnswerOutcome> => {
  const existing = inFlight.get(key)
  if (existing) return existing
  const flight = send().finally(() => {
    inFlight.delete(key)
  })
  inFlight.set(key, flight)
  return flight
}

/**
 * Loads the exam, and once more when the app delivered its backup while the load was out: the server may have read the
 * answers before that delivery, and with the backup gone they would look blank. Same rule as the web.
 */
export const loadPastDelivery = async <T>(load: () => Promise<T>, hasBackup: () => Promise<boolean>): Promise<T> => {
  const hadBackup = await hasBackup()
  const loaded = await load()
  return hadBackup && !(await hasBackup()) ? load().catch(() => loaded) : loaded
}

/** Lets the exam screen wait for a background send of its own backup before it sends (no double send). */
export const waitForBackupFlight = async (key: string): Promise<void> => {
  const existing = inFlight.get(key)
  if (!existing) return
  try {
    await existing
  } catch {
    // Only the wait matters.
  }
}

const heldFlights = new WeakSet<Promise<AnswerOutcome>>()

/**
 * The exam screen's own send of a key counts as its flight: the app flusher shares it instead of sending the same backup
 * beside it. Waits for a running background send first. Returns the end of the flight: call it when the send is settled.
 */
export const holdBackupFlight = async (key: string): Promise<(outcome: AnswerOutcome) => Promise<void>> => {
  for (let running = inFlight.get(key); running && !heldFlights.has(running); running = inFlight.get(key)) await waitForBackupFlight(key)
  let end: (outcome: AnswerOutcome) => void = () => {}
  const flight: Promise<AnswerOutcome> = new Promise<AnswerOutcome>(resolve => { end = resolve }).finally(() => {
    if (inFlight.get(key) === flight) inFlight.delete(key)
  })
  heldFlights.add(flight)
  inFlight.set(key, flight)
  return async outcome => {
    end(outcome)
    await flight
  }
}

const activeKeys = new Map<string, number>()

/** The exam screen owns its backup while it is open: the app flusher leaves it alone. Returns the release. */
export const markBackupKeyActive = (key: string): (() => void) => {
  activeKeys.set(key, (activeKeys.get(key) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    const count = (activeKeys.get(key) ?? 1) - 1
    if (count > 0) activeKeys.set(key, count)
    else activeKeys.delete(key)
  }
}

export const isBackupKeyActive = (key: string): boolean => (activeKeys.get(key) ?? 0) > 0
