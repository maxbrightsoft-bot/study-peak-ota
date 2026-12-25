import { TFunction } from 'i18next'
import { getErrorMessage } from '@/utils/helpers'
import {
  GUEST_ATTEMPT_CLOSED,
  GUEST_CODE_LENGTH,
  GUEST_ERROR_KEYS,
  GUEST_RETAKE_MAX_RETRIES,
  GUEST_RETAKE_PENDING,
  GUEST_RETAKE_JITTER_MS,
  GUEST_RETAKE_RETRY_MS
} from './constants'
import { GuestAcademy } from './types'

type Translate = TFunction<'translation', undefined>

/** Keeps the case of what is typed; drops anything that can't be in an exam code. */
export const sanitizeGuestCode = (value: string) =>
  (value || '').replace(/[^A-Za-z0-9]/g, '').slice(0, GUEST_CODE_LENGTH)

const MAX_ACADEMY_ID = 2147483647

/** A positive int32 academy id from a build-time env string; anything else means no default. */
export const parseAcademyId = (raw?: string | null): number | undefined => {
  const value = (raw ?? '').trim()
  if (!/^[1-9]\d*$/.test(value)) return undefined
  const id = Number(value)
  return id <= MAX_ACADEMY_ID ? id : undefined
}

/**
 * Writes `chars` into the code boxes starting at `index`, keeping the case. One char replaces that
 * box in place (the boxes after it stay); several chars (paste, autofill) overwrite from `index`
 * onward. Returns the new code and the box to focus next.
 */
export const writeCodeAt = (value: string, index: number, chars: string, length: number = GUEST_CODE_LENGTH) => {
  const clean = (chars || '').replace(/[^A-Za-z0-9]/g, '')
  const current = (value || '').slice(0, length)
  if (!clean) return { code: current, focusIndex: index }
  const start = Math.max(0, Math.min(index, current.length, length - 1))
  const written = clean.slice(0, length - start)
  const code = (current.slice(0, start) + written + current.slice(start + written.length)).slice(0, length)
  return { code, focusIndex: Math.min(start + written.length, length - 1) }
}

/** Trims and collapses runs of whitespace, as the BE normalises the name for the guest key. */
export const normalizeGuestName = (value: string) => (value || '').trim().replace(/\s+/g, ' ')

/** Same rule as the BE: 10 or 11 digits, with optional single `-`, `.` or space separators. */
export const isValidGuestPhone = (phone?: string) => {
  const value = (phone || '').trim()
  if (!/^\d+([ .-]\d+)*$/.test(value)) return false
  const digits = value.replace(/\D/g, '').length
  return digits >= 10 && digits <= 11
}

export const isSameGuestAcademy = (a?: GuestAcademy, b?: GuestAcademy) =>
  !!a &&
  !!b &&
  a.isLearningSpace === b.isLearningSpace &&
  a.domain.trim().toLowerCase() === b.domain.trim().toLowerCase()

/** The study space is always the first row; a server-sent learning-space row is dropped so it never shows twice. */
export const withStudySpaceFirst = (results: GuestAcademy[], studySpace: GuestAcademy): GuestAcademy[] => [
  studySpace,
  ...results.filter(item => !item.isLearningSpace)
]

export const getGuestErrorStatus = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } })?.response?.status

/**
 * The join call fails with the server message "Teacher has not joined" while the teacher has not
 * opened the exam yet (a server rule for students too). The guest then waits instead of seeing an error.
 */
export const isTeacherNotJoinedError = (error: unknown) => {
  const data = (error as { response?: { data?: unknown } })?.response?.data
  // Newer servers send an error key; the message match stays for older ones.
  if ((data as { errorKey?: unknown } | undefined)?.errorKey === 'TeacherNotJoined') return true
  const text = typeof data === 'string' ? data : JSON.stringify(data ?? '')
  return /teacher has not joined/i.test(text)
}

export type GuestWaitErrorKind = 'keepWaiting' | 'sessionEnded' | 'fatal' | 'transient'

