import { useCallback, useEffect, useRef, useState } from 'react'
import { BackHandler } from 'react-native'
import { useTranslation } from 'react-i18next'
import { useNavigation } from '@react-navigation/native'
import { endGuestExamApi, getGuestResultApi } from '../apiClients'
import { GUEST_NEXT_STUDENT_SECONDS, GUEST_RESULT_MAX_RETRIES, GUEST_RESULT_RETRY_MS } from '../configs/constants'
import { getGuestErrorMessage, getGuestErrorStatus } from '../configs/helpers'
import { GuestResultResponse } from '../configs/types'
import { getHttpStatus } from '@/utils/helpers/answerBackup'
import { flushGuestBackup } from '../utils/guestBackup'
import { queueGuestEnd } from '../utils/guestPendingEnd'
import { forgetGuestAttempt, resetToGuestStart } from '../utils/guestNavigation'
import { getGuestSession } from '../utils/guestSession'

const useGuestResult = () => {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const sessionRef = useRef(getGuestSession())
  const leftRef = useRef<boolean>(false)
  const loadingRef = useRef<boolean>(false)
  const generationRef = useRef<number>(0)
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const wakeRef = useRef<(() => void) | undefined>(undefined)
  const [result, setResult] = useState<GuestResultResponse>()
  const [error, setError] = useState<string>()
  const [isLeaving, setIsLeaving] = useState<boolean>(false)
  const [secondsLeft, setSecondsLeft] = useState<number>(GUEST_NEXT_STUDENT_SECONDS)

  /** Ends the guest session for good (revoke the token, drop it) and resets to the code screen. */
  const handleLeave = useCallback(async () => {
    if (leftRef.current) return
    leftRef.current = true
    setIsLeaving(true)
    const session = sessionRef.current
    if (session) {
      // Send any answers still in the local backup while the token is valid; undelivered ones stay for the app flusher.
      await flushGuestBackup(session).catch(() => false)
      // No response (offline): the app flusher retries the revoke.
      endGuestExamApi(session).catch(error => {
        if (getHttpStatus(error) === undefined) queueGuestEnd(session).catch(() => {})
      })
    }
    // The pointer must be gone before the code screen takes focus, or it would resume this child.
    forgetGuestAttempt().finally(resetToGuestStart)
  }, [])

  /** Re-sends the leftover answers, then loads the result (409 = the attempt is still closing: retry shortly). */
  const load = useCallback(async () => {
    const session = sessionRef.current
    if (!session || loadingRef.current) return
    loadingRef.current = true
    const generation = generationRef.current
    const isStale = () => generation !== generationRef.current
    setError(undefined)
    await flushGuestBackup(session)
    for (let attempt = 0; !isStale(); attempt++) {
      try {
        const res = await getGuestResultApi()
        if (isStale()) break
        setSecondsLeft(GUEST_NEXT_STUDENT_SECONDS)
        setResult(res.data)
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
        setError(getGuestErrorMessage(t, err))
        break
      }
    }
    if (!isStale()) loadingRef.current = false
  }, [t])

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

  // Back (header gesture or Android hardware back) also means "next student".
  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', (e: { preventDefault: () => void }) => {
      // Already leaving, or the session already ended elsewhere (401 reset): let it go.
      if (leftRef.current || !getGuestSession()) return
      e.preventDefault()
      handleLeave()
    })
    const backSub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleLeave()
      return true
    })
    return () => {
      unsubscribe()
      backSub.remove()
    }
  }, [navigation, handleLeave])

  const isReady = !!result || !!error

  // Visible 10-second countdown once a result is shown, then "next student". Never on an error.
  useEffect(() => {
    if (!result) return
    if (secondsLeft <= 0) {
      handleLeave()
      return
    }
    const timer = setTimeout(() => setSecondsLeft(s => s - 1), 1000)
    return () => clearTimeout(timer)
  }, [result, secondsLeft, handleLeave])

  return {
    t,
    result,
    error,
    isReady,
    secondsLeft,
    isLeaving,
    handleLeave,
    handleRetry
  }
}

export default useGuestResult
