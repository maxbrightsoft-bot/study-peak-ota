import { decode as base64Decode } from 'base-64'
import { AxiosResponse } from 'axios'
import { ACCESS_TOKEN, REFRESH_TOKEN, BASE_URL, DATE_MIN_VALUE, DATE_TIME_MIN_VALUE, DefaultErrorMessage, ErrorMessages, UPDATE_REQUIRED } from '../constants'
import { TFunction } from 'i18next'
import i18n from '@/languages/i18n'
import moment from 'moment'
import Toast from 'react-native-toast-message'
import { ACADEMY_DOMAIN, LEARNING_SPACE } from '@/utils/constants'
import { getDataStorage } from '@/utils/storage'
import { Platform, Text } from 'react-native'
import { palette } from '@/theme'
import { Language, Role } from '../enums'
import { PauseOrResumeExamRequest } from '../types'
import { trackErrorStandalone } from '@/hooks/useActivityTracking'
import { isBlankTextAnswer } from './html'
import useAuthStore from '@/store/useAuthStore'

export const toast = {
  success: (message: string) =>
    Toast.show({
      type: 'success',
      text1: message
    }),
  error: (message?: string) => {
    if (!message || !message.trim() || message === 'DEMO_BLOCKED' || message === UPDATE_REQUIRED) return;
    Toast.show({
      type: 'error',
      text1: message
    })
  },
  info: (message: string) =>
    Toast.show({
      type: 'info',
      text1: message
    }),
  warning: (message: string) =>
    Toast.show({
      type: 'warning',
      text1: message
    }),
  dismiss: () => Toast.hide(),
  show: (config: any) => {
    return Toast.show({
      type: 'audio',
      props: config,
      position: 'bottom',
      visibilityTime: 10000,
      autoHide: false
    })
  },
  demoBlocked: () => {
    Toast.show({
      type: 'info',
      text1: i18n.t('demo_mode'),
      text2: i18n.t('feature_not_available_in_demo_mode'),
      visibilityTime: 3000,
    });
  }
}

export const ceilTo = (num = 0, digit = 2) => Math.ceil(num * Math.pow(10, digit)) / Math.pow(10, digit)

export const roundTo = (num = 0, digit = 2) => Math.round(num * Math.pow(10, digit)) / Math.pow(10, digit)

export const handleErrors = (response: AxiosResponse<any>) =>
  response.status === 200 ? Promise.resolve(response.data) : Promise.reject(response.data?.errors[0])

export const timeSpanToLocalMoment = (time: string, date?: string) => {
  if (!time) return null
  const times = time.split(':')

  if (times.length !== 3) return null
  const totalSeconds = +times[0] * 60 * 60 + +times[1] * 60 + +times[2]
  const startOfDay = moment.utc(date).startOf('day')
  let dateTime = date ? startOfDay.add(totalSeconds, 'seconds') : moment().startOf('day')
  if (date && dateTime.isBefore(moment.utc(date))) dateTime = dateTime.add(1, 'day')
  return dateTime.local()
}

export const utcToLocalTime = (time?: string, FORMAT?: string) => {
  if (time === DATE_MIN_VALUE || time === DATE_TIME_MIN_VALUE) return ''
  try {
    return moment
      .utc(time)
      .local()
      .format(FORMAT || 'yyyy-MM-DD')
  } catch {
    return ''
  }
}

export const getOrdinalSuffix = (number: number, lang: string) => {
  const suffixes = {
    en: ['th', 'st', 'nd', 'rd'],
    ko: ['']
  }

  switch (lang) {
    case 'en':
      const j = number % 10
      const k = number % 100
      if (j === 1 && k !== 11) {
        return suffixes.en[1]
      }
      if (j === 2 && k !== 12) {
        return suffixes.en[2]
      }
      if (j === 3 && k !== 13) {
        return suffixes.en[3]
      }
      return suffixes.en[0]
    case 'ko':
      return suffixes.ko[0]
    default:
      return ''
  }
}
export const formatGrade = (grade: number, t: any, language?: string) => {
  return grade
    ? language === Language.en
      ? `${grade}${getOrdinalSuffix(grade, language)}`
      : `${t('number_grade', { number: grade })}`
    : ''
}

