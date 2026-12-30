import AsyncStorage from '@react-native-async-storage/async-storage'
import { UserResponse } from '@/utils/types'
import useAuthStore from '../useAuthStore'
import useAccountLinkingStore from '../useAccountLinkingStore'
import { waitForPendingLogout } from '@/services/auth/logoutState'
import { getTokenRotationsOfEpoch, recordTokenRotation } from '@/services/auth/tokenRotation'
import { getSessionEpoch } from '@/services/auth/sessionEpoch'
import { beginAcademySwitch, endAcademySwitch } from '@/services/auth/academySwitchState'

// jest-expo does not transform immer's ESM build; a shallow draft is enough for these setters.
jest.mock('zustand/middleware/immer', () => ({
  immer:
    (initializer: (set: unknown, get: unknown, api: unknown) => unknown) =>
    (set: (fn: (s: object) => object) => void, get: unknown, api: unknown) =>
      initializer(
        (partial: unknown) =>
          set((state: object) => {
            if (typeof partial !== 'function') return { ...state, ...(partial as object) }
            const draft: Record<string, unknown> = { ...state }
            const result: unknown = Reflect.apply(partial, undefined, [draft])
            return (result as object | undefined) ?? draft
          }),
        get,
        api
      )
}))

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('@pusher/pusher-websocket-react-native', () => ({ Pusher: { getInstance: jest.fn() } }))
jest.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: { signOut: jest.fn(() => Promise.resolve()) } }))
jest.mock('@react-native-firebase/crashlytics', () => () => ({ setUserId: jest.fn(), setAttributes: jest.fn() }))
jest.mock('@/services/socket', () => ({ disconnectSocket: jest.fn() }))
jest.mock('@/services/api/apiClient', () => ({ api: { post: jest.fn() } }))
jest.mock('@/services/auth/deviceBinding', () => ({ discardRefreshTokenIfRestored: jest.fn() }))
jest.mock('@/containers/Login/apiClients/authTokenService', () => ({ apiRevokeToken: jest.fn() }))
jest.mock('@/utils/helpers/pusher', () => ({
  autoReconnectPusher: jest.fn(),
  setPusherDisconnectRequested: jest.fn()
}))
jest.mock('@/utils/helpers', () => ({
  getRefreshToken: jest.fn(() => Promise.resolve(null)),
  getMessageFromError: jest.fn(),
  checkIsStudent: jest.fn(),
  toast: { error: jest.fn(), dismiss: jest.fn() }
}))
jest.mock('@/utils/storage', () => ({ getDataStorage: jest.fn() }))
jest.mock('@/containers/AccountLinking/apiClients', () => ({
  getLinkedStudentsForParentApi: jest.fn(),
  getWaitingApprovalLinkRequestsApi: jest.fn(),
  checkUnsyncedAccountLinksApi: jest.fn()
}))
jest.mock('@/languages/i18n', () => ({ __esModule: true, default: { t: jest.fn() } }))

const student = { id: 3, superId: 42, roles: ['Student'] } as unknown as UserResponse
const link = { id: 1 } as never

const pickLinking = () => {
  const s = useAccountLinkingStore.getState()
  return {
    pendingRequests: s.pendingRequests,
    hasUnsyncedLinks: s.hasUnsyncedLinks,
    linkedAccounts: s.linkedAccounts,
    selectedRole: s.selectedRole,
    parentRequestLink: s.parentRequestLink,
    linkKey: s.linkKey,
    studySpaceLinkedStudents: s.studySpaceLinkedStudents,
    studySpaceLastSelectedStudent: s.studySpaceLastSelectedStudent
  }
}

describe('logout resets account-link state', () => {
  test('every account-link field returns to its initial value and the biometric flag is removed', async () => {
    const initial = pickLinking()
    useAccountLinkingStore.setState({
      pendingRequests: [link],
      hasUnsyncedLinks: true,
      linkedAccounts: [link],
      selectedRole: 'Parent' as never,
      parentRequestLink: { id: 1, parentName: 'P' },
      linkKey: 'k',
      studySpaceLinkedStudents: [{ id: 9 } as never],
      studySpaceLastSelectedStudent: { id: 9 } as never
    })
    useAuthStore.setState({ user: student })
    await AsyncStorage.setItem('IS_BIOMETRIC_ENABLED_42', 'true')

    await useAuthStore.getState().logout()

    expect(pickLinking()).toEqual(initial)
    expect(await AsyncStorage.getItem('IS_BIOMETRIC_ENABLED_42')).toBeNull()
  })
})

