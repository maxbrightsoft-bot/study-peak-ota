import AsyncStorage from '@react-native-async-storage/async-storage'
import { ConfidenceLevel } from '@/utils/enums'
import {
  AnswerOutcome,
  classifyAnswerOutcome,
  getHttpStatus,
  parseBackup,
  runBackupFlight,
  settleBackup,
  StoredAnswerBackup,
  validRunningTime
} from '@/utils/helpers/answerBackup'
import { getExamEndTime } from '@/utils/helpers/answerBackupHistory'
import { pickRefused, sendBackupSheet, sentTimesKey } from '@/utils/helpers/answerSendPolicy'
import { noteLateAnswers, noteSavedAnswers } from '@/utils/helpers/lateAnswers'
import { getServerNow, resyncServerTime } from '@/hooks/useServerTime'
import { flushGuestAnswersApi, lateGuestAnswersApi } from '../apiClients'
import { GUEST_RECOVER_PREFIX, GUEST_ROLLBACK_PREFIX } from '../configs/constants'
import { getGuestDeviceKey } from './guestDevice'
import { getGuestSession, guestBackupKeys, GuestSession } from './guestSession'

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
  lastAnswerTime: data.lastAnswerTime ?? 0,
  runningTime: validRunningTime(data.runningTime, data.questions),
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

type SendResult = { outcome: AnswerOutcome; examEndTime?: number; response?: { data?: any } }

const refusal = (error: unknown): SendResult => ({ outcome: classifyAnswerOutcome(undefined, error), examEndTime: getExamEndTime(error) })

/** Late delivery: anonymous, with the device key and the attempt id stored in the backup. Older backups lack them: kept. */
const sendLate = async (key: string, data: GuestBackup): Promise<SendResult> => {
  if (!data.code || !data.studentExamSessionId) return { outcome: 'retry' }
  try {
    const target = { code: data.code, domain: data.domain ?? '', isLearningSpace: !!data.isLearningSpace }
    const body = { ...toAnswerBody(data), deviceKey: await getGuestDeviceKey(), studentExamSessionId: data.studentExamSessionId }
    const response = await sendBackupSheet(body, sheet => lateGuestAnswersApi(target, sheet), resyncServerTime, getServerNow, sentTimesKey(key, data.studentExamSessionId))
    return { outcome: classifyAnswerOutcome(response), response }
  } catch (error) {
    return refusal(error)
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
    let result: SendResult | undefined
    if (liveSession && isLiveAttempt(key, data, liveSession)) {
      try {
        const response = await sendBackupSheet(toAnswerBody(data), sheet => flushGuestAnswersApi(liveSession, sheet), resyncServerTime, getServerNow, sentTimesKey(key, data.studentExamSessionId))
        result = { outcome: classifyAnswerOutcome(response), response }
      } catch (error) {
        // 401: the token is gone (expired, revoked, ended); the device key still proves the attempt.
        if (getHttpStatus(error) !== 401) result = refusal(error)
      }
    }
    if (!result) result = await sendLate(key, data)
    const { outcome, examEndTime, response } = result
    // Only for the guest who is still here: never for the next one, or a student who signs in.
    const isCurrentGuest = () => {
      const current = getGuestSession()
      return !!current && guestBackupKeys(current).recoverKey === key
    }
    if (outcome === 'delivered' && isCurrentGuest()) {
      const { questions } = toAnswerBody(data)
      const late = pickRefused(questions, response?.data)
      noteSavedAnswers(key, questions.filter(question => !late.includes(question)))
      noteLateAnswers(key, late)
    }
    const hasInTimeSheet = await settleBackup(key, data.lastAnswerTime, outcome, rollbackKeyOf(key), examEndTime, undefined, late => {
      if (isCurrentGuest()) noteLateAnswers(key, late)
    })
    // Ends: each in-time sheet has fewer earlier ones.
    return hasInTimeSheet ? doDeliver(key, liveSession) : outcome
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
