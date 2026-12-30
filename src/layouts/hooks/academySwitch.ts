import { switchAcademy } from '@/layouts/apiClients/academyServices'
import { apiRevokeToken } from '@/containers/Login/apiClients/authTokenService'
import useAuthStore from '@/store/useAuthStore'
import { bumpSessionEpoch, getSessionEpoch } from '@/services/auth/sessionEpoch'
import { getCurrentRole, getRefreshToken } from '@/utils/helpers'
import { getDataStorage, removeDataStorage, setDataStorage } from '@/utils/storage'
import { ACADEMY_DOMAIN, ACCESS_TOKEN, LEARNING_SPACE, REFRESH_TOKEN } from '@/utils/constants'
import { waitForPendingTokenRefresh } from '@/services/api/apiClient'
import { beginSessionSwitch, endSessionSwitch } from '@/services/api/sessionGuard'
import { beginAcademySwitch, endAcademySwitch, isAcademySwitchInFlight } from '@/services/auth/academySwitchState'
import {
  getLastTokenRotation,
  getTokenRotations,
  getTokenRotationsOfEpoch,
  clearTokenRotationBefore,
  type RotatedTokens
} from '@/services/auth/tokenRotation'
import { getLogoutCount, waitForPendingLogout } from '@/services/auth/logoutState'
import { Role } from '@/utils/enums'
import type { AcademyResponse, LoginAccessTokenRequest, UserResponse } from '@/utils/types'
import type { ParentLinkResponse } from '@/containers/AccountLinking/apiClients'

export type AcademySwitchRequest = {
  isLearningSpace: boolean
  selectedAcademy?: AcademyResponse
  targetRole?: Role
  targetChild?: Pick<ParentLinkResponse, 'studentSuperId'> | null
  redirectUrl?: string
  skipRedirect?: boolean
}

export type AcademySwitchDeps = {
  handleLoginAccessToken: (
    data: LoginAccessTokenRequest,
    isLearningSpace?: boolean,
    domain?: string,
    isLogout?: boolean,
    redirectUrlProps?: string,
    skipRedirect?: boolean,
    opts?: { isCurrent?: () => boolean }
  ) => Promise<boolean>
  onError: (error: unknown) => void
}

/** The header's academy switch (`headerProps.handleSwitchAcademy`); resolves true when the new session is in place. */
export type HandleSwitchAcademy = (
  isLearningSpace: boolean,
  selectedAcademy?: AcademyResponse,
  isLoading?: boolean,
  targetRole?: Role,
  targetChild?: Pick<ParentLinkResponse, 'studentSuperId'> | null,
  redirectUrlProp?: string,
  skipRedirect?: boolean
) => Promise<boolean>

export const revokeStaleRefreshTokenAfterSwitch = async (
  oldRefreshToken: string | null,
  prevDomain?: string,
  prevIsLearningSpace?: boolean
) => {
  if (!oldRefreshToken) return
  const currentRefreshToken = await getRefreshToken().catch(() => null)
  if (currentRefreshToken === oldRefreshToken) return
  apiRevokeToken(oldRefreshToken, prevDomain, prevIsLearningSpace).catch(() => {})
}

/**
 * Revokes the refresh tokens that rotations of the previous session stored during this switch (its own 401, or a
 * refresh the login waited for) and that the new session replaced. Rotations are per epoch, so only this switch's,
 * plus the bootstrap chains (no replaced token) of the epoch the switch left and of this switch before its login.
 */
