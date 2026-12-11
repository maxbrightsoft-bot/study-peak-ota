// The storage keys live in the shared constants file; re-exported so existing imports keep working.
export { GUEST_SESSION_KEY, GUEST_ACADEMY_KEY, GUEST_DEVICE_KEY, GUEST_RESUME_KEY, GUEST_PENDING_END_KEY } from '@/utils/constants'
export const GUEST_CODE_LENGTH = 5
export const GUEST_ACADEMY_FIRST_PAGE = 1
export const GUEST_ACADEMY_PAGE_SIZE = 20
export const GUEST_ACADEMY_SEARCH_DEBOUNCE_MS = 300
export const GUEST_NEXT_STUDENT_SECONDS = 10
/** Longer after a failed retake, so the guest can read why and try again. */
export const GUEST_RETAKE_ERROR_SECONDS = 60
export const GUEST_WAIT_POLL_MS = 10000
/** Start and join time out, so a hung request ends with an error (and frees Back) instead of waiting forever. */
export const GUEST_REQUEST_TIMEOUT_MS = 20000
/** Consecutive transient join failures while waiting before the guest is sent back to the form. */
export const GUEST_WAIT_MAX_FAILURES = 3
/** ...and only once this long has passed since the last good reply, so a short network drop keeps the wait alive. */
export const GUEST_WAIT_FAIL_AFTER_MS = 30000
export const GUEST_RESULT_RETRY_MS = 2000
export const GUEST_RESULT_MAX_RETRIES = 15
/** `retake` / `select` while the last attempt's score is still being saved (409): wait and try again. */
export const GUEST_RETAKE_RETRY_MS = 2000
/** Plus a random wait up to this, so a whole class on one network doesn't retry at once. */
export const GUEST_RETAKE_JITTER_MS = 1000
export const GUEST_RETAKE_MAX_RETRIES = 10
export const GUEST_RETAKE_PENDING = 'GuestRetakePending'
export const GUEST_ATTEMPT_CLOSED = 'GuestAttemptClosed'
/** An untouched attempt chooser or retake confirm closes itself, so a shared tablet isn't left on one child's scores. */
export const GUEST_CHOOSER_IDLE_MS = 60000
/** The api client has no default timeout: cap how long re-sending the leftover answers may block the result screen. */
export const GUEST_BACKUP_FLUSH_TIMEOUT_MS = 5000
export const GUEST_FULL_NAME_MAX = 100
export const GUEST_SCHOOL_NAME_MAX = 200

/** Guest exam storage keys (answer recovery) — kept apart from the student `rc.`/`rb.` keys the offline sync replays. */
export const GUEST_RECOVER_PREFIX = 'grc'
export const GUEST_ROLLBACK_PREFIX = 'grb'

/** Stable BE error codes → i18n keys. */
export const GUEST_ERROR_KEYS: Record<string, string> = {
  InvalidExamCode: 'guest_code_invalid',
  InvalidFullName: 'full_name_is_required',
  InvalidGrade: 'student_grade_is_required',
  InvalidSchoolName: 'school_name_is_required',
  InvalidParentPhone: 'parent_phone_number_is_invalid',
  InvalidStudentPhone: 'phone_number_is_not_valid',
  ConsentRequired: 'guest_consent_required',
  // 409 from start: this child already finished or left this attempt.
  [GUEST_ATTEMPT_CLOSED]: 'guest_attempt_closed',
  [GUEST_RETAKE_PENDING]: 'guest_retake_pending',
  GuestRetakeNotAllowed: 'guest_retake_not_allowed',
  GuestSelectNotAllowed: 'guest_select_not_allowed',
  GuestAttemptNotFound: 'guest_select_not_allowed',
  // 403: the teacher's code limit has passed and this device has no attempt there.
  ExamCodeClosed: 'guest_code_closed'
}
