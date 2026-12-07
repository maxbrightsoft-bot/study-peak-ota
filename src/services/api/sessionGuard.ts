/** True for a relative url or one under our own API base; any other host must never get the guest token. */
export const isOwnApiUrl = (url: string | undefined, baseUrl: string) => {
  if (!url) return false
  if (!/^([a-z][a-z0-9+.-]*:)?\/\//i.test(url)) return true
  if (!baseUrl || !url.startsWith(baseUrl)) return false
  if (baseUrl.endsWith('/')) return true
  return ['/', '?', '#', undefined].includes(url[baseUrl.length])
}

let switchDepth = 0
/**
 * While an account switch is running, a 401 from an in-flight request must not log the new session out.
 * Nestable: the merge verify and the switch itself each begin/end; only the outermost end turns it off.
 */
export const beginSessionSwitch = () => { switchDepth += 1 }
export const endSessionSwitch = () => { switchDepth = Math.max(0, switchDepth - 1) }
export const isSessionSwitching = () => switchDepth > 0

/**
 * A guest 401 only ends the guest session when the failed request carried the token that is active now.
 * A late reply to a request sent with an earlier child's (revoked) token must not clear the next child's session.
 */
export const shouldExpireGuestOn401 = (sentAuthHeader: unknown, currentToken: string | null | undefined) => {
  if (typeof sentAuthHeader !== 'string' || !sentAuthHeader || !currentToken) return false
  return sentAuthHeader === `Bearer ${currentToken}`
}