const revokeRotatedPreviousSessionTokens = async (
  oldRefreshToken: string | null,
  snapshotRefreshToken: string | null,
  previousSession: { epochRotations: RotatedTokens[]; beforeLogin: RotatedTokens[]; switchRotations: RotatedTokens[] },
  prevDomain?: string,
  prevIsLearningSpace?: boolean
) => {
  // This switch's epoch: read by epoch, since a logout that overtook the switch has bumped it since.
  const rotations = previousSession.switchRotations
  // Bootstraps of the previous session: a refresh token stored where it had none. Those of the new session (after
  // its login) are not in `beforeLogin`.
  const bootstrapStarts = [...previousSession.epochRotations, ...previousSession.beforeLogin]
    .filter((item) => item.replacedRefreshToken === null)
    .map((item) => item.refreshToken)
  // The chains of the previous session: those starting from a token it held, or from the start of a chain that
  // stored one (a rotation may have landed before the switch read the old token).
  const chainStarts = new Set(
    [oldRefreshToken, snapshotRefreshToken, ...bootstrapStarts].filter((token): token is string => !!token)
  )
  rotations.forEach((item) => {
    if (item.replacedRefreshToken && chainStarts.has(item.refreshToken)) chainStarts.add(item.replacedRefreshToken)
  })
  const isChainOf = (starts: { has: (token: string) => boolean }) => (item: RotatedTokens) =>
    item.replacedRefreshToken !== null && starts.has(item.replacedRefreshToken)
  const rotated = new Set([
    ...rotations.filter(isChainOf(chainStarts)).map((item) => item.refreshToken),
    // Of the epoch the switch left, only the bootstrap chains: any other chain ended in oldRefreshToken.
    ...previousSession.epochRotations.filter(isChainOf(new Set(bootstrapStarts))).map((item) => item.refreshToken),
    ...bootstrapStarts
  ])
  if (snapshotRefreshToken) rotated.add(snapshotRefreshToken)
  // oldRefreshToken is revoked by revokeStaleRefreshTokenAfterSwitch.
  if (oldRefreshToken) rotated.delete(oldRefreshToken)
  if (!rotated.size) return
  const currentRefreshToken = await getRefreshToken().catch(() => null)
  rotated.forEach((token) => {
    if (token === currentRefreshToken) return
    apiRevokeToken(token, prevDomain, prevIsLearningSpace).catch(() => {})
  })
}

/** True from a switch's epoch bump until performAcademySwitch returns (background recovery waits it out). */
export { isAcademySwitchInFlight } from '@/services/auth/academySwitchState'

/** Only the latest switch may roll back: an older one failing late must not undo a newer switch. */
let switchSeq = 0

type StoredSession = Record<string, string | null>

const restoreStorage = async (key: string, value: string | null) => {
  if (value) await setDataStorage(key, value)
  else await removeDataStorage(key)
}

export const performAcademySwitch = async (
  request: AcademySwitchRequest,
  deps: AcademySwitchDeps
): Promise<boolean> => {
  const seq = ++switchSeq
  // Counted before the waits: a logout during them (even one followed by a sign-in as someone else) ends this switch.
  const logoutsBefore = getLogoutCount()
  // A token refresh in flight belongs to the current session: let it store its rotated tokens first. Bumping
  // under it would make it revoke them (A0 stays stored, already used) and join this switch's own 401 to it.
  await waitForPendingTokenRefresh()
  // A logout already running owns the session: let it clear storage before deciding there is anything to switch.
  await waitForPendingLogout()
  // A newer switch, a logout during the waits, or nobody signed in (the drained refresh logged out, or a logout was
  // already running): no session of this switch's to switch from. Checked before the bump, so nothing has changed.
  if (seq !== switchSeq || getLogoutCount() !== logoutsBefore || !useAuthStore.getState().user) return false
  // A switch starts a new session: refreshes still in flight from the old academy or child must not write back.
  // Bumped before any other await, so the setUserCustom run by this switch's own login captures the new epoch.
  const epoch = bumpSessionEpoch()
  beginAcademySwitch()
  try {
    return await runAcademySwitch(request, deps, seq, epoch, logoutsBefore)
  } finally {
    endAcademySwitch()
    clearRotationsAfterOvertakingLogout(seq, epoch, logoutsBefore)
  }
}