describe('logout during an in-flight fetch', () => {
  const { getWaitingApprovalLinkRequestsApi, getLinkedStudentsForParentApi } = jest.requireMock(
    '@/containers/AccountLinking/apiClients'
  ) as Record<string, jest.Mock>
  const { checkIsStudent } = jest.requireMock('@/utils/helpers') as Record<string, jest.Mock>

  test('pending requests resolving after logout are not written back', async () => {
    checkIsStudent.mockReturnValue(true)
    let resolve: (v: unknown) => void = () => {}
    getWaitingApprovalLinkRequestsApi.mockImplementation(() => new Promise((r) => { resolve = r }))
    useAuthStore.setState({ user: student })

    const pending = useAccountLinkingStore.getState().fetchWaitingApprovalRequestsApi()
    await useAuthStore.getState().logout()
    resolve({ data: { data: [link] } })
    await pending

    expect(useAccountLinkingStore.getState().pendingRequests).toEqual([])
  })

  test('linked students resolving after logout are not written back', async () => {
    let resolve: (v: unknown) => void = () => {}
    getLinkedStudentsForParentApi.mockImplementation(() => new Promise((r) => { resolve = r }))
    useAuthStore.setState({ user: student })

    const pending = useAccountLinkingStore.getState().syncStudySpaceLinkedStudents()
    await useAuthStore.getState().logout()
    resolve({ data: { data: [{ id: 9 }] } })
    await pending

    expect(useAccountLinkingStore.getState().studySpaceLinkedStudents).toEqual([])
  })
})

describe('syncStudySpaceLinkedStudents', () => {
  const { getLinkedStudentsForParentApi } = jest.requireMock('@/containers/AccountLinking/apiClients') as Record<string, jest.Mock>

  test('studySpaceSyncFailureIsNull: a failed load gives null, not an empty list', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    getLinkedStudentsForParentApi.mockRejectedValueOnce(new Error('Network Error'))

    await expect(useAccountLinkingStore.getState().syncStudySpaceLinkedStudents()).resolves.toBeNull()
  })

  test('a successful empty list is still a list', async () => {
    getLinkedStudentsForParentApi.mockResolvedValueOnce({ data: { data: [] } })

    await expect(useAccountLinkingStore.getState().syncStudySpaceLinkedStudents()).resolves.toEqual([])
  })
})

