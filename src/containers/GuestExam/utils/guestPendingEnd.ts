import AsyncStorage from '@react-native-async-storage/async-storage'
import { decode as base64Decode } from 'base-64'
import { getHttpStatus } from '@/utils/helpers/answerBackup'
import { endGuestExamApi } from '../apiClients'
import { GUEST_PENDING_END_KEY } from '../configs/constants'
import { GuestSession } from './guestSession'

/** A guest `end` (revoke) that failed without a response. Holds the token: never log it or any entry. */
type PendingGuestEnd = Omit<GuestSession, 'backupScope'> & { expiresAt: number }

/** When the token's `exp` cannot be read, the entry is dropped this long after it was queued. */
const PENDING_END_FALLBACK_MS = 24 * 60 * 60 * 1000

/** Expiry (ms) of a guest JWT, from its `exp` claim; `now` + one day when it cannot be read. */
export const guestTokenExpiry = (token: string, now: number): number => {
  try {
    const payload = token.split('.')[1]
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const exp = (JSON.parse(base64Decode(padded)) as { exp?: unknown }).exp
    if (typeof exp === 'number' && exp > 0) return exp * 1000
  } catch {
    // Not a readable JWT.
  }
  return now + PENDING_END_FALLBACK_MS
}

/** After a retry: success, 401 (token already gone) and 404 (attempt gone) end it; anything else is retried. */
export const pendingEndAfterAttempt = (error: unknown): 'drop' | 'keep' => {
  if (error === undefined) return 'drop'
  const status = getHttpStatus(error)
  return status === 401 || status === 404 ? 'drop' : 'keep'
}

const load = async (): Promise<PendingGuestEnd[]> => {
  try {
    const parsed = JSON.parse((await AsyncStorage.getItem(GUEST_PENDING_END_KEY)) || '[]') as unknown
    return Array.isArray(parsed) ? (parsed as PendingGuestEnd[]) : []
  } catch {
    return []
  }
}

const save = async (entries: PendingGuestEnd[]) => {
  if (entries.length) await AsyncStorage.setItem(GUEST_PENDING_END_KEY, JSON.stringify(entries))
  else await AsyncStorage.removeItem(GUEST_PENDING_END_KEY)
}

/** Queues a revoke that could not reach the server, so the attempt does not stay open. Never throws. */
export const queueGuestEnd = async (session: GuestSession, now: number = Date.now()): Promise<void> => {
  try {
    const entries = await load()
    if (entries.some(entry => entry.token === session.token)) return
    entries.push({
      token: session.token,
      code: session.code,
      domain: session.domain,
      isLearningSpace: session.isLearningSpace,
      expiresAt: guestTokenExpiry(session.token, now)
    })
    await save(entries)
  } catch {
    // Without the queue the token simply expires on its own.
  }
}

let isDraining = false

/** Retries every queued revoke (app flusher). Never throws. */
export const drainGuestEnds = async (now: number = Date.now()): Promise<void> => {
  if (isDraining) return
  isDraining = true
  try {
    const entries = await load()
    if (!entries.length) return
    const kept: PendingGuestEnd[] = []
    for (const entry of entries) {
      if (entry.expiresAt <= now) continue
      let error: unknown
      try {
        await endGuestExamApi({ token: entry.token, code: entry.code, domain: entry.domain, isLearningSpace: entry.isLearningSpace })
      } catch (err) {
        error = err ?? new Error('end failed')
      }
      if (pendingEndAfterAttempt(error) === 'keep') kept.push(entry)
    }
    // Entries queued while this ran are kept too.
    const latest = await load()
    const handled = new Set(entries.map(entry => entry.token))
    await save([...kept, ...latest.filter(entry => !handled.has(entry.token))])
  } catch {
    // The next trigger tries again.
  } finally {
    isDraining = false
  }
}
