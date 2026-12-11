import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  abandonStartedAttempt,
  declineResumedAttempt,
  dropGuestStateUnlessLeft,
  endUnusedRetake,
  expireGuestSession,
  guestInfoBackAction,
  handleGuestInfoBeforeRemove,
  leaveGuestAttempt,
  leaveGuestInfoScreen,
  resumeOwnAttemptFirst,
  runAfterStart
} from '../guestNavigation'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('../guestPendingEnd', () => ({ queueGuestEnd: jest.fn(() => Promise.resolve()) }))
const { queueGuestEnd: mockQueueGuestEnd } = jest.requireMock('../guestPendingEnd')

jest.mock('@react-navigation/native', () => ({ CommonActions: { reset: jest.fn() } }))
jest.mock('react-native-toast-message', () => ({ show: jest.fn() }))
jest.mock('@/languages/i18n', () => ({ t: (k: string) => k }))
jest.mock('@/navigators/NavigationHelpers', () => ({ navigationRef: { current: null } }))
jest.mock('@/navigators/RouteName', () => ({ MainRoutes: {}, Routes: { Auth: {}, NoAuth: {} } }))
jest.mock('../../apiClients', () => ({ endGuestExamApi: jest.fn(() => Promise.resolve()) }))
const { endGuestExamApi: mockEndGuestExamApi } = jest.requireMock('../../apiClients')
jest.mock('../guestDevice', () => ({
  clearGuestResumePointer: jest.fn(() => Promise.resolve()),
  loadGuestResumePointer: jest.fn(() =>
    Promise.resolve({ code: 'AB12', domain: 'd', isLearningSpace: false, backupScope: 'AB12.x' })
  )
}))
jest.mock('../guestPusher', () => ({ stopGuestPusher: jest.fn(() => Promise.resolve()) }))
jest.mock('../guestBackup', () => ({ flushGuestBackup: jest.fn(() => Promise.resolve(true)) }))
const { flushGuestBackup: mockFlushGuestBackup } = jest.requireMock('../guestBackup')
const { clearGuestResumePointer: mockClearGuestResumePointer } = jest.requireMock('../guestDevice')
jest.mock('../guestSession', () => ({ clearGuestSession: jest.fn(() => Promise.resolve()), getGuestSession: jest.fn() }))
const { getGuestSession: mockGetGuestSession } = jest.requireMock('../guestSession')
const { clearGuestSession: mockClearGuestSession } = jest.requireMock('../guestSession')

const session = { token: 't', code: 'AB12', domain: 'd', isLearningSpace: false }

beforeEach(() => jest.clearAllMocks())

describe('endUnusedRetake', () => {
  const retake = { ...session, token: 't2' }

  it.each([
    ['the result screen\'s session is still set', { token: 't' }],
    ['no session is set', undefined]
  ])('ends it here and on the server when %s', async (_, current) => {
    mockGetGuestSession.mockReturnValue(current)
    await endUnusedRetake(retake, 't')
    expect(mockClearGuestResumePointer).toHaveBeenCalledTimes(1)
    expect(mockClearGuestSession).toHaveBeenCalledTimes(1)
    expect(mockEndGuestExamApi).toHaveBeenCalledWith(retake)
  })

  it('leaves another session that is live by then alone', async () => {
    mockGetGuestSession.mockReturnValue({ token: 'other' })
    await endUnusedRetake(retake, 't')
    expect(mockClearGuestResumePointer).not.toHaveBeenCalled()
    expect(mockClearGuestSession).not.toHaveBeenCalled()
    expect(mockEndGuestExamApi).toHaveBeenCalledWith(retake)
  })
})

