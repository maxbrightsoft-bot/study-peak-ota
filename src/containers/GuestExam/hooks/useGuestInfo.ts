import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BackHandler } from 'react-native'
import { useNavigation, useRoute } from '@react-navigation/native'
import { useFormik } from 'formik'
import * as Yup from 'yup'
import { Routes } from '@/navigators/RouteName'
import { useScreenReader } from '@/hooks/useScreenReader'
import useAuthStore from '@/store/useAuthStore'
import { EXAM_CHANNEL } from '@/utils/constants'
import { ExamEvent, ExamStatus } from '@/utils/enums'
import { GRADE_OPTIONS } from '@/containers/StepLogin/configs/constants'
import { endGuestExamApi, joinGuestExamApi, startGuestExamApi } from '../apiClients'
import { GUEST_CHOOSER_IDLE_MS, GUEST_FULL_NAME_MAX, GUEST_SCHOOL_NAME_MAX, GUEST_WAIT_FAIL_AFTER_MS, GUEST_WAIT_MAX_FAILURES, GUEST_WAIT_POLL_MS } from '../configs/constants'
import { classifyGuestWaitError, getGuestErrorMessage, getGuestErrorStatus, getGuestRetakeOffer, isTeacherNotJoinedError, isValidGuestPhone, normalizeGuestName, retryWhileRetakePending } from '../configs/helpers'
import { GuestAcademy, GuestExamInfo, GuestInfoFormValues, GuestStartRequest } from '../configs/types'
import { getGuestDeviceKey, loadGuestResumePointer, saveGuestResumePointer } from '../utils/guestDevice'
import { declineResumedAttempt, handleGuestInfoBeforeRemove, leaveGuestAttempt, leaveGuestInfoScreen, runAfterStart } from '../utils/guestNavigation'
import { startGuestPusher } from '../utils/guestPusher'
import { clearGuestSession, getGuestSession, guestAttemptScope, guestBackupScope, GuestSession, setGuestSession } from '../utils/guestSession'

type JoinData = { status?: ExamStatus; lateStatus?: ExamStatus; isLate?: boolean }

const INITIAL_VALUES: GuestInfoFormValues = {
  fullName: '',
  grade: '',
  schoolName: '',
  parentPhone: '',
  studentPhone: '',
  consent: false
}

/** Pending session: the guest waits for the teacher, like a student. */
const isWaitingForTeacher = (data?: JoinData) => (data?.status || data?.lateStatus) === ExamStatus.Pending && !data?.isLate