export const getErrorMessage = (t: TFunction<"translation", undefined>, error: any, defaultErrorMessage?: string): string => {
    if (error?.isSilent) {
      return ""
    }

    if (error) {
      trackErrorStandalone(error).catch(() => {})
    }

    let errorMessage = error?.response?.data?.title
    const errorStatus = error?.response?.status
    if (errorStatus === 401)
        return t("please_log_in_again")
    if (errorStatus === 403 || errorStatus === 404) {
        // Problem+json 403/404s (`ParentLinkRequired`, `UserNotInAcademy`, `AccountLinkNotFound`) carry the raw code: translate it.
        const errorKey = error?.response?.data?.errorKey ?? errorMessage
        const content = typeof errorKey === "string" ? ErrorMessages[errorKey] : undefined
        if (content) return t(content)
    }
    if (errorStatus === 409)
        return t("conflict_error_occurred")
    if(errorStatus === 512)
        return t("an_unexpected_error_has_occurred")
    if(errorStatus === 500){
        if (typeof errorMessage === "string" && !defaultErrorMessage) return t(DefaultErrorMessage, { message: decodeURIComponent(errorMessage) });
        return defaultErrorMessage || t("an_unexpected_error_has_occurred")
    }
    if (typeof errorMessage === "string") return decodeURIComponent(errorMessage);
    errorMessage = error?.response?.data?.message || error?.message
    if (typeof errorMessage === "string") {
      if (errorMessage.includes("status code")) {
        return defaultErrorMessage || t("an_unexpected_error_has_occurred")
      }
      return errorMessage
    }
    return defaultErrorMessage || t("an_unexpected_error_has_occurred");
}
export const getMessageFromError = (t: TFunction<"translation", undefined>, error: any, defaultErrorMessage?: string): string => {
    if (error?.isSilent) {
      return ""
    }

    const message = error?.response?.data?.title
    const errorStatus = error?.response?.status
    if (errorStatus === 429) {
        const title = typeof message === "string" ? message.trim() : ""
        // "Too Many Requests" is the code spelled as the HTTP reason phrase.
        const content = ErrorMessages[title.replace(/\s+/g, "")]
        if (content) return t(content)
        // A sentence is meant for the user; a bare code (one ASCII word) is not.
        return title && !/^[\w.:-]+$/.test(title) ? title : t("too_many_requests")
    }
    if(errorStatus === 420 && !!message) {
        const content = ErrorMessages[message]
        if (!content) return message
        const jsonData = error?.response?.data?.instance
        let data = {};
        try {
            data = JSON.parse(decodeURIComponent(jsonData))
        } catch (error) {}
        return t(content, data)
    }
    return getErrorMessage(t, error, defaultErrorMessage)
}

export const getAcademyDomain = async () => {
  try {
    return await getDataStorage(ACADEMY_DOMAIN)
  } catch (err) {
    return null
  }
}

export const getLearningSpace = async () => {
  try {
    const isLearningSpace = !!(await getDataStorage(LEARNING_SPACE))
    return isLearningSpace
  } catch (err) {
    return false
  }
}

export const getAccessToken = async () => {
  try {
    return await getDataStorage(ACCESS_TOKEN)
  } catch (err) {
    return null
  }
}

export const getRefreshToken = async () => {
  try {
    return await getDataStorage(REFRESH_TOKEN)
  } catch (err) {
    return null
  }
}

export const formatNumber = (value: number, fractionDigits?: number): string => {
  if (Number.isInteger(value)) {
    return value.toString();
  }

  return value.toFixed(fractionDigits);
}

export const getSafeUrl = (url: string) => {
  if (!url || typeof url !== 'string') return ''

  let base = url.replace(/\\/g, '/')
  // Rewrite localhost / 127.0.0.1 / 10.0.2.2 so physical Android devices can reach server via BASE_URL
  if (base.includes('localhost') || base.includes('127.0.0.1') || base.includes('10.0.2.2')) {
    if (BASE_URL) {
      base = base.replace(/https?:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?/, BASE_URL)
    }
  }

  if (base.startsWith('/')) {
    base = `${BASE_URL}${base}`
  } else if (
    !base.startsWith('http://') &&
    !base.startsWith('https://') &&
    !base.startsWith('file://') &&
    !base.startsWith('data:') &&
    !base.startsWith('content://')
  ) {
    base = `${BASE_URL}/${base}`
  }

  try {
    return encodeURI(decodeURI(base))
  } catch (e) {
    return encodeURI(base)
  }
}

