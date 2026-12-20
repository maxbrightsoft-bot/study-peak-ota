import { useCallback, useEffect, useRef, useState } from 'react'
import { BackHandler } from 'react-native'
import { useTranslation } from 'react-i18next'
import { useNavigation } from '@react-navigation/native'
import { Routes } from '@/navigators/RouteName'
import { useScreenReader } from '@/hooks/useScreenReader'
import { toast } from '@/utils/helpers'
import { endGuestExamApi, getGuestResultApi, retakeGuestExamApi, selectGuestAttemptApi } from '../apiClients'
import {
  GUEST_CHOOSER_IDLE_MS,
  GUEST_NEXT_STUDENT_SECONDS,
  GUEST_RESULT_MAX_RETRIES,
  GUEST_RESULT_RETRY_MS,
  GUEST_RETAKE_ERROR_SECONDS
} from '../configs/constants'
import { getGuestErrorMessage, getGuestErrorStatus, isRetakeLost, retryWhileRetakePending } from '../configs/helpers'
import { GuestResultResponse } from '../configs/types'
import { getHttpStatus } from '@/utils/helpers/answerBackup'
import { isLateAnswerMessageShown, onLateAnswer, takeLateAnswers } from '@/utils/helpers/lateAnswers'
import { flushGuestBackup } from '../utils/guestBackup'
import { queueGuestEnd } from '../utils/guestPendingEnd'
import { dropGuestState, endUnusedRetake, forgetGuestAttempt, resetToGuestStart } from '../utils/guestNavigation'
import { saveGuestResumePointer } from '../utils/guestDevice'
import { getGuestSession, guestAttemptScope, guestBackupKeys, GuestSession, rememberGuestAttempt, setGuestSession } from '../utils/guestSession'

