import type * as ServerTimeModule from '../useServerTime'
import type * as GuestSessionModule from '@/containers/GuestExam/utils/guestSession'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('@/services/api/timeService', () => ({ getTimeServerApi: jest.fn() }))
type NetListener = (state: { isConnected: boolean | null }) => void
let mockNetListeners: NetListener[] = []
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    addEventListener: jest.fn((listener: NetListener) => {
      mockNetListeners.push(listener)
      return () => {
        mockNetListeners = mockNetListeners.filter(l => l !== listener)
      }
    })
  }
}))

type Hook = ReturnType<typeof ServerTimeModule.default>

const T = Date.UTC(2026, 11, 14, 9, 0, 0)
const START = Date.UTC(2026, 11, 14, 8, 0, 0)
// performance.now() is mocked from the (fake) device clock plus perfShift, so a device clock change can be
// undone for the monotonic clock only.
let perfShift = 0

const load = () => {
  jest.resetModules()
  const React = require('react') as typeof import('react')
  const { act, create } = require('react-test-renderer') as typeof import('react-test-renderer')
  const storageModule = require('@react-native-async-storage/async-storage')
  const storage: { setItem: (key: string, value: string) => Promise<void>; getItem: (key: string) => Promise<string | null> } =
    storageModule.default ?? storageModule
  const AsyncStorage = storage
  const serverTime = require('../useServerTime') as typeof ServerTimeModule
  const guest = require('@/containers/GuestExam/utils/guestSession') as typeof GuestSessionModule
  const getTime = (require('@/services/api/timeService') as { getTimeServerApi: jest.Mock }).getTimeServerApi
  const result: { current: Hook | undefined } = { current: undefined }
  const Probe = () => {
    result.current = serverTime.default()
    return null
  }
  const mount = async () => {
    let renderer: ReturnType<typeof create> | undefined
    await act(async () => {
      renderer = create(React.createElement(Probe))
      await jest.advanceTimersByTimeAsync(0)
    })
    return async () => {
      await act(async () => {
        renderer?.unmount()
      })
    }
  }
  const advance = async (ms: number) => {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(ms)
    })
  }
  return { act, AsyncStorage, storage, serverTime, guest, getTime, result, mount, advance }
}

beforeEach(() => {
  mockNetListeners = []
  perfShift = 0
  jest.useFakeTimers({ doNotFake: ['performance'] })
  jest.setSystemTime(START)
  jest.spyOn(performance, 'now').mockImplementation(() => Date.now() + perfShift - START)
})

afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

