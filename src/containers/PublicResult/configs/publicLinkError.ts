import type { PublicResultGoneBody } from './type'

export type PublicLinkError =
  | { kind: 'notFound' }
  | { kind: 'revoked'; academyName?: string; revokedAt?: string | null }
  | { kind: 'expired'; academyName?: string; expiredAt?: string | null }
  | { kind: 'rateLimited' }
  | { kind: 'network' }

interface ErrorLike {
  response?: { status?: number; data?: unknown }
}

/** Maps a failed public call to a typed error. Never reads or returns the request URL. */
export const toPublicLinkError = (error: unknown): PublicLinkError => {
  const response = (error as ErrorLike | null | undefined)?.response
  const status = response?.status
  if (status === 404) return { kind: 'notFound' }
  if (status === 429) return { kind: 'rateLimited' }
  if (status === 410) {
    const body = (response?.data ?? {}) as Partial<PublicResultGoneBody>
    if (body.reason === 'expired') {
      return { kind: 'expired', academyName: body.academyName, expiredAt: body.expiredAt }
    }
    return { kind: 'revoked', academyName: body.academyName, revokedAt: body.revokedAt }
  }
  return { kind: 'network' }
}