/** How the wait poll treats a failed join: wait on, let the interceptor end it, give up now, or count it. */
export const classifyGuestWaitError = (error: unknown): GuestWaitErrorKind => {
  if (isTeacherNotJoinedError(error)) return 'keepWaiting'
  const status = getGuestErrorStatus(error)
  if (status === 429) return 'keepWaiting' // rate limited: slow down, not a failure
  if (status === 401) return 'sessionEnded'
  if (status === 403 || status === 404 || status === 420) return 'fatal'
  return 'transient'
}

export const getGuestErrorMessage = (t: Translate, error: unknown) => {
  const status = getGuestErrorStatus(error)
  if (status === 429) return t('guest_too_many_requests')
  if (status === 401) return t('guest_session_ended')
  const data = (error as { response?: { data?: { message?: unknown; retakeAfterLive?: unknown } } })?.response?.data
  const code = data?.message
  // Finished, and the live part of a self-paced code is running: another attempt opens when it ends
  if (status === 409 && code === GUEST_ATTEMPT_CLOSED && data?.retakeAfterLive === true) return t('guest_retake_after_live')
  if (typeof code === 'string' && GUEST_ERROR_KEYS[code]) return t(GUEST_ERROR_KEYS[code])
  // Called first: it also reports the error, and answers '' for a silent one.
  const message = getErrorMessage(t, error)
  const { isAxiosError, response } = (error ?? {}) as { isAxiosError?: boolean; response?: unknown }
  return message && isAxiosError && !response ? t('check_network_and_try_again') : message
}

/** Start refused because the last attempt is over (409), but the server allows another one. */
export const getGuestRetakeOffer = (error: unknown): { attemptNumber: number; isPopQuiz: boolean } | undefined => {
  if (getGuestErrorStatus(error) !== 409) return undefined
  const data = (error as { response?: { data?: { message?: unknown; canRetake?: unknown; nextAttemptNumber?: unknown; isPopQuiz?: unknown } } }).response?.data
  if (data?.message !== GUEST_ATTEMPT_CLOSED || data.canRetake !== true) return undefined
  return typeof data.nextAttemptNumber === 'number'
    ? { attemptNumber: data.nextAttemptNumber, isPopQuiz: data.isPopQuiz === true }
    : undefined
}

/**
 * Whether a failed retake may still have started an attempt on the server (no response, or a gateway error), which only the
 * resume pointer can reach. A 429 says nothing new; any other refusal settles it.
 */
export const isRetakeLost = (error: unknown, wasLost: boolean): boolean => {
  const status = getGuestErrorStatus(error)
  if (status === 429) return wasLost
  return status === undefined || status >= 500
}

/** A 409 that goes away by itself: GuestRetakePending, or the API's generic one (the score job wrote the same rows). */
const isRetakePendingError = (error: unknown) => {
  if (getGuestErrorStatus(error) !== 409) return false
  const message = (error as { response?: { data?: { message?: unknown } } }).response?.data?.message
  return message === GUEST_RETAKE_PENDING || typeof message !== 'string' || !GUEST_ERROR_KEYS[message]
}

/** Runs `call` again every 2-3 s while the last attempt is still being saved; then rethrows. `isCancelled`: the screen is gone. */
export const retryWhileRetakePending = async <T>(call: () => Promise<T>, isCancelled?: () => boolean): Promise<T> => {
  for (let retries = 0; ; retries++) {
    try {
      return await call()
    } catch (error) {
      if (retries >= GUEST_RETAKE_MAX_RETRIES || !isRetakePendingError(error) || isCancelled?.()) throw error
      await new Promise<void>(resolve => setTimeout(resolve, GUEST_RETAKE_RETRY_MS + Math.random() * GUEST_RETAKE_JITTER_MS))
      if (isCancelled?.()) throw error
    }
  }
}

export const formatGuestElapsed = (t: Translate, totalSeconds: number) => {
  const safe = Math.max(0, Math.round(totalSeconds || 0))
  return t('mins_mins_seconds_seconds', {
    mins: `${Math.floor(safe / 60)}`,
    seconds: `${safe % 60}`.padStart(2, '0')
  })
}
