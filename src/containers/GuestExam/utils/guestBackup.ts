import AsyncStorage from '@react-native-async-storage/async-storage'
import { ConfidenceLevel } from '@/utils/enums'
import {
  AnswerOutcome,
  classifyAnswerOutcome,
  getHttpStatus,
  parseBackup,
  runBackupFlight,
  settleBackup,
  StoredAnswerBackup
} from '@/utils/helpers/answerBackup'
import { flushGuestAnswersApi, lateGuestAnswersApi } from '../apiClients'
import { GUEST_RECOVER_PREFIX, GUEST_ROLLBACK_PREFIX } from '../configs/constants'
import { getGuestDeviceKey } from './guestDevice'
import { guestBackupKeys, GuestSession } from './guestSession'

type BackupQuestion = {
  id: number
  selectedAnswers?: number[]
  duration: number
  isStar: boolean
  confidence?: ConfidenceLevel
  answerTime: number
  textualAnswers?: string[]
  unit?: string
}

// Field types mirror StudentAnswerRequest, which is what the exam screen stores and the API takes.
type GuestBackup = Omit<StoredAnswerBackup, 'questions'> & { questions?: BackupQuestion[] }

const toAnswerBody = (data: GuestBackup) => ({
  lastAnswerTime: data.lastAnswerTime,
  runningTime: data.runningTime || 0,
  questions: (data.questions ?? []).map(i => ({
    questionId: i.id,
    selectedAnswers: i.selectedAnswers,
    duration: i.duration,
    isStar: i.isStar,
    confidence: i.confidence,
    answerTime: i.answerTime,
    textualAnswers: i.textualAnswers,
    unit: i.unit
  })),
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
})

const rollbackKeyOf = (key: string) => key.replace(`${GUEST_RECOVER_PREFIX}.`, `${GUEST_ROLLBACK_PREFIX}.`)

/** Late delivery: anonymous, with the device key and the attempt id stored in the backup. Older backups lack them: kept. */
const sendLate = async (data: GuestBackup): Promise<AnswerOutcome> => {
  if (!data.code || !data.studentExamSessionId) return 'retry'
  try {
    const res = await lateGuestAnswersApi(
      { code: data.code, domain: data.domain ?? '', isLearningSpace: !!data.isLearningSpace },
      { ...toAnswerBody(data), deviceKey: await getGuestDeviceKey(), studentExamSessionId: data.studentExamSessionId }
    )
    return classifyAnswerOutcome(res)
  } catch (error) {
    return classifyAnswerOutcome(undefined, error)
  }
}

/**
 * Whether the backup may go out on the live token, which writes to whatever attempt is live: only for that same attempt.
 * A backup under the live key can be another attempt's (the teacher deleted one and its number was reused). Attempt not
 * known yet (resumed, exam not open): no, late-answers delivers it pinned to its own attempt. A backup without an id
 * (older app) can't go through late-answers: on a first attempt (no `#`) the token stays its only way out.
 */
const isLiveAttempt = (key: string, data: GuestBackup, session: GuestSession): boolean => {
  if (guestBackupKeys(session).recoverKey !== key) return false
  if (!data.studentExamSessionId) return !key.includes('#')
  return data.studentExamSessionId === session.studentExamSessionId
}

const doDeliver = async (key: string, liveSession?: GuestSession): Promise<AnswerOutcome> => {
  try {
    const data = parseBackup(await AsyncStorage.getItem(key)) as GuestBackup | null
    if (!data?.questions?.length) {
      await AsyncStorage.removeItem(key)
      return 'delivered'
    }
    if (data.rejected) return 'rejected'
    let outcome: AnswerOutcome | undefined
    if (liveSession && isLiveAttempt(key, data, liveSession)) {
      try {
        outcome = classifyAnswerOutcome(await flushGuestAnswersApi(liveSession, toAnswerBody(data)))
      } catch (error) {
        // 401: the token is gone (expired, revoked, ended); the device key still proves the attempt.
        if (getHttpStatus(error) !== 401) outcome = classifyAnswerOutcome(undefined, error)
      }
    }
    if (!outcome) outcome = await sendLate(data)
    await settleBackup(key, data.lastAnswerTime, outcome, rollbackKeyOf(key))
    return outcome
  } catch {
    return 'retry'
  }
}

/**
 * Delivers one guest backup (`grc.<backupScope>`): with the live token when it is `liveSession`'s own attempt, else (or on its
 * 401) through late-answers. Removed only after the server confirmed that same content; marked rejected on a final
 * refusal; kept on anything temporary. One send per backup at a time. Never throws.
 */
export const deliverGuestBackup = (key: string, liveSession?: GuestSession): Promise<AnswerOutcome> =>
  runBackupFlight(key, () => doDeliver(key, liveSession))

/**
 * Re-sends the answers left in the session's local backup, e.g. when the last save failed on a network drop.
 * Resolves true when there is nothing to send or it was delivered; false otherwise (the backup stays for the app
 * flusher). Never throws.
 */
export const flushGuestBackup = async (session: GuestSession): Promise<boolean> =>
  (await deliverGuestBackup(guestBackupKeys(session).recoverKey, session)) === 'delivered'
