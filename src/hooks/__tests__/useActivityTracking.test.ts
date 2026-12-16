import { ownerKey, TrackingManager, trackErrorStandalone } from '../useActivityTracking'
import { createActivyityBulkApi } from '@/services/api/activityService'
import { beginSessionSwitch, endSessionSwitch } from '@/services/api/sessionGuard'
import useAuthStore from '@/store/useAuthStore'
import useAppStore from '@/store/useAppStore'
import DeviceInfo from 'react-native-device-info'
import { ActivityAction } from '@/utils/enums'

jest.mock('@/services/api/activityService', () => ({ createActivyityBulkApi: jest.fn() }))
jest.mock('@/store/useAuthStore', () => ({ __esModule: true, default: { getState: jest.fn(), subscribe: jest.fn() } }))
jest.mock('@/store/useAppStore', () => ({ __esModule: true, default: jest.fn() }))
jest.mock('@/containers/GuestExam/utils/guestSession', () => ({ getGuestSession: jest.fn(() => null) }))
jest.mock('react-native-device-info', () => ({}))
jest.mock('../useServerTime', () => jest.fn())
// Each test gets the listener the manager registered
let mockNetListener: ((state: { isConnected: boolean | null; isInternetReachable?: boolean | null }) => void) | undefined
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { addEventListener: jest.fn((listener: any) => { mockNetListener = listener; return () => { mockNetListener = undefined } }) }
}))

const send = createActivyityBulkApi as jest.Mock
const authState = useAuthStore.getState as jest.Mock
const subscribe = useAuthStore.subscribe as jest.Mock
const event = (n: number) => ({ action: `a${n}` } as any)

const studentA = { id: 1, academyDomain: 'sample', isLearningSpace: false }
const studentB = { id: 2, academyDomain: 'sample', isLearningSpace: false }

describe('ownerKey', () => {
  it('is null when nobody is signed in', () => {
    expect(ownerKey(null)).toBeNull()
    expect(ownerKey(undefined)).toBeNull()
  })

  it('same id in another academy or in study space is another student', () => {
    const inAcademy = ownerKey({ id: 1, academyDomain: 'sample', isLearningSpace: false })
    const otherAcademy = ownerKey({ id: 1, academyDomain: 'other', isLearningSpace: false })
    const studySpace = ownerKey({ id: 1, academyDomain: 'sample', isLearningSpace: true })
    expect(new Set([inAcademy, otherAcademy, studySpace]).size).toBe(3)
  })
})