/**
 * A logout that overtook a switch leaves the rotation history to it (it revokes from it): once that switch is done,
 * and no newer one runs, the history of its epoch and before is dropped. A session signed in since keeps its own.
 */
const clearRotationsAfterOvertakingLogout = (seq: number, epoch: number, logoutsBefore: number) => {
  if (getLogoutCount() !== logoutsBefore && seq === switchSeq && !isAcademySwitchInFlight()) {
    clearTokenRotationBefore(epoch + 1)
  }
}

const runAcademySwitch = async (
  request: AcademySwitchRequest,
  deps: AcademySwitchDeps,
  seq: number,
  epoch: number,
  logoutsBefore: number
): Promise<boolean> => {
  const { isLearningSpace, selectedAcademy, targetRole, targetChild, redirectUrl, skipRedirect } = request
  // A logout, account switch or newer academy switch while this awaits owns the state from then on.
  const isCurrentSwitch = () => seq === switchSeq && getSessionEpoch() === epoch
  const user = useAuthStore.getState().user
  const previousStudentSuperId = useAuthStore.getState().selectedStudentSuperId
  const nextStudentSuperId = targetChild?.studentSuperId || null
  let storedSession: StoredSession | null = null
  // A token refresh that rotates the current session during the switch replaces the snapshot tokens (the old
  // refresh token is revoked); the rotation is taken right before the login, so up to there it can only be of the
  // session the user is still in.
  let loginStarted = false
  let rotationBeforeLogin: RotatedTokens | null = null
  const rollback = async () => {
    if (!isCurrentSwitch()) return
    useAuthStore.getState().setSelectedStudentSuperId(previousStudentSuperId)
    // A failed login may have stored the new tokens and then cleared the academy: put back the session the user is still in.
    if (!storedSession) return
    let previousTokens = { [ACCESS_TOKEN]: storedSession[ACCESS_TOKEN], [REFRESH_TOKEN]: storedSession[REFRESH_TOKEN] }
    // Rotations are kept per epoch and the epoch was bumped right before this switch: any rotation is a new one.
    const preLoginRotation = loginStarted ? rotationBeforeLogin : getLastTokenRotation()
    if (preLoginRotation) {
      previousTokens = { [ACCESS_TOKEN]: preLoginRotation.accessToken, [REFRESH_TOKEN]: preLoginRotation.refreshToken }
    }
    // The refresh token the previous session's rotation chain started from (a rotation reports its chain's first).
    const previousChainStart = preLoginRotation
      ? preLoginRotation.replacedRefreshToken ?? preLoginRotation.refreshToken
      : previousTokens[REFRESH_TOKEN]
    // A rotation while the login ran: of the previous session only if it replaced that session's refresh token.
    // Otherwise it rotated the failed switch's own tokens: those are restored over and revoked like any other. The
    // newest of the previous session's, even when one of the failed switch's tokens rotated after it.
    const rotations = getTokenRotations()
    const latestRotation = rotations
      .slice(preLoginRotation ? rotations.indexOf(preLoginRotation) + 1 : 0)
      .filter((item) => item.replacedRefreshToken !== null && item.replacedRefreshToken === previousChainStart)
      .pop()
    if (latestRotation) {
      previousTokens = { [ACCESS_TOKEN]: latestRotation.accessToken, [REFRESH_TOKEN]: latestRotation.refreshToken }
    }
    const storedRefreshToken = await getDataStorage(REFRESH_TOKEN)
    // Still the session the user is in (nothing written, or a refresh rotated it): leave the tokens alone.
    const isFailedSwitchToken = storedRefreshToken !== previousTokens[REFRESH_TOKEN]
    const restore: [string, string | null][] = [
      ...(isFailedSwitchToken
        ? ([
            [ACCESS_TOKEN, previousTokens[ACCESS_TOKEN]],
            [REFRESH_TOKEN, previousTokens[REFRESH_TOKEN]]
          ] as [string, string | null][])
        : []),
      [ACADEMY_DOMAIN, storedSession[ACADEMY_DOMAIN]],
      [LEARNING_SPACE, storedSession[LEARNING_SPACE]]
    ]
    for (const [key, value] of restore) {
      // A logout, account switch or newer switch during the rollback owns the storage from then on.
      if (!isCurrentSwitch()) return
      await restoreStorage(key, value)
    }
    // The failed switch's new refresh token is no longer stored anywhere: revoke it (best-effort).
    if (isFailedSwitchToken && storedRefreshToken && storedRefreshToken !== storedSession[REFRESH_TOKEN]) {
      apiRevokeToken(storedRefreshToken, selectedAcademy?.domain, isLearningSpace).catch(() => {})
    }
  }

  // Demo Mode: chỉ cập nhật store, không gọi API thật
  const demoMode = await getDataStorage('DEMO_MODE')
  if (demoMode === 'true') {
    useAuthStore.getState().setSelectedStudentSuperId(nextStudentSuperId)
    if (selectedAcademy) {
      await setDataStorage(ACADEMY_DOMAIN, selectedAcademy.domain)
      await removeDataStorage(LEARNING_SPACE)
      useAuthStore.getState().setUser({ ...user, academyDomain: selectedAcademy.domain, isLearningSpace: false } as UserResponse)
      useAuthStore.getState().setSelectAcademy(selectedAcademy)
    } else {
      // "My study space" - xóa academyDomain → Footer hiển thị 3 tab
      await removeDataStorage(ACADEMY_DOMAIN)
      await setDataStorage(LEARNING_SPACE, 'true')
      useAuthStore.getState().setUser({ ...user, academyDomain: '', isLearningSpace } as UserResponse)
      useAuthStore.getState().setSelectAcademy(null)
    }
    return true
  }

  // Set once the academy switch succeeded: from then on 401s of requests sent with the previous session's token
  // neither refresh nor log out (the login below stores the new session itself).
  let sessionSwitchBegun = false
  try {
    const prevDomain = user?.academyDomain
    const prevIsLearningSpace = user?.isLearningSpace
    const oldRefreshToken = await getRefreshToken().catch(() => null)
    storedSession = {
      [ACCESS_TOKEN]: await getDataStorage(ACCESS_TOKEN),
      [REFRESH_TOKEN]: await getDataStorage(REFRESH_TOKEN),
      [ACADEMY_DOMAIN]: await getDataStorage(ACADEMY_DOMAIN),
      [LEARNING_SPACE]: await getDataStorage(LEARNING_SPACE)
    }
    const academyId = selectedAcademy ? selectedAcademy.id : 0
    const userRole = targetRole
      ? targetRole
      : selectedAcademy?.domain
      ? getCurrentRole(user?.roles || [])
      : Role.Student

    const res = await switchAcademy(academyId, userRole, isLearningSpace)
    if (!isCurrentSwitch()) return false
    beginSessionSwitch()
    sessionSwitchBegun = true
    const requestBody: LoginAccessTokenRequest = {
      accessToken: res.data.accessToken,
      email: user?.email || '',
      role: userRole,
      isMobile: true
    }

    // setUserCustom (inside the login) picks the parent's child from selectedStudentSuperId, so the new
    // child is set only once the academy switch succeeded, and is put back if the login fails.
    useAuthStore.getState().setSelectedStudentSuperId(nextStudentSuperId)
    rotationBeforeLogin = getLastTokenRotation()
    const rotationsBeforeLogin = getTokenRotations()
    const previousSessionRotations = () => ({
      epochRotations: getTokenRotationsOfEpoch(epoch - 1),
      beforeLogin: rotationsBeforeLogin,
      switchRotations: getTokenRotationsOfEpoch(epoch)
    })
    loginStarted = true
    const isLoggedIn = await deps.handleLoginAccessToken(
      requestBody,
      isLearningSpace,
      selectedAcademy?.domain,
      false,
      redirectUrl,
      skipRedirect,
      // A logout or newer switch during the login: the login revokes its new refresh token and stores nothing.
      { isCurrent: isCurrentSwitch }
    )
    // A newer switch, logout or account switch took over while this logged in: it owns the session now.
    if (!isCurrentSwitch()) {
      // A logout revokes the refresh token it found stored, which may already have been this login's: the previous
      // session's tokens are then stored nowhere and still live. Revoked once the logout is done (best-effort).
      // The refreshes of the previous session during this switch (e.g. one the login waited for) count too.
      await waitForPendingLogout()
      // A logout overtook it: counted (the user may already have signed in again), or nobody is signed in.
      if (getLogoutCount() !== logoutsBefore || !useAuthStore.getState().user) {
        await revokeStaleRefreshTokenAfterSwitch(oldRefreshToken, prevDomain, prevIsLearningSpace)
        await revokeRotatedPreviousSessionTokens(
          oldRefreshToken,
          storedSession[REFRESH_TOKEN],
          previousSessionRotations(),
          prevDomain,
          prevIsLearningSpace
        )
      }
      return false
    }
    if (!isLoggedIn) {
      // handleLogin has already shown the error.
      await rollback()
      return false
    }

    await revokeStaleRefreshTokenAfterSwitch(oldRefreshToken, prevDomain, prevIsLearningSpace)
    await revokeRotatedPreviousSessionTokens(
      oldRefreshToken,
      storedSession[REFRESH_TOKEN],
      previousSessionRotations(),
      prevDomain,
      prevIsLearningSpace
    )
    useAuthStore.getState().setSelectAcademy(selectedAcademy)
    return true
  } catch (error) {
    await rollback().catch(() => {})
    deps.onError(error)
    return false
  } finally {
    if (sessionSwitchBegun) endSessionSwitch()
  }
}