describe('runAfterStart', () => {
  it('ends the attempt when joining fails after start', async () => {
    const error = { response: { status: 500 } }
    await expect(runAfterStart(session, () => Promise.reject(error))).rejects.toBe(error)
    expect(mockEndGuestExamApi).toHaveBeenCalledTimes(1)
    expect(mockEndGuestExamApi).toHaveBeenCalledWith(session)
  })

  it('leaves a 401 to the interceptor', async () => {
    const error = { response: { status: 401 } }
    await expect(runAfterStart(session, () => Promise.reject(error))).rejects.toBe(error)
    expect(mockEndGuestExamApi).not.toHaveBeenCalled()
  })

  it('keeps the attempt on a network error or timeout (no response)', async () => {
    const error = new Error('Network Error')
    await expect(runAfterStart(session, () => Promise.reject(error))).rejects.toBe(error)
    expect(mockEndGuestExamApi).not.toHaveBeenCalled()
  })

  it('does nothing extra when joining succeeds', async () => {
    await runAfterStart(session, () => Promise.resolve())
    expect(mockEndGuestExamApi).not.toHaveBeenCalled()
  })
})

describe('expireGuestSession', () => {
  it('keeps the backups of the attempt the pointer can resume', async () => {
    await expireGuestSession()
    expect(mockClearGuestSession).toHaveBeenCalledWith({ keepScope: 'AB12.x' })
  })
})

describe('dropGuestStateUnlessLeft', () => {
  it('drops the guest state but keeps the resumable attempt', async () => {
    await dropGuestStateUnlessLeft(() => true)
    expect(mockClearGuestSession).toHaveBeenCalledWith({ keepScope: 'AB12.x' })
  })

  it('drops nothing when the screen was left while the pointer loaded', async () => {
    await dropGuestStateUnlessLeft(() => false)
    expect(mockClearGuestSession).not.toHaveBeenCalled()
  })
})

describe('abandonStartedAttempt', () => {
  const { clearGuestResumePointer: mockClearPointer } = jest.requireMock('../guestDevice')
  const { stopGuestPusher: mockStopPusher } = jest.requireMock('../guestPusher')

  it('ends a started attempt on the server and forgets it on this device', async () => {
    await abandonStartedAttempt(session)
    expect(mockEndGuestExamApi).toHaveBeenCalledTimes(1)
    expect(mockEndGuestExamApi).toHaveBeenCalledWith(session)
    expect(mockClearPointer).toHaveBeenCalledTimes(1)
    expect(mockStopPusher).toHaveBeenCalled()
  })

  it('only forgets locally when the session is already gone', async () => {
    await abandonStartedAttempt(null)
    expect(mockEndGuestExamApi).not.toHaveBeenCalled()
    expect(mockClearPointer).toHaveBeenCalledTimes(1)
  })
})

describe('declineResumedAttempt', () => {
  it('sends the resumed child unsent answers before ending the attempt and dropping the backups', async () => {
    const order: string[] = []
    mockFlushGuestBackup.mockImplementationOnce(async () => {
      order.push('flush')
      return true
    })
    mockClearGuestSession.mockImplementationOnce(async () => {
      order.push('clear')
    })
    mockEndGuestExamApi.mockImplementationOnce(async () => {
      order.push('end')
    })
    await declineResumedAttempt(session)
    expect(mockFlushGuestBackup).toHaveBeenCalledWith(session)
    expect(order[0]).toBe('flush')
    expect(order).toEqual(expect.arrayContaining(['clear', 'end']))
  })

  it('still ends the attempt when the flush fails, and keeps the undelivered backup', async () => {
    await AsyncStorage.clear()
    const backup = JSON.stringify({ lastAnswerTime: Date.now(), questions: [{ id: 1 }], studentExamSessionId: 9, code: 'AB12' })
    await AsyncStorage.setItem('grc.AB12.y', backup)
    mockClearGuestSession.mockImplementationOnce(jest.requireActual('../guestSession').clearGuestSession)
    mockFlushGuestBackup.mockRejectedValueOnce(new Error('offline'))

    await declineResumedAttempt({ ...session, backupScope: 'AB12.y' })

    expect(mockEndGuestExamApi).toHaveBeenCalledWith({ ...session, backupScope: 'AB12.y' })
    expect(mockClearGuestSession).toHaveBeenCalled()
    expect(await AsyncStorage.getItem('grc.AB12.y')).toBe(backup)
  })
})

