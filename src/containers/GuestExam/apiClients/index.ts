import { api } from '@/services/api/apiClient'
import { BASE_URL, NoAcademyHeaders } from '@/utils/constants'
import { GUEST_BACKUP_FLUSH_TIMEOUT_MS, GUEST_REQUEST_TIMEOUT_MS } from '../configs/constants'
import {
  GuestAcademy,
  GuestAcademyPage,
  GuestExamInfo,
  GuestLateAnswersRequest,
  GuestLateAnswersTarget,
  GuestResultResponse,
  GuestRetakeResponse,
  GuestResumeResponse,
  GuestStartRequest,
  GuestStartResponse
} from '../configs/types'
import { getGuestAcademyHeaders, GuestSession } from '../utils/guestSession'

const GUEST_EXAM_URL = `${BASE_URL}/api/guest-exams`
const EXAM_SESSION_URL = `${BASE_URL}/api/examSession`

const academyHeaders = (academy: GuestAcademy) => getGuestAcademyHeaders(academy.domain, academy.isLearningSpace)

// Public routes: `guestPublic` makes the interceptor send no Authorization and keep these academy headers.
export const getGuestAcademiesApi = (q: string, page: number, pageSize: number) =>
  api.get<GuestAcademyPage>(`${GUEST_EXAM_URL}/academies`, {
    params: { q, page, pageSize },
    headers: { [NoAcademyHeaders]: 'true' },
    guestPublic: true
  })

export const getGuestAcademyByDomainApi = (domain: string) =>
  api.get<GuestAcademy>(`${GUEST_EXAM_URL}/academies/by-domain/${encodeURIComponent(domain)}`, {
    headers: { [NoAcademyHeaders]: 'true' },
    guestPublic: true
  })

export const getGuestAcademyByIdApi = (id: number) =>
  api.get<GuestAcademy>(`${GUEST_EXAM_URL}/academies/${id}`, {
    headers: { [NoAcademyHeaders]: 'true' },
    guestPublic: true
  })

// `deviceKey` is only passed when this device already has one: with it a closed code refuses a device that has no
// attempt there (403 ExamCodeClosed); without it the BE answers as before. Never log it.
export const getGuestExamApi = (academy: GuestAcademy, code: string, deviceKey?: string) =>
  api.get<GuestExamInfo>(`${GUEST_EXAM_URL}/${encodeURIComponent(code)}`, {
    headers: deviceKey ? { ...academyHeaders(academy), 'X-Guest-Device-Key': deviceKey } : academyHeaders(academy),
    guestPublic: true
  })

export const startGuestExamApi = (academy: GuestAcademy, code: string, body: GuestStartRequest) =>
  api.post<GuestStartResponse>(`${GUEST_EXAM_URL}/${encodeURIComponent(code)}/start`, body, {
    headers: academyHeaders(academy),
    guestPublic: true,
    timeout: GUEST_REQUEST_TIMEOUT_MS
  })

export const resumeGuestExamApi = (academy: GuestAcademy, code: string, deviceKey: string) =>
  api.post<GuestResumeResponse>(
    `${GUEST_EXAM_URL}/${encodeURIComponent(code)}/resume`,
    { deviceKey },
    { headers: academyHeaders(academy), guestPublic: true, timeout: GUEST_REQUEST_TIMEOUT_MS }
  )

// Guest-token routes: the interceptor adds the guest token and academy header while the session is active.
export const joinGuestExamApi = (code: string) => api.post(`${EXAM_SESSION_URL}/${encodeURIComponent(code)}/join`, null, { timeout: GUEST_REQUEST_TIMEOUT_MS })

export const getGuestResultApi = (config?: { guestIgnoreUnauthorized?: boolean }) =>
  api.get<GuestResultResponse>(`${GUEST_EXAM_URL}/result`, { timeout: GUEST_REQUEST_TIMEOUT_MS, ...config })

/** Starts the next attempt. The token it is called with is revoked: replace it with the returned one. */
export const retakeGuestExamApi = () =>
  api.post<GuestRetakeResponse>(`${GUEST_EXAM_URL}/retake`, null, { timeout: GUEST_REQUEST_TIMEOUT_MS })

/** Chooses the attempt that counts for the score. */
export const selectGuestAttemptApi = (studentExamSessionId: number) =>
  api.post(`${GUEST_EXAM_URL}/select`, { studentExamSessionId }, { timeout: GUEST_REQUEST_TIMEOUT_MS })

/**
 * Leaving the result. The session is passed in because it is cleared right after this call (before the
 * interceptor runs); a 401 here only means the token is already gone, so it must not bounce the screen.
 */
export const endGuestExamApi = (session: GuestSession) =>
  api.post(`${GUEST_EXAM_URL}/end`, null, { guestSession: session, guestIgnoreUnauthorized: true })

/**
 * Re-sends locally backed-up answers. Bound to the given session with its own short timeout, so a slow reply
 * can neither hang the result screen nor, arriving late after the token is revoked, expire a newer session.
 */
export const flushGuestAnswersApi = (session: GuestSession, body: unknown) =>
  api.post(`${EXAM_SESSION_URL}/${session.code}/answer`, body, {
    guestSession: session,
    guestIgnoreUnauthorized: true,
    timeout: GUEST_BACKUP_FLUSH_TIMEOUT_MS,
    // Pinned to this attempt: if the teacher deleted it, the answers are refused instead of landing in another one.
    ...(session.studentExamSessionId ? { params: { studentExamSessionId: session.studentExamSessionId } } : {})
  })

/**
 * Delivers a guest's backed-up answers without a token (after an app kill, a 401, or after the exam ended, up to
 * 30 days): anonymous, proven by the device key + attempt id in the body. Own short timeout like the flush above.
 */
export const lateGuestAnswersApi = (target: GuestLateAnswersTarget, body: GuestLateAnswersRequest) =>
  api.post(`${GUEST_EXAM_URL}/${encodeURIComponent(target.code)}/late-answers`, body, {
    headers: getGuestAcademyHeaders(target.domain, target.isLearningSpace),
    guestPublic: true,
    timeout: GUEST_BACKUP_FLUSH_TIMEOUT_MS
  })