/** Where the replacing login stores its session: its refresh token is revoked there if the login fails half-way. */
export type SessionReplacementTarget = { domain?: string; isLearningSpace: boolean }

/**
 * Replaces the current session with a login run outside the header switch (an academy invitation accept), with the
 * switch's guarantees: the pending refresh is drained first, the epoch bumped, 401s bracketed while the login runs,
 * the four session keys put back if it fails, the previous refresh token revoked once it succeeded, and a logout or
 * newer switch that overtakes it owns the session from then on. `login` gets `isCurrent` for handleLoginAccessToken.
 * Resolves true when the new session is in place; rethrows what `login` throws (after putting the session back).
 */
export const runSessionReplacement = async (
  login: (isCurrent: () => boolean) => Promise<boolean>,
  target: SessionReplacementTarget
): Promise<boolean> => {
  const seq = ++switchSeq
  // Signed out is a valid start (an invite accepted from the login screen); signed out *by* a logout is not.
  const hadUser = !!useAuthStore.getState().user
  const logoutsBefore = getLogoutCount()
  await waitForPendingTokenRefresh()
  // A logout already running owns the session: let it clear storage first, then stop if it ended this one.
  await waitForPendingLogout()
  if (hadUser && !useAuthStore.getState().user) return false
  // A newer switch or a logout during the waits: this accept belongs to a session that is gone.
  if (seq !== switchSeq || getLogoutCount() !== logoutsBefore) return false
  const epoch = bumpSessionEpoch()
  beginAcademySwitch()
  const isCurrent = () => seq === switchSeq && getSessionEpoch() === epoch
  const user = useAuthStore.getState().user
  const prevDomain = user?.academyDomain
  const prevIsLearningSpace = user?.isLearningSpace
  let storedSession: StoredSession | null = null
  let oldRefreshToken: string | null = null
  let sessionSwitchBegun = false
  const putBack = async (session: StoredSession) => {
    if (!isCurrent()) return
    // A refresh of the previous session while the login ran rotated its tokens: the newest of that chain is live.
    // Its chain starts at the token read first (oldRefreshToken) when a refresh stored R0' between the two reads.
    const previousRefreshToken = session[REFRESH_TOKEN]
    const previousChainStarts = [previousRefreshToken, oldRefreshToken].filter((token): token is string => !!token)
    const rotation = getTokenRotationsOfEpoch(epoch)
      .filter((item) => item.replacedRefreshToken !== null && previousChainStarts.includes(item.replacedRefreshToken))
      .pop()
    const previousTokens = rotation
      ? { access: rotation.accessToken ?? session[ACCESS_TOKEN], refresh: rotation.refreshToken }
      : { access: session[ACCESS_TOKEN], refresh: previousRefreshToken }
    const storedRefreshToken = await getDataStorage(REFRESH_TOKEN)
    const restore: [string, string | null][] = [
      [ACCESS_TOKEN, previousTokens.access],
      [REFRESH_TOKEN, previousTokens.refresh],
      [ACADEMY_DOMAIN, session[ACADEMY_DOMAIN]],
      [LEARNING_SPACE, session[LEARNING_SPACE]]
    ]
    for (const [key, value] of restore) {
      // A logout or newer switch during the put-back owns the storage from then on.
      if (!isCurrent()) return
      await restoreStorage(key, value)
    }
    // The failed login's refresh token is no longer stored anywhere: revoke it (best-effort).
    const isPreviousSessionToken =
      storedRefreshToken === previousTokens.refresh || previousChainStarts.includes(storedRefreshToken ?? '')
    if (storedRefreshToken && !isPreviousSessionToken) {
      apiRevokeToken(storedRefreshToken, target.domain, target.isLearningSpace).catch(() => {})
    }
  }
  try {
    oldRefreshToken = await getRefreshToken().catch(() => null)
    const session: StoredSession = {
      [ACCESS_TOKEN]: await getDataStorage(ACCESS_TOKEN),
      [REFRESH_TOKEN]: await getDataStorage(REFRESH_TOKEN),
      [ACADEMY_DOMAIN]: await getDataStorage(ACADEMY_DOMAIN),
      [LEARNING_SPACE]: await getDataStorage(LEARNING_SPACE)
    }
    storedSession = session
    if (!isCurrent()) return false
    beginSessionSwitch()
    sessionSwitchBegun = true
    const rotationsBeforeLogin = getTokenRotations()
    const revokePreviousSession = async () => {
      await revokeStaleRefreshTokenAfterSwitch(oldRefreshToken, prevDomain, prevIsLearningSpace)
      await revokeRotatedPreviousSessionTokens(
        oldRefreshToken,
        session[REFRESH_TOKEN],
        {
          epochRotations: getTokenRotationsOfEpoch(epoch - 1),
          beforeLogin: rotationsBeforeLogin,
          switchRotations: getTokenRotationsOfEpoch(epoch)
        },
        prevDomain,
        prevIsLearningSpace
      )
    }
    const isLoggedIn = await login(isCurrent)
    if (!isCurrent()) {
      // Overtaken by a logout: it may have revoked this login's token instead of the previous session's.
      await waitForPendingLogout()
      // A logout overtook it: counted (the user may already have signed in again), or nobody is signed in.
      if (getLogoutCount() !== logoutsBefore || !useAuthStore.getState().user) {
        await revokePreviousSession()
      }
      return false
    }
    if (!isLoggedIn) {
      await putBack(session)
      return false
    }
    await revokePreviousSession()
    return true
  } catch (error) {
    if (storedSession) await putBack(storedSession).catch(() => {})
    throw error
  } finally {
    if (sessionSwitchBegun) endSessionSwitch()
    endAcademySwitch()
    clearRotationsAfterOvertakingLogout(seq, epoch, logoutsBefore)
  }
}
