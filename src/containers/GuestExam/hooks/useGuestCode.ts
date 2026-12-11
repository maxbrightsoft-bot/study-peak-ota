import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native'
import { Routes } from '@/navigators/RouteName'
import { GUEST_DEFAULT_ACADEMY_ID } from '@/utils/constants'
import { getGuestAcademyByDomainApi, getGuestAcademyByIdApi, getGuestExamApi, resumeGuestExamApi } from '../apiClients'
import { GUEST_CODE_LENGTH } from '../configs/constants'
import { getGuestErrorMessage, getGuestErrorStatus, isSameGuestAcademy, parseAcademyId, sanitizeGuestCode } from '../configs/helpers'
import { GuestAcademy } from '../configs/types'
import { loadGuestAcademy, saveGuestAcademy } from '../utils/guestAcademy'
import { clearGuestResumePointer, getGuestDeviceKey, GuestResumePointer, loadGuestResumePointer, peekGuestDeviceKey, saveGuestResumePointer } from '../utils/guestDevice'
import { dropGuestState, resumeOwnAttemptFirst } from '../utils/guestNavigation'
import { guestAttemptScope, GuestSession, setGuestSession } from '../utils/guestSession'
import { parseExamQr } from '../utils/qr'

const useGuestCode = () => {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const route = useRoute<any>()
  const [academy, setAcademy] = useState<GuestAcademy>()
  const [code, setCode] = useState<string>('')
  const [error, setError] = useState<string>()
  const [isSubmitting, setSubmitting] = useState<boolean>(false)
  const [isPickerOpen, setPickerOpen] = useState<boolean>(false)
  const [isScannerOpen, setScannerOpen] = useState<boolean>(false)
  const academyTouchedRef = useRef<boolean>(false)
  // The focus effect has no deps; it reads the code to prefill (set by "Not me") from here.
  // Latest translator for the focus-time resume (a language change must not re-run it).
  const tRef = useRef(t)
  tRef.current = t
  const prefillCodeRef = useRef<string | undefined>(route.params?.prefillCode)
  prefillCodeRef.current = route.params?.prefillCode

  useEffect(() => {
    const loadInitialAcademy = async () => {
      // The deployment's default academy wins over the remembered pick (not saved as the guest's pick).
      const defaultId = parseAcademyId(GUEST_DEFAULT_ACADEMY_ID)
      if (defaultId) {
        try {
          const res = await getGuestAcademyByIdApi(defaultId)
          const found = res.data
          // A pick, a scan or a reconnect made while this loaded wins.
          if (academyTouchedRef.current) return
          if (found?.domain) {
            setAcademy({ name: found.name, domain: found.domain, image: found.image, isLearningSpace: false })
            return
          }
        } catch {
          // Unknown id or no network: fall back to the remembered pick, silently.
        }
      }
      const saved = await loadGuestAcademy()
      if (academyTouchedRef.current) return
      if (saved) setAcademy(saved)
    }
    loadInitialAcademy()
  }, [])

  const pickAcademy = useCallback((value: GuestAcademy) => {
    academyTouchedRef.current = true
    setAcademy(value)
    saveGuestAcademy(value)
  }, [])

  // A child's exam in progress on this device: reconnect through the confirm card (never straight into the exam).
  // True when the card was shown. Callers own the submitting state.
  const resumeFromPointer = useCallback(
    async (pointer: GuestResumePointer, isActive: () => boolean): Promise<boolean> => {
      try {
        const pointerAcademy: GuestAcademy = { name: pointer.domain, domain: pointer.domain, isLearningSpace: pointer.isLearningSpace }
        const res = await resumeGuestExamApi(pointerAcademy, pointer.code, await getGuestDeviceKey())
        // Left the screen while the request ran: do not navigate; the pointer stays for the next visit.
        if (!isActive()) return false
        const { accessToken, maskedFullName, exam, attemptNumber, showResult } = res.data
        // A retake whose response was lost resumes as a later attempt: not on the backups of the one in the pointer.
        const backupScope =
          attemptNumber && attemptNumber > 1
            ? guestAttemptScope(pointer.backupScope ?? pointer.code, attemptNumber)
            : pointer.backupScope
        const resumedSession: GuestSession = {
          token: accessToken,
          code: pointer.code,
          domain: pointer.domain,
          isLearningSpace: pointer.isLearningSpace,
          backupScope
        }
        setGuestSession(resumedSession)
        // Never throws. Not awaited: the guest could leave this screen meanwhile.
        if (backupScope !== pointer.backupScope) saveGuestResumePointer({ ...pointer, backupScope })
        const resumedAcademy: GuestAcademy = {
          name: pointer.isLearningSpace ? tRef.current('my_study_space') : exam.academyName || pointer.domain,
          domain: pointer.domain,
          isLearningSpace: pointer.isLearningSpace
        }
        pickAcademy(resumedAcademy)
        // Never put the token in route params: the info screen reads the session set above.
        navigation.navigate(Routes.UnAuth.GuestInfo, { exam, academy: resumedAcademy, resumed: true, maskedFullName, showResult })
        return true
      } catch (err) {
        // 404: nothing to resume any more, forget it. Any other error: keep the pointer, stay silently.
        if (getGuestErrorStatus(err) === 404) await clearGuestResumePointer()
        return false
      }
    },
    [navigation, pickAcademy]
  )

  const tryResume = useCallback(
    async (pointer: GuestResumePointer, isActive: () => boolean) => {
      setSubmitting(true)
      try {
        await resumeFromPointer(pointer, isActive)
      } finally {
        setSubmitting(false)
      }
    },
    [resumeFromPointer]
  )

  // A new child starts here: never carry the previous guest token, and no previous code.
  useFocusEffect(
    useCallback(() => {
      let isActive = true
      setCode('')
      setError(undefined)
      const prepare = async () => {
        // Pointer first: the attempt this device can resume keeps its unsent offline answers.
        const pointer = await loadGuestResumePointer()
        await dropGuestState({ keepScope: pointer?.backupScope })
        if (!isActive) return
        if (pointer) {
          await tryResume(pointer, () => isActive)
          return
        }
        // "Not me" sends the child back with the code filled in (only when there is nothing to resume).
        const prefill = prefillCodeRef.current
        if (prefill) {
          setCode(sanitizeGuestCode(prefill))
          navigation.setParams({ prefillCode: undefined })
        }
      }
      prepare()
      return () => {
        isActive = false
      }
    }, [navigation, tryResume])
  )

  const handleChangeCode = useCallback((value: string) => {
    setCode(sanitizeGuestCode(value))
    setError(undefined)
  }, [])

  const handleSelectAcademy = useCallback(
    (value: GuestAcademy) => {
      pickAcademy(value)
      setPickerOpen(false)
      setError(undefined)
    },
    [pickAcademy]
  )

  const handleScanned = useCallback(
    async (data: string) => {
      setScannerOpen(false)
      const payload = parseExamQr(data)
      if (!payload) {
        setError(t('guest_qr_invalid'))
        return
      }
      if (!payload.domain) {
        const studySpace: GuestAcademy = {
          name: t('my_study_space'),
          domain: '',
          isLearningSpace: true
        }
        pickAcademy(isSameGuestAcademy(academy, studySpace) && academy ? academy : studySpace)
        setCode(sanitizeGuestCode(payload.code))
        setError(undefined)
        return
      }
      // The QR only carries the domain: look it up so the academy box shows the real name.
      setSubmitting(true)
      try {
        const res = await getGuestAcademyByDomainApi(payload.domain)
        pickAcademy({
          name: res.data?.name || payload.domain,
          domain: res.data?.domain || payload.domain,
          isLearningSpace: false
        })
        setCode(sanitizeGuestCode(payload.code))
        setError(undefined)
      } catch (err) {
        setCode(sanitizeGuestCode(payload.code))
        if (getGuestErrorStatus(err) === 404) {
          // Unknown academy: keep the current academy.
          setError(t('guest_code_invalid'))
        } else {
          // Lookup unavailable: fill the domain; confirm replaces it with the academy name from the exam.
          const scanned: GuestAcademy = {
            name: payload.domain,
            domain: payload.domain,
            isLearningSpace: false
          }
          pickAcademy(isSameGuestAcademy(academy, scanned) && academy ? academy : scanned)
          setError(undefined)
        }
      } finally {
        setSubmitting(false)
      }
    },
    [academy, pickAcademy, t]
  )

  const handleCancel = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack()
    else navigation.navigate(Routes.UnAuth.Login)
  }, [navigation])

  const isComplete = code.length === GUEST_CODE_LENGTH

  const handleConfirm = useCallback(async () => {
    if (isSubmitting || !isComplete) return
    if (!academy) {
      setError(t('guest_select_academy'))
      setPickerOpen(true)
      return
    }
    setSubmitting(true)
    try {
      // The resume on focus failed (e.g. offline): offer that child's attempt again before a new start can replace
      // its pointer and backups. The card's "Not me" sends its answers and lets this code through.
      if (await resumeOwnAttemptFirst(pointer => resumeFromPointer(pointer, () => true))) return
      // A stored guest token on a {code} route gets 403: drop any stale session (and its Pusher) first, but keep
      // the backups of the attempt this device can still resume: the same child may be re-entering the code.
      await dropGuestState({ keepScope: (await loadGuestResumePointer())?.backupScope })
      const res = await getGuestExamApi(academy, code, await peekGuestDeviceKey())
      const exam = res.data
      const picked: GuestAcademy = academy.isLearningSpace ? academy : { ...academy, name: exam?.academyName || academy.name }
      pickAcademy(picked)
      navigation.navigate(Routes.UnAuth.GuestInfo, { exam, academy: picked })
    } catch (err) {
      setError(getGuestErrorStatus(err) === 404 ? t('guest_code_invalid') : getGuestErrorMessage(t, err))
    } finally {
      setSubmitting(false)
    }
  }, [academy, code, isComplete, isSubmitting, navigation, pickAcademy, resumeFromPointer, t])

  return {
    t,
    academy,
    code,
    error,
    isComplete,
    isSubmitting,
    isPickerOpen,
    isScannerOpen,
    openPicker: () => setPickerOpen(true),
    closePicker: () => setPickerOpen(false),
    openScanner: () => setScannerOpen(true),
    closeScanner: () => setScannerOpen(false),
    handleChangeCode,
    handleSelectAcademy,
    handleScanned,
    handleCancel,
    handleConfirm
  }
}

export default useGuestCode
