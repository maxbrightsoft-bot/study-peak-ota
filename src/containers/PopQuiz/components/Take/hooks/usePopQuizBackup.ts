import { useCallback, useEffect, useRef } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { answerQuestionExam } from '@/containers/DoExam/apiClients'
import { examBackupKeys } from '@/containers/DoExam/config/backupKeys'
import { deliverBackup } from '@/services/offlineSync'
import useAuthStore from '@/store/useAuthStore'
import {
  AnswerOutcome,
  StoredAnswerBackup,
  classifyAnswerOutcome,
  isPendingBackup,
  markBackupKeyActive,
  parseBackup,
  settleBackup,
  waitForBackupFlight
} from '@/utils/helpers/answerBackup'
import { getExamEndTime, keepEarlierSheets } from '@/utils/helpers/answerBackupHistory'
import { removeDataStorage, setDataStorage } from '@/utils/storage'
import { PopQuizSheet, toAnswerRequest } from '../popQuizSheet'

/** How long a screen waits for the unsent answers to be sent: offline, a request may take much longer. */
export const POP_QUIZ_FLUSH_WAIT_MS = 3000
/** Opening the quiz waits longer: the server's times should not change after they are loaded. */
export const POP_QUIZ_LOAD_WAIT_MS = 15000

/** The signed-in student's backup of this pop quiz (the normal exam's `rc.` key, so the app sync sends it too). */
export const popQuizBackupKey = (code?: string): string | undefined => {
  const { user, selectedAcademy } = useAuthStore.getState()
  return examBackupKeys({
    examCode: code,
    academyDomain: user?.academyDomain,
    academyId: selectedAcademy?.id,
    userId: user?.id
  }).recoverKey
}
/** The API client has no time limit: without one, Next could load forever. */
export const POP_QUIZ_REQUEST_TIMEOUT_MS = 20000