describe('TrackingManager', () => {
  let errorSpy: jest.SpyInstance
  let signedIn: any
  let authListener: ((state: any) => void) | undefined

  const signIn = (user: any) => {
    signedIn = user
    authListener?.({ user })
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    signedIn = null
    authListener = undefined
    authState.mockImplementation(() => ({ user: signedIn }))
    subscribe.mockImplementation((listener: any) => {
      authListener = listener
      return () => { authListener = undefined }
    })
    send.mockResolvedValue({})
  })

  afterEach(() => {
    errorSpy.mockRestore()
    jest.useRealTimers()
  })

  it('drops events made while signed out', async () => {
    const manager = new TrackingManager()
    await manager.add(event(1))
    signIn(studentA)
    await manager.flush()
    expect(send).not.toHaveBeenCalled()
  })

  it("keeps A's events for A, not B", async () => {
    const manager = new TrackingManager()
    manager.watchSignIn()
    signIn(studentA)
    send.mockRejectedValueOnce({ message: 'Network Error' })
    await manager.add(event(1))
    await manager.flush()
    expect(send).toHaveBeenCalledTimes(1)

    signIn(null)
    signIn(studentB)
    await jest.advanceTimersByTimeAsync(1000)
    await manager.flush()
    expect(send).toHaveBeenCalledTimes(1)

    await manager.add(event(2))
    await manager.flush()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0]).toEqual([event(2)])
  })

  it("sends A's kept events when A signs in again", async () => {
    const manager = new TrackingManager()
    manager.watchSignIn()
    signIn(studentA)
    send.mockRejectedValueOnce({ message: 'Network Error' })
    await manager.add(event(1))
    await manager.flush()

    signIn(null)
    signIn(studentA)
    await jest.advanceTimersByTimeAsync(1000)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0]).toEqual([event(1)])
  })

  it("sends with the owner's academy headers", async () => {
    const manager = new TrackingManager()
    signIn(studentA)
    await manager.add(event(1))
    await manager.flush()
    expect(send.mock.calls[0][1]).toEqual({ 'Academy-Headers': 'sample' })

    signIn({ id: 1, academyDomain: 'sample', isLearningSpace: true })
    await manager.add(event(2))
    await manager.flush()
    expect(send.mock.calls[1][1]).toEqual({ 'Accept-No-Academy': 'true' })
  })

  it('does not flush while the session is switching', async () => {
    const manager = new TrackingManager()
    signIn(studentA)
    await manager.add(event(1))
    beginSessionSwitch()
    try {
      await manager.flush()
      expect(send).not.toHaveBeenCalled()
    } finally {
      endSessionSwitch()
    }
    await manager.flush()
    expect(send).toHaveBeenCalledWith([event(1)], expect.anything())
  })

  it('sends later by itself when a flush was skipped during a switch', async () => {
    const manager = new TrackingManager()
    signIn(studentA)
    await manager.add(event(1))
    beginSessionSwitch()
    try {
      await manager.flush()
    } finally {
      endSessionSwitch()
    }
    expect(send).not.toHaveBeenCalled()
    // No new event and no sign-in change: the skipped flush is armed again
    await jest.advanceTimersByTimeAsync(5000)
    expect(send).toHaveBeenCalledWith([event(1)], expect.anything())
  })

  it('keeps at most 30 events per student', async () => {
    const manager = new TrackingManager()
    signIn(studentA)
    send.mockRejectedValue({ message: 'Network Error' })
    for (let i = 0; i < 35; i++) await manager.add(event(i))
    await manager.flush()

    send.mockResolvedValue({})
    await manager.flush()
    const sent = send.mock.calls[send.mock.calls.length - 1][0]
    expect(sent).toHaveLength(30)
    expect(sent[0]).toEqual(event(5))
  })

  it('over the limit drops the oldest error events first, so the exam answers stay', async () => {
    const manager = new TrackingManager()
    signIn(studentA)
    send.mockRejectedValue({ message: 'Network Error' })
    const answers = [0, 1, 2, 3, 4].map(n => ({ action: ActivityAction.Answer, resourceId: `q${n}` } as any))
    const errors = Array.from({ length: 30 }, (_, n) => ({ action: ActivityAction.Error, resourceId: `e${n}` } as any))
    for (const e of [...answers, ...errors]) await manager.add(e)
    await manager.flush()

    send.mockResolvedValue({})
    await manager.flush()
    const sent = send.mock.calls[send.mock.calls.length - 1][0]
    expect(sent).toHaveLength(30)
    expect(sent.slice(0, 5)).toEqual(answers)
    expect(sent.slice(5)).toEqual(errors.slice(5))
  })

  it('keeps the events without an error log when the session ended (401), for the same student', async () => {
    const manager = new TrackingManager()
    signIn(studentA)
    send.mockRejectedValueOnce({ response: { status: 401 } })
    await manager.add(event(1))
    await manager.flush()
    expect(errorSpy).not.toHaveBeenCalled()

    signIn(studentB)
    await manager.flush()
    expect(send).toHaveBeenCalledTimes(1)

    signIn(studentA)
    await manager.flush()
    expect(send).toHaveBeenLastCalledWith([event(1)], expect.anything())
  })
})

describe('trackErrorStandalone', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    Object.assign(DeviceInfo, { getBuildNumber: () => '1' })
    ;(useAppStore as any).getState = () => ({ bundleVersion: '1' })
    authState.mockImplementation(() => ({ user: { id: 9, academyDomain: 'sample', isLearningSpace: false } }))
    send.mockResolvedValue({})
  })

  afterEach(() => jest.useRealTimers())

  it('does not queue a request that got no response (offline), only real server errors', async () => {
    const config = { url: '/api/x', method: 'get' }
    await trackErrorStandalone({ message: 'Network Error', config })
    await trackErrorStandalone({ message: 'boom', config, response: { status: 500 } })
    jest.advanceTimersByTime(5000)
    for (let i = 0; i < 5; i++) await Promise.resolve()

    expect(send).toHaveBeenCalledTimes(1)
    const sent = send.mock.calls[0][0]
    expect(sent).toHaveLength(1)
    expect(JSON.parse(sent[0].metaData).status).toBe(500)
  })
})

describe('TrackingManager.watchNetwork', () => {
  const online = { isConnected: true, isInternetReachable: true }
  const offline = { isConnected: false, isInternetReachable: false }

  const watch = () => {
    const manager = new TrackingManager()
    const flush = jest.spyOn(manager, 'flush').mockResolvedValue(undefined)
    const stop = manager.watchNetwork()
    return { flush, stop }
  }

  it('sends the kept events when the network comes back', () => {
    const { flush, stop } = watch()
    mockNetListener?.(offline)
    mockNetListener?.(online)
    expect(flush).toHaveBeenCalledTimes(1)
    stop()
  })

  it('does not send on the first report or while it stays online', () => {
    const { flush, stop } = watch()
    mockNetListener?.(online)
    mockNetListener?.(online)
    expect(flush).not.toHaveBeenCalled()
    stop()
  })

  it('stops listening when asked', () => {
    const { stop } = watch()
    stop()
    expect(mockNetListener).toBeUndefined()
  })
})
