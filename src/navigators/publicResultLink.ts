export interface PublicResultLink {
  domain: string
  token: string
}

const PUBLIC_RESULT_PATH = /^\/?r\/([^/?#]+)\/([^/?#]+)/

/** Parses `/r/{domain}/{token}`; the token is returned as-is and must never be logged. */
export const parsePublicResultPath = (path: string): PublicResultLink | null => {
  const match = PUBLIC_RESULT_PATH.exec(path || '')
  if (!match) return null
  try {
    return { domain: decodeURIComponent(match[1]), token: match[2] }
  } catch {
    return null
  }
}
