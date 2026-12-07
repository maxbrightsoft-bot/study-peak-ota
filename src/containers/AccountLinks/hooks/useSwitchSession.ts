import { useTranslation } from 'react-i18next'
import useAuthStore from '@/store/useAuthStore'
import { toast } from '@/utils/helpers'
import useLogin from '@/containers/Login/hooks/useLogin'
import { getInfo } from '@/containers/Login/apiClients/accountService'
import { setDataStorage } from '@/utils/storage'
import { ACCESS_TOKEN } from '@/utils/constants'
import { Role } from '@/utils/enums'
import { LoginResponse } from '@/utils/types/login'
import { disconnectSocket } from '@/services/socket'
import { beginSessionSwitch, endSessionSwitch } from '@/services/api/sessionGuard'
import { bumpSessionEpoch } from '@/services/auth/sessionEpoch'
import { apiRevokeToken } from '@/containers/Login/apiClients/authTokenService'

/** An axios error carries the request headers (the bearer token): log only its status or message. */
const logSafe = (error: unknown) =>
  (error as { response?: { status?: number } })?.response?.status ?? (error as Error)?.message

/** Session changes after a merge. */
const useSwitchSession = () => {
  const { t } = useTranslation()
  const { handleLogin } = useLogin()

  /**
   * MergeMeIntoOther: this account is closed and its tokens are revoked. Switch to the staying account's sign-in
   * the same way a login stores it (token, academy domain, learning space, user, redirect into the app).
   */
  const switchToLoginResponse = async (loginResponse: LoginResponse) => {
    // 401s from requests still sent with the revoked token must not log out while the switch runs.
    beginSessionSwitch()
    // A new session starts here: in-flight refreshes and requests of the closed account are dropped, not applied to it.
    bumpSessionEpoch()
    try {
      // Store the new token first: the interceptor then ignores 401s from requests still sent with the revoked one.
      await setDataStorage(ACCESS_TOKEN, loginResponse.token)
      const { pusher, channel, disconnectPusher } = useAuthStore.getState()
      try {
        // The live connection and its channels belong to the closed account; the layout reconnects for the new user.
        await disconnectPusher(pusher, channel)
      } catch (error) {
        console.warn('[AccountLinks] Pusher disconnect failed:', logSafe(error))
      }
      disconnectSocket()
      // Reset the per-user runtime state the same way logout does (storage keys stay: handleLogin rewrites them).
      useAuthStore.setState({
        academies: [],
        selectedAcademy: null,
        timers: [],
        alarm: null,
        activeTimerId: undefined,
        activeTimerSeconds: undefined
      })
      // No delayed logout from handleLogin (false): the catch below is the only logout path.
      // handleLogin reports its own failures instead of throwing. Its result, not the user id, tells whether the
      // switch happened: a reused account row keeps the same id.
      if (!(await handleLogin(async () => loginResponse, false))) throw new Error('SESSION_SWITCH_FAILED')
    } catch (error) {
      // The old session is already revoked server-side: sign out fully and ask to sign in again.
      console.warn('[AccountLinks] Switching the session failed:', logSafe(error))
      // The staying account's new refresh token may never have been stored, so logout can't revoke it: revoke it here.
      if (loginResponse.refreshToken) {
        apiRevokeToken(loginResponse.refreshToken, loginResponse.user?.academyDomain, loginResponse.user?.isLearningSpace)
          .catch(() => {})
      }
      // handleLogin already toasted its own error; logout dismisses the visible toast, so ours goes after it (one toast).
      try {
        await useAuthStore.getState().logout()
      } finally {
        toast.error(t('please_log_in_again'))
      }
    } finally {
      endSessionSwitch()
    }
  }

  /** MergeOtherIntoMe: the session stays, but the profile values may have changed. */
  const refreshUser = async () => {
    const { user, setUser } = useAuthStore.getState()
    if (!user) return
    try {
      const res = await getInfo(Role.Student, !!user.isLearningSpace)
      if (res.data) setUser({ ...user, ...res.data })
    } catch (error) {
      console.warn('[AccountLinks] Refreshing the user failed:', logSafe(error))
    }
  }

  return { switchToLoginResponse, refreshUser }
}

export default useSwitchSession