describe('useServerTime', () => {
  it('does not call auth/time with no token, no guest session and no academy', async () => {
    const { getTime, result, mount } = load()
    getTime.mockResolvedValue({ data: { serverTime: T } })

    await mount()

    expect(getTime).not.toHaveBeenCalled()
    expect(result.current?.syncAttempted).toBe(true)
    expect(result.current?.synced).toBe(false)
  })

  it('syncs once a guest session is saved', async () => {
    const { act, getTime, guest, result, mount } = load()
    getTime.mockResolvedValue({ data: { serverTime: T } })
    await mount()
    expect(getTime).not.toHaveBeenCalled()

    await act(async () => {
      guest.setGuestSession({ token: 'tok', code: 'ABC', domain: 'eum', isLearningSpace: false })
      await jest.advanceTimersByTimeAsync(0)
    })

    expect(getTime).toHaveBeenCalledTimes(1)
    expect(result.current?.synced).toBe(true)
  })

  // At app start the request can wait seconds before it leaves the phone: half of that is the possible error.
  it('syncs again soon after a slow first answer, and keeps the better time', async () => {
    const { AsyncStorage, getTime, serverTime, mount, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    const answerAfter = (wait: number) => () =>
      new Promise(resolve => setTimeout(() => resolve({ data: { serverTime: T + Date.now() - START } }), wait))
    getTime.mockImplementationOnce(answerAfter(4000)).mockImplementation(answerAfter(100))

    await mount()
    await advance(4000)
    expect(serverTime.getServerNow() - (T + 4000)).toBe(2000)

    await advance(6500)
    expect(getTime).toHaveBeenCalledTimes(2)
    expect(Math.abs(serverTime.getServerNow() - (T + Date.now() - START))).toBeLessThanOrEqual(100)
  })

  it('stops asking early on a network that stays slow', async () => {
    const { AsyncStorage, getTime, mount, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    getTime.mockImplementation(
      () => new Promise(resolve => setTimeout(() => resolve({ data: { serverTime: T + Date.now() - START } }), 4000))
    )
    await mount()
    await advance(4 * 60 * 1000)

    expect(getTime).toHaveBeenCalledTimes(4)
  })

  it('keeps server time when the device clock is changed after the sync', async () => {
    const { AsyncStorage, getTime, result, mount, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    getTime.mockResolvedValueOnce({ data: { serverTime: T } }).mockResolvedValue({ data: { serverTime: T + 5000 } })
    await mount()
    expect(getTime).toHaveBeenCalledTimes(1)
    expect(result.current?.synced).toBe(true)

    // The user moves the device clock 10 minutes back; the monotonic clock keeps going.
    const now = Date.now()
    jest.setSystemTime(now - 10 * 60 * 1000)
    perfShift += 10 * 60 * 1000
    await advance(1000)

    const serverNow = result.current!.getServerNow()
    expect(Math.abs(serverNow - (T + 1000))).toBeLessThanOrEqual(50)

    // The next clock check sees the device clock and the monotonic clock apart by > 2 s: one resync.
    await advance(5000)
    expect(getTime).toHaveBeenCalledTimes(2)
  })

  it('syncs as soon as the network is back when it never synced', async () => {
    const { act, AsyncStorage, getTime, result, mount, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    getTime.mockRejectedValue(new Error('Network Error'))
    await mount()
    // Out of retries (1 + 2 + 4 + 8 s).
    await advance(15000)
    expect(getTime).toHaveBeenCalledTimes(5)
    expect(result.current?.synced).toBe(false)
    expect(result.current?.syncAttempted).toBe(true)

    getTime.mockReset()
    getTime.mockResolvedValue({ data: { serverTime: T } })
    await act(async () => {
      mockNetListeners.forEach(listener => listener({ isConnected: true }))
      await jest.advanceTimersByTimeAsync(0)
    })

    expect(getTime).toHaveBeenCalledTimes(1)
    expect(result.current?.synced).toBe(true)
  })

  it('does not call auth/time again while the clock is steady', async () => {
    const { AsyncStorage, getTime, mount, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    getTime.mockResolvedValue({ data: { serverTime: T } })
    await mount()
    expect(getTime).toHaveBeenCalledTimes(1)

    await advance(4 * 60 * 1000)

    expect(getTime).toHaveBeenCalledTimes(1)
  })

  it('keeps counting the sleep time when performance.now() stops during a sleep and the resync fails', async () => {
    const { AsyncStorage, getTime, result, mount, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    getTime.mockResolvedValueOnce({ data: { serverTime: T } }).mockRejectedValue(new Error('Network Error'))
    await mount()
    expect(result.current?.synced).toBe(true)

    // The device sleeps 10 minutes: the wall clock goes on, the monotonic clock does not.
    jest.setSystemTime(Date.now() + 10 * 60 * 1000)
    perfShift -= 10 * 60 * 1000
    await advance(5000)

    expect(getTime).toHaveBeenCalledTimes(2)
    expect(Math.abs(result.current!.getServerNow() - (T + 10 * 60 * 1000 + 5000))).toBeLessThanOrEqual(50)
    expect(result.current?.synced).toBe(true)
  })

  it('retries from the clock check while it never synced, after the failed-run backoff', async () => {
    const { AsyncStorage, getTime, result, mount, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    getTime.mockRejectedValue(new Error('Network Error'))
    await mount()
    await advance(15000)
    expect(getTime).toHaveBeenCalledTimes(5)

    getTime.mockReset()
    getTime.mockResolvedValue({ data: { serverTime: T } })
    // Within the backoff: no call.
    await advance(30000)
    expect(getTime).not.toHaveBeenCalled()
    // After it (60 s), the next clock check syncs, well before the 5-minute resync.
    await advance(35000)
    expect(getTime).toHaveBeenCalledTimes(1)
    expect(result.current?.synced).toBe(true)
  })

  it('drops a server time when the device slept while the request was in flight', async () => {
    const { AsyncStorage, getTime, result, mount, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    getTime
      .mockImplementationOnce(async () => {
        // A 10-minute sleep during the request: the wall clock goes on, the monotonic clock does not.
        jest.setSystemTime(Date.now() + 10 * 60 * 1000)
        perfShift -= 10 * 60 * 1000
        return { data: { serverTime: T } }
      })
      .mockResolvedValue({ data: { serverTime: T + 10 * 60 * 1000 } })
    await mount()
    expect(result.current?.synced).toBe(false)

    // The stale answer is not used; the retry (1 s) takes the fresh one.
    await advance(1000)
    expect(getTime).toHaveBeenCalledTimes(2)
    expect(result.current?.synced).toBe(true)
    expect(Math.abs(result.current!.getServerNow() - (T + 10 * 60 * 1000))).toBeLessThanOrEqual(50)
  })

  it('takes a slow first reply (10 s round trip) as the first sync on a slow network', async () => {
    const { AsyncStorage, getTime, result, mount, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    getTime.mockImplementation(
      () =>
        new Promise(resolve => {
          // The server stamps its time halfway through a 10 s round trip.
          setTimeout(() => resolve({ data: { serverTime: T + 5000 } }), 10000)
        })
    )
    await mount()
    await advance(10000)

    expect(getTime).toHaveBeenCalledTimes(1)
    expect(getTime).toHaveBeenCalledWith(30000)
    expect(result.current?.synced).toBe(true)
    expect(Math.abs(result.current!.getServerNow() - (T + 10000))).toBeLessThanOrEqual(50)
  })

  it('keeps the 5 s rule once synced', async () => {
    const { AsyncStorage, getTime, result, mount, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    getTime.mockResolvedValueOnce({ data: { serverTime: T } })
    await mount()
    expect(result.current?.synced).toBe(true)

    getTime.mockReset()
    getTime.mockImplementation(
      () =>
        new Promise(resolve => {
          setTimeout(() => resolve({ data: { serverTime: T + 60 * 60 * 1000 } }), 10000)
        })
    )
    // The 5-minute resync gets a 10 s reply: dropped, the clock stays on the first sync.
    await advance(5 * 60 * 1000 + 10000)
    expect(getTime).toHaveBeenCalledWith(5000)
    expect(Math.abs(result.current!.getServerNow() - (T + 5 * 60 * 1000 + 10000))).toBeLessThanOrEqual(50)
  })

  it('does not read the session storage at every clock check while there is no session', async () => {
    const { storage, getTime, mount, advance } = load()
    const getItem = jest.spyOn(storage, 'getItem')
    await mount()
    const readsAfterMount = getItem.mock.calls.length
    expect(readsAfterMount).toBeGreaterThan(0)

    await advance(30000)

    expect(getItem.mock.calls.length).toBe(readsAfterMount)
    expect(getTime).not.toHaveBeenCalled()
  })

  it('retryNow wakes the wait between retries', async () => {
    const { act, AsyncStorage, getTime, result, mount, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    getTime.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue({ data: { serverTime: T } })
    await mount()
    expect(getTime).toHaveBeenCalledTimes(1)
    expect(result.current?.synced).toBe(false)
    // Waiting between tries: nothing is in flight, so the Retry button is usable.
    expect(result.current?.syncing).toBe(false)

    await act(async () => {
      void result.current!.retryNow()
    })
    await advance(0)

    // The second try runs now, not after the 1 s retry wait.
    expect(getTime).toHaveBeenCalledTimes(2)
    expect(result.current?.synced).toBe(true)
  })

  it('retryNow ignores the failed-run backoff', async () => {
    const { act, AsyncStorage, getTime, result, mount, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    getTime.mockRejectedValue(new Error('Network Error'))
    await mount()
    await advance(15000)
    expect(getTime).toHaveBeenCalledTimes(5)
    expect(result.current?.syncAttempted).toBe(true)
    expect(result.current?.synced).toBe(false)

    getTime.mockReset()
    getTime.mockResolvedValue({ data: { serverTime: T } })
    await act(async () => {
      void result.current!.retryNow()
    })
    await advance(0)

    // Now, not after the 60 s backoff.
    expect(getTime).toHaveBeenCalledTimes(1)
    expect(result.current?.synced).toBe(true)
  })

  it('syncing is false during the failed-run backoff', async () => {
    const { AsyncStorage, getTime, result, mount, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    getTime.mockRejectedValue(new Error('Network Error'))
    await mount()
    await advance(15000)
    expect(getTime).toHaveBeenCalledTimes(5)
    expect(result.current?.syncing).toBe(false)
  })

  it('syncing is true while a sync runs', async () => {
    const { AsyncStorage, getTime, result, mount, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    let reply: ((value: { data: { serverTime: number } }) => void) | undefined
    getTime.mockImplementation(
      () =>
        new Promise(resolve => {
          reply = resolve
        })
    )
    await mount()
    expect(getTime).toHaveBeenCalledTimes(1)
    expect(result.current?.syncing).toBe(true)

    reply!({ data: { serverTime: T } })
    await advance(0)

    expect(result.current?.synced).toBe(true)
    expect(result.current?.syncing).toBe(false)
  })

  it('retryNow does not start a second request', async () => {
    const { act, AsyncStorage, getTime, result, mount } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    getTime.mockImplementation(() => new Promise(() => undefined))
    await mount()
    expect(getTime).toHaveBeenCalledTimes(1)
    expect(result.current?.syncing).toBe(true)

    await act(async () => {
      void result.current!.retryNow()
      void result.current!.retryNow()
      void result.current!.retryNow()
      await jest.advanceTimersByTimeAsync(0)
    })

    expect(getTime).toHaveBeenCalledTimes(1)
  })

  it('stops its timers when the last hook unmounts and starts them again on the next mount', async () => {
    const { AsyncStorage, getTime, mount, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    getTime.mockResolvedValue({ data: { serverTime: T } })
    const unmount = await mount()
    expect(getTime).toHaveBeenCalledTimes(1)

    await unmount()
    await advance(10 * 60 * 1000)
    expect(getTime).toHaveBeenCalledTimes(1)

    await mount()
    expect(getTime).toHaveBeenCalledTimes(2)
    await advance(5 * 60 * 1000)
    expect(getTime).toHaveBeenCalledTimes(3)
  })
})

describe('a device clock change on a 10 minute exam', () => {
  const HOUR = 60 * 60 * 1000
  let appStateListeners: ((state: string) => void)[] = []

  const loadActive = async () => {
    const app = load()
    // resetModules gives the hook its own react-native.
    const { AppState: state } = require('react-native') as typeof import('react-native')
    Object.assign(state, { currentState: 'active' })
    appStateListeners = []
    jest.spyOn(state, 'addEventListener').mockImplementation(((_: string, cb: (next: string) => void) => {
      appStateListeners.push(cb)
      return { remove: () => undefined }
    }) as typeof state.addEventListener)
    const go = (next: string) => app.act(async () => {
      appStateListeners.forEach(cb => cb(next))
      await jest.advanceTimersByTimeAsync(0)
    })
    await app.AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    app.getTime.mockResolvedValueOnce({ data: { serverTime: T } }).mockRejectedValue(new Error('Network Error'))
    await app.mount()
    const offBy = (expected: number) => Math.abs(app.result.current!.getServerNow() - expected)
    return { ...app, go, offBy }
  }
  // The device clock moves, performance.now() does not.
  const setClock = (ms: number) => {
    jest.setSystemTime(Date.now() + ms)
    perfShift -= ms
  }

  it('in the foreground keeps the time, and asks for it again until it gets it', async () => {
    const { getTime, advance, offBy } = await loadActive()
    await advance(6000)
    setClock(HOUR)
    await advance(60_000)
    expect(offBy(T + 66_000)).toBeLessThanOrEqual(50)
    expect(getTime.mock.calls.length).toBeGreaterThan(1)
    getTime.mockReset()
    getTime.mockImplementation(async () => ({ data: { serverTime: T + 66_000 + 90_000 } }))
    await advance(90_000)
    expect(getTime).toHaveBeenCalledTimes(1)
  })

  it('a change in the foreground is not counted as a sleep after the next background', async () => {
    const { go, advance, offBy } = await loadActive()
    await advance(6000)
    setClock(HOUR)
    await go('background')
    await advance(3000)
    await go('active')
    expect(offBy(T + 9000)).toBeLessThanOrEqual(50)
  })

  it('clock set ahead and back in the foreground, then a real sleep: only the sleep counts', async () => {
    const { go, advance, offBy } = await loadActive()
    await advance(6000)
    setClock(HOUR)
    await advance(10_000)
    setClock(-HOUR)
    await advance(10_000)
    await go('background')
    setClock(120_000)
    await go('active')
    expect(offBy(T + 26_000 + 120_000)).toBeLessThanOrEqual(50)
  })

  it('a change in the background looks like a sleep until the next sync', async () => {
    const { go, getTime, advance, result, offBy } = await loadActive()
    await advance(6000)
    await go('background')
    setClock(HOUR)
    await go('active')
    expect(offBy(T + 6000 + HOUR)).toBeLessThanOrEqual(50)
    expect(result.current!.isClockUnsure()).toBe(true)
    getTime.mockReset()
    getTime.mockResolvedValue({ data: { serverTime: T + 7000 } })
    await advance(1000)
    expect(offBy(T + 7000)).toBeLessThanOrEqual(50)
    expect(result.current!.isClockUnsure()).toBe(false)
  })

  it('a jump seen offline is corrected as soon as the network is back', async () => {
    const { act, go, getTime, advance, offBy } = await loadActive()
    await advance(6000)
    await go('background')
    setClock(HOUR)
    await go('active')
    // Out of retries: the next one would wait 60 s.
    await advance(20_000)
    getTime.mockReset()
    getTime.mockResolvedValue({ data: { serverTime: T + 26_000 } })
    await act(async () => {
      mockNetListeners.forEach(listener => listener({ isConnected: true }))
      await jest.advanceTimersByTimeAsync(0)
    })
    expect(offBy(T + 26_000)).toBeLessThanOrEqual(50)
    // The time is known: another network event asks for nothing.
    mockNetListeners.forEach(listener => listener({ isConnected: true }))
    await advance(0)
    expect(getTime).toHaveBeenCalledTimes(1)
  })

  it('resync fails while the time after a jump is not confirmed', async () => {
    const { advance, result } = await loadActive()
    await advance(6000)
    setClock(HOUR)
    await advance(5000)
    const failed = expect(result.current!.resync()).rejects.toThrow('Server time not confirmed')
    await advance(20_000)
    await failed
  })

  it('resyncServerTime, for a send with no screen, fails while the time was never read', async () => {
    const { AsyncStorage, getTime, serverTime, advance } = load()
    await AsyncStorage.setItem('ACCESS_TOKEN', 'token')
    getTime.mockRejectedValue(new Error('Network Error'))
    const failed = expect(serverTime.resyncServerTime()).rejects.toThrow('Server time not confirmed')
    await advance(15_000)
    await failed
    getTime.mockResolvedValue({ data: { serverTime: T } })
    await expect(serverTime.resyncServerTime()).resolves.toBeUndefined()
  })

  it('resyncServerTime lets a guest with no session go on: there is no time to read for it', async () => {
    const { AsyncStorage, getTime, serverTime } = load()
    await (AsyncStorage as any).clear()
    await expect(serverTime.resyncServerTime()).resolves.toBeUndefined()
    expect(getTime).not.toHaveBeenCalled()
  })
})
