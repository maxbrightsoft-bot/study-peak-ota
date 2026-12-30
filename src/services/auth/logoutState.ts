// The logout in progress, if any. A login or academy switch overtaken by a logout waits for it before cleaning up, so
// its clean-up runs after the logout cleared storage and never writes the session back. Imports nothing (the store,
// useLogin and academySwitch all read it).
//
// The tracked promise settles once storage is cleared and the user is gone (before the Google / Pusher teardown), so a
// clean-up never waits for the teardown. By then the user may already have signed in again: whether a logout happened
// is read from the logout count (captured before the wait), never from `!user`.
let pendingLogout: Promise<void> | null = null
let logoutCount = 0

export const trackLogout = (logout: Promise<void>): void => {
  logoutCount += 1
  pendingLogout = logout
  const clear = () => {
    if (pendingLogout === logout) pendingLogout = null
  }
  logout.then(clear, clear)
}

/** Settles once the logout in progress (if any) has cleared the session, whatever its outcome. */
export const waitForPendingLogout = (): Promise<void> =>
  pendingLogout ? pendingLogout.then(() => {}, () => {}) : Promise.resolve()

/** Logouts started so far: a flow compares the count it captured with the current one to know a logout overtook it. */
export const getLogoutCount = (): number => logoutCount
