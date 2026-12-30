import { ACCESS_TOKEN, REFRESH_TOKEN } from '@/utils/constants'
import { getDataStorage, removeDataStorage, setDataStorage } from '@/utils/storage'
import { apiRevokeToken } from '@/containers/Login/apiClients/authTokenService'
import { bumpSessionEpoch, getSessionEpoch } from '@/services/auth/sessionEpoch'
import { getLogoutCount, waitForPendingLogout } from '@/services/auth/logoutState'
import { recordTokenRotation } from '@/services/auth/tokenRotation'
import { UserResponse } from '@/utils/types'

export type ConvertedTokens = { token?: string | null; refreshToken?: string | null }

/** The convert finished after the session it ran for ended: its refresh token is stored nowhere, revoke it (best-effort). */
export const revokeConvertedTokens = ({ refreshToken }: ConvertedTokens, user: UserResponse | null) => {
  if (refreshToken) apiRevokeToken(refreshToken, user?.academyDomain, user?.isLearningSpace).catch(() => {})
}

/**
 * Stores the tokens a convert returned as a new session. Returns its epoch, or null when a logout overtook the write:
 * what was written is then removed again and the refresh token revoked.
 */
export const storeConvertedTokens = async (
  tokens: { token: string; refreshToken?: string | null },
  user: UserResponse | null
): Promise<number | null> => {
  const logoutsBefore = getLogoutCount()
  const epoch = bumpSessionEpoch()
  const writes: [string, string | null][] = [
    [ACCESS_TOKEN, tokens.token],
    [REFRESH_TOKEN, tokens.refreshToken || null]
  ]
  for (let i = 0; i < writes.length; i++) {
    const [key, value] = writes[i]
    if (value) await setDataStorage(key, value)
    else await removeDataStorage(key)
    if (getSessionEpoch() === epoch) continue
    await waitForPendingLogout()
    if (getLogoutCount() !== logoutsBefore) {
      // Only what still holds this convert's value: the user may already have signed in again.
      for (const [writtenKey, written] of writes.slice(0, i + 1)) {
        if (written && (await getDataStorage(writtenKey)) === written) await removeDataStorage(writtenKey)
      }
    }
    revokeConvertedTokens(tokens, user)
    return null
  }
  if (tokens.refreshToken) {
    recordTokenRotation({ accessToken: tokens.token, refreshToken: tokens.refreshToken, replacedRefreshToken: null })
  }
  return epoch
}