describe('leaveGuestAttempt', () => {
  const flush = () => new Promise(r => setTimeout(r, 0))

  it('queues the revoke for the app flusher when it fails without a response', async () => {
    mockEndGuestExamApi.mockRejectedValueOnce(new Error('Network Error'))
    await leaveGuestAttempt(session)
    await flush()
    expect(mockQueueGuestEnd).toHaveBeenCalledWith(session)
  })

  it('does not queue it when the server answered', async () => {
    mockEndGuestExamApi.mockRejectedValueOnce({ response: { status: 401 } })
    await leaveGuestAttempt(session)
    await flush()
    expect(mockQueueGuestEnd).not.toHaveBeenCalled()
  })
})

describe('handleGuestInfoBeforeRemove', () => {
  const setup = (over: { allowed?: boolean; entered?: boolean; leaving?: boolean; ownedToken?: string; session?: typeof session }) => {
    const order: string[] = []
    let settle: () => void = () => {}
    const allowRemovalRef = { current: !!over.allowed }
    const leavingRef = { current: !!over.leaving }
    const input = {
      allowRemovalRef,
      entered: !!over.entered,
      leavingRef,
      ownedToken: 'ownedToken' in over ? over.ownedToken : 't',
      getSession: () => ('session' in over ? over.session : session),
      preventDefault: jest.fn(() => order.push('preventDefault')),
      leave: jest.fn(() => {
        order.push(`leave:leaving=${leavingRef.current}`)
        return new Promise<void>(r => (settle = () => r()))
      }),
      dispatch: jest.fn(() => order.push(`dispatch:allowed=${allowRemovalRef.current}`))
    }
    return { input, order, settle: () => settle() }
  }

  it('leaving: preventDefault first, leavingRef set, dispatch only after the leave settles', async () => {
    const { input, order, settle } = setup({})
    const done = handleGuestInfoBeforeRemove(input)
    expect(order).toEqual(['preventDefault', 'leave:leaving=true'])
    expect(input.leave).toHaveBeenCalledWith(session)
    await flushMicrotasks()
    expect(input.dispatch).not.toHaveBeenCalled()
    settle()
    await done
    expect(order).toEqual(['preventDefault', 'leave:leaving=true', 'dispatch:allowed=true'])
  })

  it('dispatches even when the leave fails', async () => {
    const { input } = setup({})
    input.leave.mockImplementationOnce(() => Promise.reject(new Error('x')))
    await handleGuestInfoBeforeRemove(input)
    expect(input.dispatch).toHaveBeenCalledTimes(1)
  })

  it('blocking (a departure runs): preventDefault, nothing else', async () => {
    const { input } = setup({ leaving: true })
    await handleGuestInfoBeforeRemove(input)
    expect(input.preventDefault).toHaveBeenCalledTimes(1)
    expect(input.leave).not.toHaveBeenCalled()
    expect(input.dispatch).not.toHaveBeenCalled()
  })

  it.each([
    ['our own removal', { allowed: true }],
    ['the exam entry', { entered: true }],
    ['the 401 reset (no session)', { session: undefined }],
    ['nothing started here', { ownedToken: undefined }],
    ['another session is live', { session: { ...session, token: 'other' } }]
  ])('allows %s without preventDefault', async (_name, over) => {
    const { input } = setup(over)
    await handleGuestInfoBeforeRemove(input)
    expect(input.preventDefault).not.toHaveBeenCalled()
    expect(input.leave).not.toHaveBeenCalled()
    expect(input.dispatch).not.toHaveBeenCalled()
  })
})

const flushMicrotasks = () => new Promise(r => setTimeout(r, 0))