const useGuestInfo = () => {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const route = useRoute<any>()
  const exam: GuestExamInfo | undefined = route.params?.exam
  const academy: GuestAcademy | undefined = route.params?.academy
  const maskedFullName: string | undefined = route.params?.maskedFullName
  // The resumed attempt is an unstarted retake behind a finished one: Continue opens the old result, not the exam.
  const resumeShowResult: boolean = !!route.params?.showResult
  // Reconnect from the code screen: the session is already set (never passed as a param); the guest
  // confirms it on a card. A missing or other-code session means there is nothing to resume.
  const [resumedSession] = useState<GuestSession | undefined>(() => {
    if (!route.params?.resumed) return undefined
    const session = getGuestSession()
    return session && exam && session.code === exam.code ? session : undefined
  })
  const subscribeChannel = useAuthStore(state => state.subscribeChannel)
  const unsubscribeChannelSafe = useAuthStore(state => state.unsubscribeChannelSafe)
  const isScreenReaderOn = useScreenReader()
  const [submitError, setSubmitError] = useState<string>()
  // The child already finished this exam and may take it again: asked first.
  const [retakeOffer, setRetakeOffer] = useState<{ values: GuestInfoFormValues; attemptNumber: number }>()
  const [waitingSession, setWaitingSession] = useState<GuestSession>()
  const [isConsentOpen, setConsentOpen] = useState<boolean>(false)
  const [isResumeCard, setResumeCard] = useState<boolean>(!!resumedSession)
  const [isContinuing, setContinuing] = useState<boolean>(false)
  const enteredRef = useRef<boolean>(false)
  // A start is running: a second one would revoke the token of the first.
  const startingRef = useRef<boolean>(false)
  // A departure (Not me / Back while waiting) is in progress: every further Back is blocked meanwhile.
  const leavingRef = useRef<boolean>(false)
  // Set only right before the self-dispatched removal, so it is the only one let through.
  const allowRemovalRef = useRef<boolean>(false)
  // The token of the session this screen started or resumed: the unmount fallback only cleans up its own.
  const ownedTokenRef = useRef<string | undefined>(resumedSession?.token)
  // False after unmount: a start response that arrives late must not store a token, open Pusher or join.
  const mountedRef = useRef<boolean>(true)
  // Consecutive transient join failures while waiting (reset by any answer from the server).
  const waitFailuresRef = useRef<number>(0)
  const lastSuccessRef = useRef<number>(Date.now())

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    // Opened without a checked code (should not happen): start over.
    if (!exam || !academy) navigation.replace(Routes.UnAuth.GuestCode)
  }, [])

  const gradeOptions = useMemo(() => GRADE_OPTIONS.map(i => ({ ...i, label: t(i.label) })), [t])

  // The exam replaces this screen: Back from the exam goes to the code screen, not to a filled form.
  const enterExam = useCallback(
    (session: GuestSession) => {
      if (enteredRef.current) return
      enteredRef.current = true
      navigation.replace(Routes.UnAuth.GuestExam, { examCode: session.code })
    },
    [navigation]
  )

  // The guest has an unstarted retake and a finished attempt: show that result (its "Retake" button reuses the waiting
  // retake). Like enterExam, the result replaces this screen; no join, so the retake stays unstarted.
  const enterResult = useCallback(
    (session: GuestSession) => {
      if (enteredRef.current) return
      enteredRef.current = true
      ownedTokenRef.current = session.token
      navigation.replace(Routes.UnAuth.GuestResult)
    },
    [navigation]
  )

  const validationSchema = Yup.object().shape({
    fullName: Yup.string().trim().required(t('full_name_is_required')).max(GUEST_FULL_NAME_MAX, t('full_name_too_long')),
    grade: Yup.number()
      .typeError(t('student_grade_is_required'))
      .required(t('student_grade_is_required'))
      .min(1, t('student_grade_is_required')),
    schoolName: Yup.string()
      .trim()
      .required(t('school_name_is_required'))
      .max(GUEST_SCHOOL_NAME_MAX, t('school_name_too_long')),
    parentPhone: Yup.string()
      .trim()
      .required(t('parent_phone_number_is_invalid'))
      .test('is-valid-phone', t('parent_phone_number_is_invalid'), value => isValidGuestPhone(value)),
    studentPhone: Yup.string()
      .trim()
      .test('is-valid-phone', t('phone_number_is_not_valid'), value => !value || isValidGuestPhone(value)),
    consent: Yup.boolean().oneOf([true], t('guest_consent_required'))
  })

  // After a start or a resume: Pusher, join, then wait for the teacher or enter. A 401 (token revoked)
  // is handled by the interceptor, which clears the session and the resume pointer.
  const afterStart = useCallback(
    async (session: GuestSession) => {
      ownedTokenRef.current = session.token
      await startGuestPusher(session)
      try {
        const joinRes = await joinGuestExamApi(session.code)
        if (isWaitingForTeacher(joinRes.data?.data)) setWaitingSession(session)
        else enterExam(session)
      } catch (joinErr) {
        // The teacher has not opened the exam yet: wait (the poll below retries the join).
        if (isTeacherNotJoinedError(joinErr)) setWaitingSession(session)
        else throw joinErr
      }
    },
    [enterExam]
  )

  const submitStart = async (values: GuestInfoFormValues, retake = false) => {
    if (!academy || !exam || startingRef.current) return
    startingRef.current = true
    setSubmitError(undefined)
    try {
      // Never start on top of an older guest token (a token on a {code} route gets 403). The resumable attempt's
      // backups stay: a different child gets a different scope, so they are never sent for this one.
      await clearGuestSession({ keepScope: (await loadGuestResumePointer())?.backupScope })
      const body: GuestStartRequest = {
        fullName: normalizeGuestName(values.fullName),
        grade: Number(values.grade),
        schoolName: values.schoolName.trim(),
        parentPhone: values.parentPhone.trim(),
        studentPhone: values.studentPhone.trim() || null,
        consent: values.consent,
        deviceKey: await getGuestDeviceKey(),
        ...(retake ? { retake } : {})
      }
      const start = () => startGuestExamApi(academy, exam.code, body)
      const res = await (retake ? retryWhileRetakePending(start, () => !mountedRef.current) : start())
      const session: GuestSession = {
        token: res.data.accessToken,
        code: exam.code,
        domain: academy.isLearningSpace ? '' : academy.domain,
        isLearningSpace: academy.isLearningSpace,
        backupScope: guestAttemptScope(
          guestBackupScope(exam.code, normalizeGuestName(values.fullName), values.parentPhone.trim()),
          res.data.attemptNumber
        )
      }
      if (!mountedRef.current) {
        // Left while the request was in flight: revoke the attempt, store nothing, join nothing.
        endGuestExamApi(session).catch(() => {})
        return
      }
      ownedTokenRef.current = session.token
      setGuestSession(session)
      await saveGuestResumePointer({
        code: session.code,
        domain: session.domain,
        isLearningSpace: session.isLearningSpace,
        backupScope: session.backupScope
      })
      if (res.data.showResult) enterResult(session)
      else await runAfterStart(session, afterStart)
    } catch (err) {
      const offer = retake ? undefined : getGuestRetakeOffer(err)
      if (offer) setRetakeOffer({ values, attemptNumber: offer.attemptNumber })
      // The 401 path (token already revoked) is handled by the interceptor.
      else if (getGuestErrorStatus(err) !== 401) setSubmitError(getGuestErrorMessage(t, err))
    } finally {
      startingRef.current = false
    }
  }

  const formik = useFormik<GuestInfoFormValues>({
    initialValues: INITIAL_VALUES,
    validationSchema,
    onSubmit: values => submitStart(values)
  })

  const confirmRetake = async () => {
    if (!retakeOffer || startingRef.current) return
    setRetakeOffer(undefined)
    // Same busy form (and blocked Back) as a normal submit.
    formik.setSubmitting(true)
    try {
      await submitStart(retakeOffer.values, true)
    } finally {
      formik.setSubmitting(false)
    }
  }

  const cancelRetake = () => {
    setRetakeOffer(undefined)
    setSubmitError(t('guest_attempt_closed'))
  }

  // Nobody answered (with a screen reader on, reading takes longer): close it and clear the form, so the next child on a shared tablet doesn't find this one's details.
  useEffect(() => {
    if (!retakeOffer || isScreenReaderOn) return
    const timer = setTimeout(() => {
      cancelRetake()
      formik.resetForm()
    }, GUEST_CHOOSER_IDLE_MS)
    return () => clearTimeout(timer)
  }, [retakeOffer, isScreenReaderOn])

  const continueResume = useCallback(async () => {
    if (!resumedSession || isContinuing || leavingRef.current) return
    setSubmitError(undefined)
    setContinuing(true)
    try {
      if (resumeShowResult) enterResult(resumedSession)
      else await afterStart(resumedSession)
    } catch (err) {
      const kind = classifyGuestWaitError(err)
      // The session or exam is gone for good (deleted, closed, forbidden): same landing as a failed wait.
      if (kind === 'fatal') await failWaitingRef.current(resumedSession)
      else if (kind !== 'sessionEnded') setSubmitError(getGuestErrorMessage(t, err))
    } finally {
      setContinuing(false)
    }
  }, [afterStart, enterResult, isContinuing, resumeShowResult, resumedSession, t])

  // "Not me": send the owner's unsent answers, revoke the resumed token, forget session and pointer, back to the
  // code screen with the code filled.
  const declineResume = useCallback(async () => {
    if (!resumedSession || leavingRef.current) return
    leavingRef.current = true
    try {
      await declineResumedAttempt(resumedSession)
    } finally {
      allowRemovalRef.current = true
      // Pops back to the code screen below this one (no second code screen on the stack).
      navigation.popTo(Routes.UnAuth.GuestCode, { prefillCode: resumedSession.code })
    }
  }, [navigation, resumedSession])

  // Back (header, gesture or hardware) while the card shows means "Not me".
  useEffect(() => {
    if (!isResumeCard) return
    const unsubscribe = navigation.addListener('beforeRemove', (e: { preventDefault: () => void }) => {
      // Let through: our own removal, the exam entry, or a 401 reset (the session is already gone).
      if (allowRemovalRef.current || enteredRef.current) return
      // A departure is running (it has already cleared the session): keep blocking further Backs.
      if (leavingRef.current) {
        e.preventDefault()
        return
      }
      if (!getGuestSession()) return // 401 reset
      e.preventDefault()
      declineResume()
    })
    const backSub = BackHandler.addEventListener('hardwareBackPress', () => {
      declineResume()
      return true
    })
    return () => {
      unsubscribe()
      backSub.remove()
    }
  }, [isResumeCard, navigation, declineResume])

  // Back (header, gesture or hardware) while the start request is in flight is blocked: leaving then would
  // let the late response create a guest in the teacher's list.
  useEffect(() => {
    if (!formik.isSubmitting) return
    const unsubscribe = navigation.addListener('beforeRemove', (e: { preventDefault: () => void }) => {
      if (allowRemovalRef.current || enteredRef.current) return
      // The session was stored and then dropped (401 reset by the interceptor): let it through.
      if (ownedTokenRef.current && !getGuestSession()) return
      e.preventDefault()
    })
    const backSub = BackHandler.addEventListener('hardwareBackPress', () => true)
    return () => {
      unsubscribe()
      backSub.remove()
    }
  }, [formik.isSubmitting, navigation])

  // Back after a start (form path), waiting or not (e.g. a join that failed offline): end the attempt BEFORE
  // leaving, so the code screen that regains focus finds no pointer and no session (the screen unmounts only
  // after the close animation). The 401 expiry reset is not intercepted: it has already dropped the session.
  useEffect(() => {
    if (isResumeCard || formik.isSubmitting) return
    const unsubscribe = navigation.addListener('beforeRemove', (e: { preventDefault: () => void; data: { action: unknown } }) => {
      handleGuestInfoBeforeRemove({
        allowRemovalRef,
        entered: enteredRef.current,
        leavingRef,
        ownedToken: ownedTokenRef.current,
        getSession: getGuestSession,
        preventDefault: () => e.preventDefault(),
        leave: leaveGuestAttempt,
        dispatch: () => navigation.dispatch(e.data.action)
      })
    })
    return unsubscribe
  }, [isResumeCard, formik.isSubmitting, navigation])

  // The wait cannot continue: end the attempt and land on the form (not the resume card) with the message.
  const failWaiting = useCallback(
    async (session: GuestSession) => {
      if (leavingRef.current) return
      leavingRef.current = true
      ownedTokenRef.current = undefined
      try {
        await leaveGuestAttempt(session)
      } finally {
        leavingRef.current = false
        if (mountedRef.current) {
          setResumeCard(false)
          setWaitingSession(undefined)
          setSubmitError(t('guest_wait_failed'))
        }
      }
    },
    [t]
  )
  // The wait effect must not depend on these (it would restart the poll), so it reads the latest through a ref.
  const failWaitingRef = useRef(failWaiting)
  failWaitingRef.current = failWaiting

  // Pending: enter on the teacher's start event, with a slow join poll as a fallback.
  useEffect(() => {
    if (!waitingSession) return
    let isActive = true
    waitFailuresRef.current = 0
    lastSuccessRef.current = Date.now()
    // Local to this effect run, so a late finally of an older run cannot clear this run guard.
    // A join is running: the 20 s join timeout is longer than the 10 s poll, so polls would overlap.
    let joining = false
    // A start event arrived during that join (sent before the start, it may still say pending): join once more after it.
    let rerun = false
    const pusher = useAuthStore.getState().pusher
    const channelName =
      pusher && waitingSession.domain
        ? `${EXAM_CHANNEL}-${waitingSession.code}-${waitingSession.domain.trim().toUpperCase()}`
        : undefined
    // Enter only after a successful join: the exam screen needs the guest's attempt to exist
    // (while the teacher had not opened the exam, every earlier join failed).
    const joinAndEnter = async (fromEvent?: boolean) => {
      if (joining) {
        if (fromEvent) rerun = true
        return
      }
      joining = true
      try {
        const res = await joinGuestExamApi(waitingSession.code)
        if (!isActive) return
        waitFailuresRef.current = 0
        lastSuccessRef.current = Date.now()
        if (!isWaitingForTeacher(res.data?.data)) enterExam(waitingSession)
      } catch (err) {
        // A late failing join must not end the wait after the guest has entered the exam.
        if (enteredRef.current) return
        if (!isActive) return
        const kind = classifyGuestWaitError(err)
        if (kind === 'keepWaiting') {
          waitFailuresRef.current = 0
          lastSuccessRef.current = Date.now()
          return
        }
        // A 401 ends the guest flow in the interceptor.
        if (kind === 'sessionEnded') return
        if (kind === 'transient') {
          waitFailuresRef.current += 1
          // Stop only after several failures in a row AND a long enough silence: a short network drop keeps waiting.
          if (
            waitFailuresRef.current < GUEST_WAIT_MAX_FAILURES ||
            Date.now() - lastSuccessRef.current < GUEST_WAIT_FAIL_AFTER_MS
          )
            return
        }
        // Gone for good (deleted, closed, forbidden) or too many failures over 30 s: back to the form.
        isActive = false
        clearInterval(timer)
        failWaitingRef.current(waitingSession)
      } finally {
        joining = false
        if (rerun && isActive && !enteredRef.current) {
          rerun = false
          joinAndEnter()
        }
      }
    }
    const handleStart = (data: { Status?: ExamStatus; status?: ExamStatus } | null) => {
      const status = data?.Status ?? data?.status
      if (isActive && (status === ExamStatus.InProgress || status === ExamStatus.Completed)) joinAndEnter(true)
    }
    const getEventHandlers = () => [{ eventName: ExamEvent.StartExam, handler: handleStart }]
    if (pusher && channelName) subscribeChannel(pusher, channelName, getEventHandlers).catch(() => { })
    const timer = setInterval(() => joinAndEnter(), GUEST_WAIT_POLL_MS)
    return () => {
      isActive = false
      clearInterval(timer)
      if (pusher && channelName) unsubscribeChannelSafe(pusher, channelName, getEventHandlers)
    }
  }, [waitingSession])

  // Leaving the form while waiting (Back): the session was never used, so drop it.
  useEffect(
    () => () => {
      if (enteredRef.current || leavingRef.current) return
      // Fallback only (Back): see leaveGuestInfoScreen. Never wipes a newer session or a 401-kept pointer.
      leaveGuestInfoScreen(ownedTokenRef.current).catch(() => {})
    },
    []
  )

  return {
    t,
    exam,
    academy,
    formik,
    gradeOptions,
    submitError,
    retakeOffer,
    confirmRetake,
    cancelRetake,
    isWaiting: !!waitingSession,
    isConsentOpen,
    openConsent: () => setConsentOpen(true),
    closeConsent: () => setConsentOpen(false),
    isResumeCard,
    isContinuing,
    maskedFullName,
    continueResume,
    declineResume,
    goToCode: () => (isResumeCard ? declineResume() : navigation.goBack())
  }
}

export default useGuestInfo
