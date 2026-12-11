import { CommonActions } from '@react-navigation/native'
import Toast from 'react-native-toast-message'
import i18n from '@/languages/i18n'
import { navigationRef } from '@/navigators/NavigationHelpers'
import { MainRoutes, Routes } from '@/navigators/RouteName'
import { getHttpStatus } from '@/utils/helpers/answerBackup'
import { endGuestExamApi } from '../apiClients'
import { flushGuestBackup } from './guestBackup'
import { clearGuestResumePointer, GuestResumePointer, loadGuestResumePointer } from './guestDevice'
import { queueGuestEnd } from './guestPendingEnd'
import { stopGuestPusher } from './guestPusher'
import { clearGuestSession, getGuestSession, GuestSession } from './guestSession'

/** Forgets the guest on this device: token, delivered/rejected answer backups and the guest Pusher connection (undelivered backups stay, see clearGuestSession). */
export const dropGuestState = async (options?: { keepScope?: string }) => {
  await clearGuestSession(options)
  await stopGuestPusher()
}

/** The attempt is over for this device: also forget where to reconnect (the device key stays). */
export const forgetGuestAttempt = async () => {
  // Pointer first: the code screen reads it on focus, and the session/Pusher cleanup below can be slow.
  await clearGuestResumePointer()
  await dropGuestState()
}

/** Revokes the token without waiting. A revoke that gets no response (offline) is queued for the app flusher. */
const endGuestExamOrQueue = (session: GuestSession) => {
  endGuestExamApi(session).catch(error => {
    if (getHttpStatus(error) === undefined) queueGuestEnd(session).catch(() => {})
  })
}

/**
 * Leaving by Back: forget the attempt locally FIRST (the code screen that regains focus must find no
 * pointer and no session), then revoke the token without waiting for the network. A revoke that gets no
 * response (offline) is queued for the app flusher. Undelivered answer backups stay (see clearGuestSession).
 */
export const leaveGuestAttempt = async (session: GuestSession) => {
  await forgetGuestAttempt()
  endGuestExamOrQueue(session)
}

/**
 * A retake was granted after its result screen was gone: revoke its token and forget it on this device. The attempt
 * itself stays open on the server (/end only deletes tokens).
 * `previousToken`: the result screen's own. Another (newer) session live on this device is left alone.
 */
export const endUnusedRetake = async (session: GuestSession, previousToken: string) => {
  const current = getGuestSession()
  if (current && current.token !== previousToken) endGuestExamOrQueue(session)
  else await leaveGuestAttempt(session)
}

// The token a 401 expiry dropped last: its pointer must stay for the reconnect (see leaveGuestInfoScreen).
let expiredToken: string | undefined

/**
 * The info/wait screen unmounts without entering the exam (Back). `ownedToken`: the token this screen started.
 * - Another (newer) session is live: leave it alone.
 * - Nothing started here: drop the leftovers, but keep the backups of the attempt this device can resume.
 * - Started here, a 401 expiry dropped the session (it kept the pointer): nothing more to do.
 * - Started here, session already dropped by the screen Back returned to: forget the attempt on this device.
 * - Started here and still live: end it, on this device and on the server.
 */
export const leaveGuestInfoScreen = async (ownedToken: string | undefined) => {
  const current = getGuestSession()
  if (current && current.token !== ownedToken) return
  if (!ownedToken) {
    const pointer = await loadGuestResumePointer()
    await dropGuestState({ keepScope: pointer?.backupScope })
    return
  }
  if (!current && ownedToken === expiredToken) return
  await abandonStartedAttempt(current ?? null)
}

type GuestInfoBackInput = {
  /** Our own removal or the exam entry. */
  allowed: boolean
  /** A departure is already running (it has cleared the session). */
  leaving: boolean
  /** The token this screen started or resumed. */
  ownedToken: string | undefined
  session: GuestSession | undefined
}

/**
 * Back on the info/wait screen (form path, start not in flight): 'leave' ends the attempt this screen started
 * BEFORE the screen goes, waiting or not (e.g. a join that failed offline), so the code screen that regains focus
 * finds no pointer to resume. 'block' while a departure runs; 'allow' otherwise (incl. the 401 reset).
 */
export const guestInfoBackAction = ({ allowed, leaving, ownedToken, session }: GuestInfoBackInput): 'allow' | 'block' | 'leave' => {
  if (allowed) return 'allow'
  if (leaving) return 'block'
  if (!session || !ownedToken || session.token !== ownedToken) return 'allow'
  return 'leave'
}