describe('resumeOwnAttemptFirst', () => {
  const { loadGuestResumePointer: mockLoadPointer } = jest.requireMock('../guestDevice')

  it('offers the attempt this device can resume before a new code is checked', async () => {
    const resume = jest.fn(() => Promise.resolve(true))
    await expect(resumeOwnAttemptFirst(resume)).resolves.toBe(true)
    expect(resume).toHaveBeenCalledWith(expect.objectContaining({ code: 'AB12', backupScope: 'AB12.x' }))
  })

  it('lets the new code through when the resume does not go through', async () => {
    await expect(resumeOwnAttemptFirst(() => Promise.resolve(false))).resolves.toBe(false)
  })

  it('lets the new code through when there is nothing to resume', async () => {
    mockLoadPointer.mockResolvedValueOnce(undefined)
    const resume = jest.fn(() => Promise.resolve(true))
    await expect(resumeOwnAttemptFirst(resume)).resolves.toBe(false)
    expect(resume).not.toHaveBeenCalled()
  })
})

describe('leaveGuestInfoScreen', () => {
  it('keeps the resumable attempt backups when nothing was started here', async () => {
    mockGetGuestSession.mockReturnValueOnce(undefined)
    await leaveGuestInfoScreen(undefined)
    expect(mockClearGuestSession).toHaveBeenCalledWith({ keepScope: 'AB12.x' })
    expect(mockEndGuestExamApi).not.toHaveBeenCalled()
  })

  it('does nothing after a 401 dropped the started session (the pointer stays for the reconnect)', async () => {
    mockGetGuestSession.mockReturnValueOnce({ ...session, token: 'expired' })
    await expireGuestSession()
    jest.clearAllMocks()
    mockGetGuestSession.mockReturnValueOnce(undefined)
    await leaveGuestInfoScreen('expired')
    expect(mockClearGuestSession).not.toHaveBeenCalled()
    expect(mockClearGuestResumePointer).not.toHaveBeenCalled()
    expect(mockEndGuestExamApi).not.toHaveBeenCalled()
  })

  it('forgets the attempt when Back left after the code screen already dropped the session', async () => {
    // Another token expired earlier in this app run: only that token's pointer is kept.
    mockGetGuestSession.mockReturnValueOnce({ ...session, token: 'expired-elsewhere' })
    await expireGuestSession()
    jest.clearAllMocks()
    mockGetGuestSession.mockReturnValueOnce(undefined)
    await leaveGuestInfoScreen('left-by-back')
    expect(mockClearGuestResumePointer).toHaveBeenCalled()
    expect(mockClearGuestSession).toHaveBeenCalledWith(undefined)
    expect(mockEndGuestExamApi).not.toHaveBeenCalled()
  })

  it('never touches a newer session', async () => {
    mockGetGuestSession.mockReturnValueOnce({ ...session, token: 'newer' })
    await leaveGuestInfoScreen('t')
    expect(mockClearGuestSession).not.toHaveBeenCalled()
  })

  it('ends the attempt started here', async () => {
    mockGetGuestSession.mockReturnValueOnce(session)
    await leaveGuestInfoScreen('t')
    expect(mockEndGuestExamApi).toHaveBeenCalledWith(session)
    expect(mockClearGuestResumePointer).toHaveBeenCalled()
  })
})

describe('guestInfoBackAction', () => {
  const live = { ...session, token: 'mine' }

  it('ends the attempt started here before leaving, also when the join failed offline (not waiting)', () => {
    expect(guestInfoBackAction({ allowed: false, leaving: false, ownedToken: 'mine', session: live })).toBe('leave')
  })

  it('lets through our own removal or the exam entry', () => {
    expect(guestInfoBackAction({ allowed: true, leaving: false, ownedToken: 'mine', session: live })).toBe('allow')
  })

  it('keeps blocking further Backs while a departure runs', () => {
    expect(guestInfoBackAction({ allowed: false, leaving: true, ownedToken: 'mine', session: undefined })).toBe('block')
  })

  it('lets a 401 reset through (the session is already gone)', () => {
    expect(guestInfoBackAction({ allowed: false, leaving: false, ownedToken: 'mine', session: undefined })).toBe('allow')
  })

  it('never ends a session this screen did not start', () => {
    expect(guestInfoBackAction({ allowed: false, leaving: false, ownedToken: undefined, session: live })).toBe('allow')
    expect(guestInfoBackAction({ allowed: false, leaving: false, ownedToken: 'older', session: live })).toBe('allow')
  })
})
