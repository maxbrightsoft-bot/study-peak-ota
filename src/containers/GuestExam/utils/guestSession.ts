import AsyncStorage from '@react-native-async-storage/async-storage'
import { AcademyHeaders, NoAcademyHeaders } from '@/utils/constants'
import { isPendingBackup, parseBackup } from '@/utils/helpers/answerBackup'
import { GUEST_RECOVER_PREFIX, GUEST_ROLLBACK_PREFIX, GUEST_SESSION_KEY } from '../configs/constants'

/**
 * A guest's exam session on this device. Kept in memory (read synchronously by the axios
 * interceptor); the session itself is not persisted. It is dropped when the guest leaves the result,
 * before every new code check / start, and whenever the login screen gets focus.
 * One exception writes the token to disk: a guest `end` (revoke) that got no response (offline Back) is
 * queued in AsyncStorage under GUEST_PENDING_END_KEY (guestPendingEnd.ts) with the code and academy, and
 * removed after the app flusher's retry succeeds or gets 401/404, or at the token's expiry.
 * Never log it: it holds the guest token.
 */
export type GuestSession = {
  token: string
  code: string
  /** Academy domain; empty for Study Space. */
  domain: string
  isLearningSpace: boolean
  /** Names this child's local answer backups (`grc.`/`grb.<backupScope>`); see guestBackupScope. */
  backupScope?: string
  /** The attempt this token answers for. Unknown until the questions (or the result) load; see rememberGuestAttempt. */
  studentExamSessionId?: number
}

/** FNV-1a 32-bit: a short, stable, non-reversible tag (not a security hash; it only keys local storage). */
const fnv1a = (text: string): string => {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

/** Server GuestRules.GuestKey name: NFC, trimmed, inner whitespace collapsed, upper-cased. */
const nfc = (text: string): string => (typeof text.normalize === 'function' ? text.normalize('NFC') : text)
const guestKeyName = (fullName: string): string => nfc(fullName).trim().replace(/\s+/g, ' ').toUpperCase()

/**
 * The guest's identity on this device, exactly as the server dedupes it (exam, name, parent phone): two
 * children on one code get different backups, the same child re-entering keeps theirs however they type the
 * name. Holds no PII in clear.
 */
export const guestBackupScope = (code: string, fullName: string, parentPhone: string): string =>
  `${code}.${fnv1a(`${guestKeyName(fullName)}|${parentPhone.replace(/\D/g, '')}`)}`

/**
 * A later attempt keeps its answers apart from the earlier ones' (`<scope>#2`): an earlier attempt's unsent backup must
 * never be restored into, or sent for, this one. `#` cannot be in a code or a scope's hash. Attempt 1, or an older
 * server that sends no number, keeps the scope as it is.
 */
export const guestAttemptScope = (scope: string, attemptNumber?: number): string =>
  attemptNumber && attemptNumber > 1 ? `${scope.split('#')[0]}#${attemptNumber}` : scope

/** The local backup keys of a session: its own scope, or the bare code for a session without one. */
export const guestBackupKeys = (session: Pick<GuestSession, 'code' | 'backupScope'>) => {
  const scope = session.backupScope || session.code
  return { recoverKey: `${GUEST_RECOVER_PREFIX}.${scope}`, rollbackKey: `${GUEST_ROLLBACK_PREFIX}.${scope}` }
}

let currentSession: GuestSession | undefined
// Set by useServerTime while it is mounted: syncs the server clock, which needs a tenant (here the guest's academy).
let sessionSavedListener: (() => void) | undefined

export const getGuestSession = (): GuestSession | undefined => currentSession

/** Called after every saved guest session (one listener; undefined removes it). Kept here to avoid an import cycle. */
export const onGuestSessionSaved = (listener: (() => void) | undefined): void => {
  sessionSavedListener = listener
}

/** Memory only (except the offline revoke queue, see GuestSession). After an app kill the resume pointer + `POST resume` issue a new one. */
export const setGuestSession = (session: GuestSession): void => {
  currentSession = session
  sessionSavedListener?.()
}

/** Notes the live session's attempt. `token`: the session it was loaded for, so a late response never marks a newer attempt. */
export const rememberGuestAttempt = (token: string, studentExamSessionId: number): void => {
  if (currentSession?.token === token) currentSession = { ...currentSession, studentExamSessionId }
}

const scopeOf = (key: string) => key.slice(key.indexOf('.') + 1)

/**
 * The guest keys clearGuestSession drops. A scope (`grc.`/`grb.<scope>`) whose backup still holds undelivered
 * answers is never dropped (it is the only copy; the app flusher delivers it with the device key), nor is
 * `keepScope`. Delivered, empty, rejected and 30-day-old backups are swept with their rollback.
 */
export const guestKeysToDrop = (entries: readonly (readonly [string, string | null])[], now: number, keepScope?: string): string[] => {
  const recoverPrefix = `${GUEST_RECOVER_PREFIX}.`
  const rollbackPrefix = `${GUEST_ROLLBACK_PREFIX}.`
  const keptScopes = new Set<string>(keepScope ? [keepScope] : [])
  entries.forEach(([key, raw]) => {
    if (key.startsWith(recoverPrefix) && isPendingBackup(parseBackup(raw), now)) keptScopes.add(scopeOf(key))
  })
  return entries
    .map(([key]) => key)
    .filter(key => {
      if (key === GUEST_SESSION_KEY) return true
      if (!key.startsWith(recoverPrefix) && !key.startsWith(rollbackPrefix)) return false
      return !keptScopes.has(scopeOf(key))
    })
}

/**
 * Drops the session and the guest's local answer backups that may go (see guestKeysToDrop): on a shared tablet
 * the next child may take the same code, and never gets another child's answers (each child has its own scope,
 * and a kept backup is only ever sent for its own attempt). `keepScope`: the attempt this device can still resume.
 */
export const clearGuestSession = async (options?: { keepScope?: string }) => {
  currentSession = undefined
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter(
      key => key === GUEST_SESSION_KEY || key.startsWith(`${GUEST_RECOVER_PREFIX}.`) || key.startsWith(`${GUEST_ROLLBACK_PREFIX}.`)
    )
    if (!keys.length) return
    const entries = await AsyncStorage.multiGet(keys)
    const drop = guestKeysToDrop(entries, Date.now(), options?.keepScope)
    if (drop.length) await AsyncStorage.multiRemove(drop)
  } catch {
    // Nothing else to drop.
  }
}