export const highlightText = (text: string, highlight: string) => {
  if (!highlight.trim()) return <Text>{text}</Text>

  const regex = new RegExp(`(${highlight})`, 'gi')
  const parts = text.split(regex)

  return (
    <Text>
      {parts.map((part, i) =>
        regex.test(part) ? (
          <Text key={i} style={{ color: palette.main[500] }}>
            {part}
          </Text>
        ) : (
          <Text key={i}>{part}</Text>
        )
      )}
    </Text>
  )
}

export const formatTimeSecond = (duration: number, t: any) => {
  duration = Math.round(duration)
  return `${duration < 60 ? `${duration}${t("seconds")}` : t("mins_mins_seconds_seconds", {
    mins: Math.floor(duration / 60),
    seconds: duration % 60
  })}`
}

export const formatRole = (roles: string[], t: any) => {
  if(roles.includes(Role.Admin)) return t("admin");
  if(roles.includes(Role.AcademyAdminTeacher)) return t("academy_admin_teacher");
  if(roles.includes(Role.AcademyAdmin)) return t("academy_admin");
  if(roles.includes(Role.Teacher)) return t("teacher");
  if(roles.includes(Role.Student)) return t("student");

  return ""
}

export const formatDuration = (t: any, duration: number) => {
    if (!duration) return `0${t("seconds")}`
    const totalTime = Math.round(duration)
    return totalTime > 60 ? t("mins_mins_seconds_seconds", {
        mins: Math.floor(totalTime / 60),
        seconds: totalTime % 60
    }) : `${Math.round(duration)}${t("seconds")}`
}

export const formatTimeDiff = (my: number, top: number, t: any) => {
    const diff = Math.round(my - top)
    let prefix = ""
    if (diff < 0) prefix = "-"
    if (diff > 0) prefix = "+"
    return `${prefix}${formatTimeSecond(Math.abs(diff), t)}`
}

export const formatTimeDiffV2 = (diff: number, t: any) => {
    let prefix = ""
    if (diff < 0) prefix = "-"
    if (diff > 0) prefix = "+"
    return `${prefix}${formatTimeSecond(Math.abs(diff), t)}`
}

export const toISOString =(time?: string) => {
    try {
        return moment(time).toISOString()
    } catch {
        return ""
    }
}

export const decodeJwtPayload = <T extends Record<string, unknown>>(token: string): T => {
  const base64Url = token.split('.')[1]
  if (!base64Url) {
    throw new Error('INVALID_JWT')
  }
  const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/')
  const decoded = base64Decode(base64)
  const json = decodeURIComponent(
    decoded
      .split('')
      .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
      .join('')
  )
  return JSON.parse(json) as T
}

export const pauseAndResumeWithConflictRetry = async <T = any>(
  initialReq: PauseOrResumeExamRequest,
  apiCall: (req: PauseOrResumeExamRequest) => Promise<T>,
  fetchFreshRowVersion: () => Promise<string | undefined>
): Promise<T> => {
  try {
    return await apiCall(initialReq)
  } catch (error: any) {
    if (error?.response?.status === 409 || error?.status === 409) {
      try {
        const freshRowVersion = await fetchFreshRowVersion()
        if (freshRowVersion) {
          return await apiCall({
            ...initialReq,
            rowVersion: freshRowVersion
          })
        }
      } catch (retryErr) {
        // fallback to throwing original error below
      }
    }
    throw error
  }
}

export const parseEventData = <T = any>(data: any): T | null => {
  try {
    if (!data) return null
    return typeof data === 'string' ? JSON.parse(data) : data
  } catch {
    return null
  }
}

/** The server's answer validation refused the send ("InvalidRequest: <code>"). */
export const isInvalidAnswerRequest = (message?: unknown): boolean =>
  typeof message === 'string' && message.startsWith('InvalidRequest')

/** Refusal codes that mean the saved answers changed elsewhere, so a reload from the server clears them (same list as the web). */
const ANSWER_CHANGED_ELSEWHERE_CODES = [
  'AnswerTimeIsInvalid',
  'LastAnswerTimeMustBeGreaterThanOldLastAnswerTime',
  'InvalidRunningTime: Less than old value',
  'QuestionIdsDoNotMatch'
]