const waitAtMost = async (work: Promise<unknown>, ms: number) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>(resolve => {
    timer = setTimeout(resolve, ms)
  })
  try {
    await Promise.race([work, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/** After a background send of older answers, so that newer ones go too. */
const deliverLatest = async (key: string) => {
  await waitForBackupFlight(key)
  await deliverBackup(key)
}

const readBackup = async (key: string) => parseBackup(await AsyncStorage.getItem(key).catch(() => null))

type Input = { code?: string; isFocused: boolean }

/** Keeps the answers the server has not confirmed on the phone, with the time of each tap. */
const usePopQuizBackup = ({ code, isFocused }: Input) => {
  const key = popQuizBackupKey(code)
  // Storage is async: reading it back could miss a tap made just before.
  const unsent = useRef<PopQuizSheet | null>(null)
  // Refused with status 0: its answers are still on screen, and the next sheet includes them.
  const refused = useRef<PopQuizSheet | null>(null)
  // Changes when the quiz is left or loaded again: a refusal from before that no longer counts.
  const visit = useRef(0)
  const forgetRefused = useCallback(() => {
    visit.current += 1
    refused.current = null
  }, [])
  // What was still unsent just before the quiz was loaded: a slow send may deliver it only after that.
  const unsentAtLoad = useRef<StoredAnswerBackup | null>(null)
  const lastWrite = useRef<Promise<unknown>>(Promise.resolve())

  // While this screen is in front it sends its own backup. It is a tab screen: leaving it doesn't unmount it.
  useEffect(() => {
    if (!key || !isFocused) return
    const release = markBackupKeyActive(key)
    return () => {
      release()
      unsent.current = null
      forgetRefused()
      lastWrite.current.then(() => deliverLatest(key)).catch(() => {})
    }
  }, [key, isFocused, forgetRefused])

  const getUnsent = useCallback(() => unsent.current, [])
  const getRefused = useCallback(() => refused.current, [])

  const saveTap = useCallback(
    async (sheet: PopQuizSheet) => {
      if (!key) return
      const backup = keepEarlierSheets(unsent.current, { ...sheet, writtenAt: Date.now() }) as PopQuizSheet
      unsent.current = backup
      const write = lastWrite.current.then(async () => {
        // A full storage: the answers matter more than their history.
        if (!(await setDataStorage(key, JSON.stringify(backup))))
          await setDataStorage(key, JSON.stringify({ ...backup, earlier: undefined }))
      })
      lastWrite.current = write
      await write
    },
    [key]
  )

  const deliverWithin = useCallback(
    async (ms: number) => {
      if (!key) return
      await waitAtMost(lastWrite.current.then(() => deliverLatest(key)).catch(() => {}), ms)
    },
    [key]
  )

  /** Sends the stored answers before the quiz is loaded. Never throws. */
  const deliver = useCallback(async () => {
    await deliverWithin(POP_QUIZ_LOAD_WAIT_MS)
    unsentAtLoad.current = key ? await readBackup(key) : null
  }, [key, deliverWithin])

  /** The same, but waits only POP_QUIZ_FLUSH_WAIT_MS. */
  const flush = useCallback(() => deliverWithin(POP_QUIZ_FLUSH_WAIT_MS), [deliverWithin])

  const settle = useCallback(
    async (sheet: PopQuizSheet, outcome: AnswerOutcome, error?: unknown) => {
      if (!key) return
      const isLatest = () => unsent.current?.lastAnswerTime === sheet.lastAnswerTime
      // In line with the writes: a tap saved between reading and removing the backup would go with it.
      const settling = lastWrite.current.then(() => {
        const earlier = isLatest() ? unsent.current?.earlier : undefined
        return settleBackup(key, sheet.lastAnswerTime, outcome, undefined, getExamEndTime(error), earlier)
      })
      lastWrite.current = settling
      const hasInTimeSheet = await settling
      if ((outcome === 'delivered' || outcome === 'rejected') && isLatest()) unsent.current = null
      // The quiz is over: the answers made before its end are sent instead.
      if (hasInTimeSheet) await flush()
    },
    [key, flush]
  )

  const send = useCallback(
    async (sheet: PopQuizSheet) => {
      const startedIn = visit.current
      // A hung background send must not block this one: the server takes the same answers twice.
      if (key) await waitAtMost(waitForBackupFlight(key), POP_QUIZ_FLUSH_WAIT_MS)
      try {
        const res = await answerQuestionExam(code as string, toAnswerRequest(sheet), undefined, undefined, {
          timeout: POP_QUIZ_REQUEST_TIMEOUT_MS
        })
        const outcome = classifyAnswerOutcome(res)
        if (outcome === 'delivered') refused.current = null
        else if (outcome === 'rejected' && visit.current === startedIn) refused.current = sheet
        await settle(sheet, outcome)
        return res
      } catch (error) {
        await settle(sheet, classifyAnswerOutcome(undefined, error), error)
        throw error
      }
    },
    [key, code, settle]
  )

  const recover = useCallback(
    async (studentExamSessionId?: number): Promise<PopQuizSheet | null> => {
      forgetRefused()
      if (!key || studentExamSessionId === undefined) return null
      const startedIn = visit.current
      const backup = (await readBackup(key)) ?? unsentAtLoad.current
      if (visit.current !== startedIn) return null
      if (!isPendingBackup(backup, Date.now()) || backup?.studentExamSessionId !== studentExamSessionId) return null
      unsent.current = backup as PopQuizSheet
      return unsent.current
    },
    [key, forgetRefused]
  )

  const discard = useCallback(async () => {
    unsent.current = null
    unsentAtLoad.current = null
    forgetRefused()
    if (!key) return
    // In line with the writes: a tap made right after this stays.
    const removal = lastWrite.current.then(() => removeDataStorage(key))
    lastWrite.current = removal
    await removal
  }, [key, forgetRefused])

  return { getUnsent, getRefused, saveTap, send, deliver, flush, recover, discard }
}

export default usePopQuizBackup