/** Older builds persisted the guest token under this key; sweep it once at app start. Never throws. */
export const removeLegacyGuestSession = async (): Promise<void> => {
  try {
    await AsyncStorage.removeItem(GUEST_SESSION_KEY)
  } catch {
    // Nothing to sweep.
  }
}

/** The tenant headers of the guest's academy: `Academy-Headers`, or `Accept-No-Academy` for Study Space. */
export const getGuestAcademyHeaders = (domain: string, isLearningSpace: boolean): Record<string, string> =>
  isLearningSpace || !domain ? { [NoAcademyHeaders]: 'true' } : { [AcademyHeaders]: domain }

const GUEST_TOKEN_EXAM_ACTIONS = ['info', 'join', 'questions', 'answer', 'finish', 'student-pause-resume']

const getRequestPath = (url?: string) => {
  const withoutQuery = (url || '').split('?')[0].split('#')[0]
  const apiIndex = withoutQuery.toLowerCase().indexOf('/api/')
  return apiIndex >= 0 ? withoutQuery.slice(apiIndex) : withoutQuery
}

/**
 * True for the public routes a guest calls with only the guest's academy headers and no token
 * at all: the server clock (`GET /api/auth/time`), which answers 400 without a tenant header.
 */
export const isGuestAcademyOnlyRoute = (url: string | undefined) => {
  const segments = getRequestPath(url).split('/').filter(Boolean)
  return (
    segments.length === 3 &&
    segments[0].toLowerCase() === 'api' &&
    segments[1].toLowerCase() === 'auth' &&
    segments[2].toLowerCase() === 'time'
  )
}

/**
 * True for the routes a guest token may call (see the P2 contract): the guest result / end / retake / select routes,
 * the Pusher auth route, and the exam routes of the guest's own code (exact case). Everything else
 * — status, results, restart, any non-exam route — never gets the guest token.
 */
export const isGuestTokenRoute = (url: string | undefined, code: string) => {
  const segments = getRequestPath(url).split('/').filter(Boolean)
  if (segments.length < 3 || segments[0].toLowerCase() !== 'api') return false
  const area = segments[1].toLowerCase()

  if (area === 'guest-exams') return segments.length === 3 && ['result', 'end', 'retake', 'select'].includes(segments[2].toLowerCase())
  if (area === 'auth') return segments.length === 3 && segments[2].toLowerCase() === 'pusher'
  if (area === 'examsession' && segments.length === 4) {
    let pathCode = segments[2]
    try {
      pathCode = decodeURIComponent(pathCode)
    } catch {
      return false
    }
    return pathCode === code && GUEST_TOKEN_EXAM_ACTIONS.includes(segments[3].toLowerCase())
  }
  return false
}