type GuestInfoBeforeRemoveInput = {
  /** Set only right before our own removal. */
  allowRemovalRef: { current: boolean }
  /** The exam was entered from this screen. */
  entered: boolean
  /** A departure is running. */
  leavingRef: { current: boolean }
  /** The token this screen started or resumed. */
  ownedToken: string | undefined
  getSession: () => GuestSession | undefined
  /** The event's preventDefault: called synchronously, before anything is awaited. */
  preventDefault: () => void
  leave: (session: GuestSession) => Promise<unknown>
  /** Re-dispatches the blocked navigation action. */
  dispatch: () => void
}

/**
 * The `beforeRemove` body of the info/wait screen (form path): see guestInfoBackAction. On 'leave' the removal is
 * blocked, the attempt is ended, and only once that settled (also on failure) our own removal is let through.
 */
export const handleGuestInfoBeforeRemove = (input: GuestInfoBeforeRemoveInput): Promise<void> => {
  const session = input.getSession()
  const action = guestInfoBackAction({
    allowed: input.allowRemovalRef.current || input.entered,
    leaving: input.leavingRef.current,
    ownedToken: input.ownedToken,
    session
  })
  if (action === 'allow') return Promise.resolve()
  input.preventDefault()
  if (action === 'block' || !session) return Promise.resolve()
  input.leavingRef.current = true
  return input
    .leave(session)
    .catch(() => {})
    .then(() => {
      input.allowRemovalRef.current = true
      input.dispatch()
    })
}

/**
 * Before a new code is checked: if this device still has an attempt to resume (its focus-time resume failed,
 * e.g. offline), offer it again first, so a new child's start never replaces that pointer and its backups.
 * `resume` returns true when it showed the resume card.
 */
export const resumeOwnAttemptFirst = async (resume: (pointer: GuestResumePointer) => Promise<boolean>) => {
  const pointer = await loadGuestResumePointer()
  return pointer ? resume(pointer) : false
}

/**
 * "Not me" on the resume card: the attempt is ended, but its owner's unsent offline answers go to the server
 * first (the resumed token is still valid), so they are never lost with the local backups. Never throws on a
 * failed flush: the attempt is ended anyway.
 */
export const declineResumedAttempt = async (session: GuestSession) => {
  await flushGuestBackup(session).catch(() => false)
  await leaveGuestAttempt(session)
}

/**
 * Leaving a screen whose start already went through (e.g. Back after a join that failed on the network):
 * end the attempt on the server too, so it neither stays in the teacher's list nor becomes unresumable.
 * No session left (already cleared): only forget it on this device.
 */
export const abandonStartedAttempt = async (session: GuestSession | null) => {
  if (session) await leaveGuestAttempt(session)
  else await forgetGuestAttempt()
}

/**
 * On focus of a screen that ends guest use (Login): drops the guest state except the resumable attempt's backups.
 * Nothing is dropped if the screen was left while the pointer loaded: a session started meanwhile must survive.
 */
export const dropGuestStateUnlessLeft = async (isActive: () => boolean) => {
  const pointer = await loadGuestResumePointer()
  if (isActive()) await dropGuestState({ keepScope: pointer?.backupScope })
}

/**
 * Runs the join that follows a started attempt. If the server rejects it (other than a 401, which the interceptor
 * ends), the started attempt is ended too, so no half-started attempt stays on the server or on this device.
 */
export const runAfterStart = async (session: GuestSession, afterStart: (session: GuestSession) => Promise<unknown>) => {
  try {
    await afterStart(session)
  } catch (error) {
    // Only a server answer ends it. No response (network error, timeout): the attempt stays resumable.
    const status = (error as { response?: { status?: number } })?.response?.status
    if (status !== undefined && status !== 401) await leaveGuestAttempt(session)
    throw error
  }
}

/**
 * Back to the code screen for the next child, with Login under it and nothing else: Back can't
 * return to an exam or a result that is over.
 */
export const resetToGuestStart = () => {
  const navigation = navigationRef?.current
  if (!navigation?.isReady?.()) return
  navigation.dispatch(
    CommonActions.reset({
      index: 0,
      routes: [
        {
          name: MainRoutes.UnAuthStack,
          state: {
            index: 1,
            routes: [{ name: Routes.UnAuth.Login }, { name: Routes.UnAuth.GuestCode }]
          }
        }
      ]
    })
  )
}

let isExpiring = false

/**
 * The guest token was revoked, ended or expired (401). Drop the token but keep the resume pointer:
 * the code screen reconnects with the device key and clears the pointer only when the attempt is gone (404).
 */
export const expireGuestSession = async () => {
  if (isExpiring) return
  isExpiring = true
  expiredToken = getGuestSession()?.token
  try {
    // The code screen resumes this attempt with the device key: its unsent offline answers stay.
    const pointer = await loadGuestResumePointer()
    await dropGuestState({ keepScope: pointer?.backupScope })
    Toast.show({ type: 'error', text1: i18n.t('guest_session_ended') })
    resetToGuestStart()
  } finally {
    isExpiring = false
  }
}