describe('logout and the flows it overtakes (final review)', () => {
  const { GoogleSignin } = jest.requireMock('@react-native-google-signin/google-signin') as {
    GoogleSignin: { signOut: jest.Mock }
  }

  test('logoutClearedBeforeTeardown: a waiting flow resumes once the session is cleared, not after the teardown', async () => {
    let finishTeardown: () => void = () => {}
    GoogleSignin.signOut.mockImplementationOnce(() => new Promise<void>((resolve) => { finishTeardown = resolve }))
    useAuthStore.setState({ user: student })

    const logout = useAuthStore.getState().logout()
    let resumed = false
    const waiting = waitForPendingLogout().then(() => {
      resumed = true
    })
    for (let i = 0; i < 20 && !resumed; i++) await new Promise((r) => setImmediate(r))

    expect(resumed).toBe(true)
    expect(useAuthStore.getState().user).toBeNull()
    finishTeardown()
    await Promise.all([logout, waiting])
  })

  test('logoutClearsRotations: a finished logout leaves no rotation history of the session it ended', async () => {
    useAuthStore.setState({ user: student })
    const sessionEpoch = getSessionEpoch()
    recordTokenRotation({ accessToken: 'a1', refreshToken: 'r1', replacedRefreshToken: 'r0' })

    await useAuthStore.getState().logout()

    // Read by epoch: the current-epoch view would hide it anyway after the bump.
    expect(getTokenRotationsOfEpoch(sessionEpoch)).toEqual([])
  })

  test('googleSignOutBeforeRelogin: the old Google sign-out starts before any flow waiting on the logout resumes', async () => {
    const order: string[] = []
    let finishSignOut: () => void = () => {}
    GoogleSignin.signOut.mockImplementationOnce(() => {
      order.push('signOut')
      return new Promise<void>((resolve) => { finishSignOut = resolve })
    })
    useAuthStore.setState({ user: student })

    const logout = useAuthStore.getState().logout()
    // A new sign-in can only start once the session is cleared: by then the old sign-out was already sent, so it can
    // never sign the new Google session out.
    const relogin = waitForPendingLogout().then(() => {
      order.push('relogin')
    })
    await relogin

    expect(order).toEqual(['signOut', 'relogin'])
    finishSignOut()
    await logout
  })

  test('reloginRotationsSurvive: a session signed in during the teardown keeps its rotations after the old logout ends', async () => {
    let finishTeardown: () => void = () => {}
    GoogleSignin.signOut.mockImplementationOnce(() => new Promise<void>((resolve) => { finishTeardown = resolve }))
    useAuthStore.setState({ user: student })
    recordTokenRotation({ accessToken: 'a1', refreshToken: 'r1', replacedRefreshToken: 'r0' })

    const logout = useAuthStore.getState().logout()
    await waitForPendingLogout()
    // Quick re-login, and its first refresh, while the old teardown still runs.
    useAuthStore.setState({ user: student })
    const newEpoch = getSessionEpoch()
    recordTokenRotation({ accessToken: 'a9', refreshToken: 'r9', replacedRefreshToken: 'r8' })
    finishTeardown()
    await logout

    expect(getTokenRotationsOfEpoch(newEpoch)).toEqual([{ accessToken: 'a9', refreshToken: 'r9', replacedRefreshToken: 'r8' }])
    useAuthStore.setState({ user: null })
  })

  test('reloginLogoutRunsInFull: a logout by the new session during the old teardown clears it at once', async () => {
    let finishTeardown: () => void = () => {}
    GoogleSignin.signOut.mockImplementationOnce(() => new Promise<void>((resolve) => { finishTeardown = resolve }))
    useAuthStore.setState({ user: student })
    const oldLogout = useAuthStore.getState().logout()
    await waitForPendingLogout()

    // Signed in again, then signs out while the first logout's teardown is still pending.
    useAuthStore.setState({ user: student })
    await AsyncStorage.multiSet([['ACCESS_TOKEN', 'a9'], ['REFRESH_TOKEN', 'r9'], ['ACADEMY_DOMAIN', 'academy-c']])
    const newLogout = useAuthStore.getState().logout()
    expect(newLogout).not.toBe(oldLogout)
    await newLogout

    expect(useAuthStore.getState().user).toBeNull()
    expect(await AsyncStorage.multiGet(['ACCESS_TOKEN', 'REFRESH_TOKEN', 'ACADEMY_DOMAIN'])).toEqual([
      ['ACCESS_TOKEN', null],
      ['REFRESH_TOKEN', null],
      ['ACADEMY_DOMAIN', null]
    ])
    finishTeardown()
    await oldLogout
  })

  test('reloginPusherKept: the old teardown leaves the Pusher and socket alone', async () => {
    const { disconnectSocket } = jest.requireMock('@/services/socket') as { disconnectSocket: jest.Mock }
    disconnectSocket.mockClear()
    // The Pusher client is a singleton: the old session's and the new one's are the same object.
    const pusher = { disconnect: jest.fn(() => Promise.resolve()), unsubscribe: jest.fn(() => Promise.resolve()) }
    let finishTeardown: () => void = () => {}
    GoogleSignin.signOut.mockImplementationOnce(() => new Promise<void>((resolve) => { finishTeardown = resolve }))
    useAuthStore.setState({ user: student, pusher: pusher as never })

    const logout = useAuthStore.getState().logout()
    await waitForPendingLogout()
    useAuthStore.setState({ user: student, pusher: pusher as never })
    finishTeardown()
    await logout

    expect(pusher.disconnect).not.toHaveBeenCalled()
    expect(disconnectSocket).not.toHaveBeenCalled()
    expect(useAuthStore.getState().pusher).toBe(pusher)
    useAuthStore.setState({ user: null, pusher: undefined })
  })

  test('logoutKeepsRotationsForSwitch: with a switch in flight the history is left to that switch', async () => {
    useAuthStore.setState({ user: student })
    recordTokenRotation({ accessToken: 'a1', refreshToken: 'r1', replacedRefreshToken: 'r0' })
    const switchEpoch = getSessionEpoch()
    beginAcademySwitch()
    try {
      await useAuthStore.getState().logout()
    } finally {
      endAcademySwitch()
    }

    expect(getTokenRotationsOfEpoch(switchEpoch)).toContainEqual({ accessToken: 'a1', refreshToken: 'r1', replacedRefreshToken: 'r0' })
  })
})