const useGuestResult = () => {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const sessionRef = useRef(getGuestSession())
  const leftRef = useRef<boolean>(false)
  // Read by the navigation listeners and by double taps, before a re-render.
  const retakingRef = useRef<boolean>(false)
  const selectingRef = useRef<boolean>(false)
  const chooserOpenRef = useRef<boolean>(false)
  const confirmOpenRef = useRef<boolean>(false)
  // The last retake got no response or a gateway error: the server may have started an attempt, which only the resume pointer can reach.
  const retakeLostRef = useRef<boolean>(false)
  // Set only right before our own replace by the exam.
  const allowRemovalRef = useRef<boolean>(false)
  const mountedRef = useRef<boolean>(true)
  const loadingRef = useRef<boolean>(false)
  const generationRef = useRef<number>(0)
  const refreshRef = useRef<number>(0)
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const wakeRef = useRef<(() => void) | undefined>(undefined)
  const [result, setResult] = useState<GuestResultResponse>()
  const [error, setError] = useState<string>()
  // 404 ResultNotFound: the only attempt was deleted, so there is nothing to show or retry (leaving still works).
  const [isResultUnavailable, setResultUnavailable] = useState<boolean>(false)
  const [isLeaving, setIsLeaving] = useState<boolean>(false)
  const [isRetaking, setRetaking] = useState<boolean>(false)
  const [retakeError, setRetakeError] = useState<string>()
  const [isRetakeConfirmOpen, setRetakeConfirmOpen] = useState<boolean>(false)
  const [isChooserOpen, setChooserOpen] = useState<boolean>(false)
  // Picked in the chooser, not saved yet.
  const [pickedId, setPickedId] = useState<number>()
  const [isSelecting, setSelecting] = useState<boolean>(false)
  const [selectError, setSelectError] = useState<string>()
  const [secondsLeft, setSecondsLeft] = useState<number>(GUEST_NEXT_STUDENT_SECONDS)
  const isScreenReaderOn = useScreenReader()

  /** Restarts the countdown: longer while a retake error shows. */
  const restartCountdown = useCallback(
    () => setSecondsLeft(retakeError ? GUEST_RETAKE_ERROR_SECONDS : GUEST_NEXT_STUDENT_SECONDS),
    [retakeError]
  )

  /** Ends the guest session for good (revoke the token, drop it) and resets to the code screen. */
  const handleLeave = useCallback(async () => {
    if (leftRef.current || selectingRef.current || confirmOpenRef.current) return
    leftRef.current = true
    setIsLeaving(true)
    const session = sessionRef.current
    const showStart = () => {
      // Not for the next guest.
      if (session && isLateAnswerMessageShown(guestBackupKeys(session).recoverKey)) toast.dismiss()
      resetToGuestStart()
    }
    if (session) {
      // Send any answers still in the local backup while the token is valid; undelivered ones stay for the app flusher.
      await flushGuestBackup(session).catch(() => false)
      // No response (offline): the app flusher retries the revoke.
      endGuestExamApi(session).catch(error => {
        if (getHttpStatus(error) === undefined) queueGuestEnd(session).catch(() => {})
      })
    }
    if (retakeLostRef.current) {
      // The code screen resumes the attempt, or forgets the pointer when there is none.
      dropGuestState({ keepScope: session?.backupScope }).finally(showStart)
      return
    }
    // The pointer must be gone before the code screen takes focus, or it would resume this child.
    forgetGuestAttempt().finally(showStart)
  }, [])

  /** Re-sends the leftover answers, then loads the result (409 = the attempt is still closing: retry shortly). */
  const load = useCallback(async () => {
    const session = sessionRef.current
    if (!session || loadingRef.current) return
    loadingRef.current = true
    const generation = generationRef.current
    const isStale = () => generation !== generationRef.current
    setError(undefined)
    setResultUnavailable(false)
    await flushGuestBackup(session)
    for (let attempt = 0; !isStale(); attempt++) {
      try {
        const res = await getGuestResultApi()
        if (isStale()) break
        setSecondsLeft(GUEST_NEXT_STUDENT_SECONDS)
        setResult(res.data)
        const shown = res.data.attempts?.find(i => i.attemptNumber === res.data.attemptNumber)
        if (shown) {
          rememberGuestAttempt(session.token, shown.studentExamSessionId)
          sessionRef.current = { ...session, studentExamSessionId: shown.studentExamSessionId }
        }
        break
      } catch (err) {
        if (isStale()) break
        if (getGuestErrorStatus(err) === 409 && attempt < GUEST_RESULT_MAX_RETRIES) {
          await new Promise<void>(resolve => {
            wakeRef.current = resolve
            retryTimerRef.current = setTimeout(resolve, GUEST_RESULT_RETRY_MS)
          })
          continue
        }
        // Only the API's own 404 (body `{ message: 'ResultNotFound' }`): a proxy 404 is temporary and keeps Retry.
        if (getGuestErrorStatus(err) === 404 && (err as { response?: { data?: { message?: unknown } } })?.response?.data?.message === 'ResultNotFound') {
          setResultUnavailable(true)
          setError(t('guest_result_unavailable'))
        } else {
          setError(getGuestErrorMessage(t, err))
        }
        break
      }
    }
    if (!isStale()) loadingRef.current = false
  }, [t])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  /** An answer made after the end was not saved: told once, and not on the way out. */
  const tellLateAnswers = useCallback(() => {
    const session = sessionRef.current
    if (session && !leftRef.current && takeLateAnswers(guestBackupKeys(session).recoverKey)) toast.error(t('answer_after_exam_end'))
  }, [t])

  /** Starts the next attempt on its own token and backup scope, and opens the exam in place of this screen. */
  const handleRetake = useCallback(async () => {
    const session = sessionRef.current
    if (!session || leftRef.current || selectingRef.current) return
    leftRef.current = true
    retakingRef.current = true
    setRetakeError(undefined)
    setRetaking(true)
    try {
      // Before the request: if its response is lost, the code screen can still resume the new attempt.
      await saveGuestResumePointer(session)
      // The call revokes this attempt's token: send its leftover answers first. Undelivered ones stay under this
      // attempt's scope and reach it through late-answers.
      await flushGuestBackup(session)
      const res = await retryWhileRetakePending(retakeGuestExamApi, () => !mountedRef.current)
      const retake: GuestSession = {
        token: res.data.accessToken,
        code: session.code,
        domain: session.domain,
        isLearningSpace: session.isLearningSpace,
        backupScope: guestAttemptScope(session.backupScope ?? session.code, res.data.attemptNumber)
      }
      if (mountedRef.current) await saveGuestResumePointer(retake)
      if (!mountedRef.current) {
        await endUnusedRetake(retake, session.token)
        return
      }
      setGuestSession(retake)
      allowRemovalRef.current = true
      navigation.replace(Routes.UnAuth.GuestExam, { examCode: retake.code })
    } catch (err) {
      // 401: the interceptor resets to the code screen and keeps the pointer.
      if (!mountedRef.current || getGuestErrorStatus(err) === 401) return
      leftRef.current = false
      retakingRef.current = false
      setRetaking(false)
      const status = getGuestErrorStatus(err)
      retakeLostRef.current = isRetakeLost(err, retakeLostRef.current)
      // 404 InvalidExamCode: the exam can't be joined any more; "invalid code" makes no sense on this screen.
      setRetakeError(status === 404 ? t('guest_retake_not_allowed') : getGuestErrorMessage(t, err))
      setSecondsLeft(GUEST_RETAKE_ERROR_SECONDS)
      // The flush above may have left out an answer, and this result stays.
      tellLateAnswers()
    }
  }, [navigation, t, tellLateAnswers])

  /** "Take again" asks first: on a shared tablet the next child must not retake under this child's name. */
  const openRetakeConfirm = useCallback(() => {
    if (leftRef.current || chooserOpenRef.current) return
    confirmOpenRef.current = true
    setRetakeConfirmOpen(true)
  }, [])

  const cancelRetakeConfirm = useCallback(() => {
    confirmOpenRef.current = false
    setRetakeConfirmOpen(false)
    restartCountdown()
  }, [restartCountdown])

  const confirmRetake = useCallback(async () => {
    // A second tap, or one that comes after the dialog closed by itself.
    if (!confirmOpenRef.current) return
    confirmOpenRef.current = false
    setRetakeConfirmOpen(false)
    await handleRetake()
  }, [handleRetake])

  const openChooser = useCallback(() => {
    if (leftRef.current || confirmOpenRef.current) return
    chooserOpenRef.current = true
    setSelectError(undefined)
    setPickedId(result?.attempts?.find(i => i.isSelected)?.studentExamSessionId)
    setChooserOpen(true)
  }, [result])

  const closeChooser = useCallback(() => {
    if (selectingRef.current) return
    chooserOpenRef.current = false
    setChooserOpen(false)
    restartCountdown()
  }, [restartCountdown])

  /** Reads the result again behind the one on screen, which stays when this fails. */
  const refreshResult = useCallback(async () => {
    const generation = generationRef.current
    const refresh = ++refreshRef.current
    try {
      // A retake may revoke the token meanwhile: that 401 must not end the session.
      const res = await getGuestResultApi({ guestIgnoreUnauthorized: true })
      if (generation === generationRef.current && refresh === refreshRef.current) setResult(res.data)
    } catch {}
  }, [])

  /** Saves the attempt that counts for the score. */
  const handleSelectAttempt = useCallback(
    async (studentExamSessionId: number) => {
      if (!chooserOpenRef.current || selectingRef.current || leftRef.current) return
      selectingRef.current = true
      // A refresh still running must not overwrite this choice.
      refreshRef.current += 1
      setSelectError(undefined)
      setSelecting(true)
      try {
        await retryWhileRetakePending(() => selectGuestAttemptApi(studentExamSessionId), () => !mountedRef.current)
        if (!mountedRef.current) return
        setResult(
          prev =>
            prev && {
              ...prev,
              attempts: prev.attempts?.map(i => ({ ...i, isSelected: i.studentExamSessionId === studentExamSessionId }))
            }
        )
        selectingRef.current = false
        closeChooser()
        const number = result?.attempts?.find(i => i.studentExamSessionId === studentExamSessionId)?.attemptNumber
        toast.success(t('guest_attempt_saved', { number }))
      } catch (err) {
        // 401: see handleRetake.
        if (!mountedRef.current || getGuestErrorStatus(err) === 401) return
        setSelectError(getGuestErrorMessage(t, err))
        // No answer or a server error: the choice may have been saved, so show what the server has.
        const status = getGuestErrorStatus(err)
        if (!status || status >= 500) refreshResult()
      } finally {
        selectingRef.current = false
        setSelecting(false)
      }
    },
    [closeChooser, refreshResult, result, t]
  )

  useEffect(() => {
    if (!isChooserOpen || isSelecting || isScreenReaderOn) return
    const timer = setTimeout(closeChooser, GUEST_CHOOSER_IDLE_MS)
    return () => clearTimeout(timer)
  }, [isChooserOpen, isSelecting, pickedId, isScreenReaderOn, closeChooser])

  useEffect(() => {
    if (!isRetakeConfirmOpen || isScreenReaderOn) return
    const timer = setTimeout(cancelRetakeConfirm, GUEST_CHOOSER_IDLE_MS)
    return () => clearTimeout(timer)
  }, [isRetakeConfirmOpen, isScreenReaderOn, cancelRetakeConfirm])

  const handleRetry = useCallback(() => {
    if (leftRef.current) return
    load()
  }, [load])

  useEffect(() => {
    if (!sessionRef.current) {
      leftRef.current = true
      resetToGuestStart()
      return
    }
    loadingRef.current = false
    load()
    return () => {
      generationRef.current += 1
      retryTimerRef.current && clearTimeout(retryTimerRef.current)
      wakeRef.current?.()
      loadingRef.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Back (header gesture or Android hardware back) closes the open dialog first; otherwise it also means "next student".
  useEffect(() => {
    const handleBack = () => {
      if (confirmOpenRef.current) cancelRetakeConfirm()
      else if (chooserOpenRef.current) closeChooser()
      else handleLeave()
    }
    const unsubscribe = navigation.addListener('beforeRemove', (e: { preventDefault: () => void }) => {
      // The session already ended elsewhere (401 reset), or our own replace by the exam: let it go.
      if (!getGuestSession() || allowRemovalRef.current) return
      // Already leaving: let it go. Retaking also sets leftRef, but must keep the screen until it settles.
      if (leftRef.current && !retakingRef.current) return
      e.preventDefault()
      handleBack()
    })
    const backSub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleBack()
      return true
    })
    return () => {
      unsubscribe()
      backSub.remove()
    }
  }, [navigation, handleLeave, cancelRetakeConfirm, closeChooser])

  const isReady = !!result || !!error

  // When the result is there to see the message on, also when the send of the answer ends later.
  useEffect(() => {
    if (!isReady) return
    tellLateAnswers()
    return onLateAnswer(tellLateAnswers)
  }, [isReady, tellLateAnswers])

  // Visible countdown (10 s, or 60 s after a failed retake) once a result is shown, then "next student". Never on an error, while the next
  // attempt is being started, while a dialog (retake confirm, attempt chooser) is open, or with a screen reader on: hearing the result takes longer.
  useEffect(() => {
    if (!result || isRetaking || isRetakeConfirmOpen || isChooserOpen || isScreenReaderOn) return
    if (secondsLeft <= 0) {
      handleLeave()
      return
    }
    const timer = setTimeout(() => setSecondsLeft(s => s - 1), 1000)
    return () => clearTimeout(timer)
  }, [result, secondsLeft, isRetaking, isRetakeConfirmOpen, isChooserOpen, isScreenReaderOn, handleLeave])

  return {
    t,
    result,
    error,
    isResultUnavailable,
    isReady,
    secondsLeft,
    isLeaving,
    isRetaking,
    retakeError,
    isRetakeConfirmOpen,
    isChooserOpen,
    pickedId,
    setPickedId,
    isSelecting,
    selectError,
    isScreenReaderOn,
    handleLeave,
    handleRetry,
    openRetakeConfirm,
    cancelRetakeConfirm,
    confirmRetake,
    openChooser,
    closeChooser,
    handleSelectAttempt
  }
}

export default useGuestResult