/** The server refused the send because the saved answers changed elsewhere, e.g. another device answered later (a reload fixes it). */
export const isAnswerChangedElsewhere = (message?: unknown): boolean =>
  isInvalidAnswerRequest(message) &&
  ANSWER_CHANGED_ELSEWHERE_CODES.includes((message as string).slice('InvalidRequest:'.length).trim())

/** The message for a refused answer: a refusal reason is a code, not for the student (it is logged in development only). */
export const answerRefusedMessage = (t: TFunction, message: string): string => {
  if (!isInvalidAnswerRequest(message)) return message
  if (__DEV__) console.warn('[Answer] refused:', message)
  return t(isAnswerChangedElsewhere(message) ? 'answer_not_saved_reloaded' : 'answer_not_accepted')
}

/** One definition of a blank text answer box for the whole app (see isBlankTextAnswer). */
export const isTextualAnswerEmpty = (text?: string): boolean => isBlankTextAnswer(text)

export const hasAnyTextualAnswer = (answers?: string[]): boolean => {
  if (!answers || !Array.isArray(answers) || answers.length === 0) return false
  return answers.some(ans => !isTextualAnswerEmpty(ans))
}

/** True when any answer box is blank: such a text answer must not be submitted. */
export const hasBlankTextAnswer = (answers?: string[]): boolean =>
  Array.isArray(answers) && answers.some(ans => isTextualAnswerEmpty(ans))
export const getCurrentRole = (roles?: string[]): Role => {
  const userRoles = roles || useAuthStore.getState().user?.roles
  if (!userRoles) return Role.Student
  return userRoles.includes(Role.Parent) ? Role.Parent : Role.Student
}

export const checkIsParent = (roles?: string[]): boolean => {
  return getCurrentRole(roles) === Role.Parent
}

// A Parent with no Student/Teacher role: the backend refuses it on pop-quiz create/start/end,
// change-correct-answer and exam taking (403), so those UI paths must be hidden for it.
export const checkIsPureParent = (roles?: string[]): boolean => {
  const userRoles = roles || useAuthStore.getState().user?.roles || []
  return userRoles.includes(Role.Parent) && !userRoles.includes(Role.Student) && !userRoles.includes(Role.Teacher)
}

export const checkIsStudent = (roles?: string[]): boolean => {
  return getCurrentRole(roles) === Role.Student
}

export const checkIsParentMode = (): boolean => {
  const authState = useAuthStore.getState()
  const user = authState.user
  if (authState.parentViewMode?.isActive || checkIsParent(user?.roles)) {
    return true
  }

  if (!user?.academyDomain) {
    try {
      const useAccountLinkingStore = require('@/store/useAccountLinkingStore').default
      return !!useAccountLinkingStore.getState().studySpaceSelectedStudent
    } catch {
      return false
    }
  }

  return false
}

export const resolveIdLinkAccount = (
  user?: { academyDomain?: string | null; isLearningSpace?: boolean } | null,
  parentViewMode?: { isActive?: boolean; linkId?: number | null } | null,
  getStudySpaceStudentId?: () => number | undefined
): number | undefined => {
  // Only a real child link id (> 0) may be sent: the BE treats 0 as "absent" and answers ParentLinkRequired.
  const validLinkId = (id?: number | null) => (typeof id === 'number' && id > 0 ? id : undefined)
  const isStudySpace = !user?.academyDomain || !!user?.isLearningSpace
  if (isStudySpace) {
    return validLinkId(getStudySpaceStudentId?.())
  }
  return parentViewMode?.isActive ? validLinkId(parentViewMode.linkId) : undefined
}

export const getIdLinkAccount = (): number | undefined => {
  const state = useAuthStore.getState()
  return resolveIdLinkAccount(state.user, state.parentViewMode, () => {
    try {
      const useAccountLinkingStore = require('@/store/useAccountLinkingStore').default
      return useAccountLinkingStore.getState().studySpaceSelectedStudent?.id ?? undefined
    } catch {
      return undefined
    }
  })
}

export const getIdLinkAccountForPopQuiz = (): number | undefined => {
  return getIdLinkAccount();
}

export const timeSpanToMinutes = (time?: string): number => {
  if (!time) return 0
  const times = time.split(':')
  if (times.length !== 3) return 0
  return +times[0] * 60 + +times[1]
}

export * from './times'
export * from './html'
