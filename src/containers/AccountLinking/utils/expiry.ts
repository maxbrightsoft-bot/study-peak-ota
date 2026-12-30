import moment from 'moment'

/** The backend sends UTC times with or without the trailing Z. Null when missing or not a date. */
export const parseUtcMs = (value?: string | null): number | null => {
  if (!value) return null
  const utc = value.endsWith('Z') || value.includes('+') ? value : `${value}Z`
  const parsed = moment.utc(utc)
  return parsed.isValid() ? parsed.valueOf() : null
}

const DEFAULT_LIFETIME_MS = 5 * 60 * 1000

/**
 * How long a code just received stays valid, for when the server clock is not known: measured from the reply's own
 * `Date` header (the backend may return an older code), else a full lifetime. Never compares with the device clock.
 */
export const getLifetimeMs = (expiredTime?: string | null, replyDate?: string | null): number => {
  const expiry = parseUtcMs(expiredTime)
  const sentAt = replyDate ? Date.parse(replyDate) : NaN
  return expiry === null || Number.isNaN(sentAt) ? DEFAULT_LIFETIME_MS : Math.max(0, expiry - sentAt)
}

/** Seconds left until `expiredTime`, 0 only once it has passed. `nowMs` must be the server time (getServerNow). */
export const getSecondsLeft = (expiredTime: string | null | undefined, nowMs: number): number | null => {
  const expiry = parseUtcMs(expiredTime)
  return expiry === null ? null : Math.max(0, Math.ceil((expiry - nowMs) / 1000))
}
