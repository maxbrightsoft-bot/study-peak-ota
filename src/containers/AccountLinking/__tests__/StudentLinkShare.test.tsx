import { createElement } from 'react'
import { AppState } from 'react-native'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import StudentLinkShare from '../view/StudentLinkShare'

// The repo's react-test-renderer types do not declare these.
type TestNode = {
  props: { onPress?: () => unknown; children?: unknown }
  findAll: (predicate: (node: TestNode) => boolean) => TestNode[]
  findAllByType: (type: unknown) => TestNode[]
}
type Rendered = ReactTestRenderer & { root: TestNode; toJSON: () => unknown }

const mockT = (key: string) => key
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }))
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
let mockFocusEffect: () => () => void = () => () => {}
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => () => void) => {
    mockFocusEffect = effect
  }
}))
jest.mock('@/utils/helpers', () => ({ toast: { error: jest.fn() }, getMessageFromError: () => 'error' }))
const mockClock = { now: 0, synced: true }
jest.mock('@/hooks/useServerTime', () => ({
  __esModule: true,
  default: () => ({ synced: mockClock.synced }),
  getServerNow: () => mockClock.now
}))
jest.mock('@/store/useAuthStore', () => {
  const state = { user: { email: 's@test.dev', superId: 1 }, setLoading: jest.fn() }
  return { __esModule: true, default: (selector: (s: object) => unknown) => selector(state) }
})
jest.mock('@/store/useAccountLinkingStore', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { create: createStore } = require('zustand')
  const store = createStore((set: (s: object) => void) => ({
    linkKey: null,
    expiredTime: null,
    studentEmail: 's@test.dev',
    setLinkKey: (linkKey: string) => set({ linkKey }),
    setLinkData: (data: { expiredTime: string }) => set({ expiredTime: data.expiredTime }),
    setStudentEmail: jest.fn(),
    clearLinkData: () => set({ linkKey: null, expiredTime: null })
  }))
  return {
    __esModule: true,
    default: store,
    buildAccountLinkingChannelName: () => 'channel',
    waitForPusherSubscribed: () => Promise.resolve(true)
  }
})
jest.mock('../apiClients', () => ({ generateLinkCodeApi: jest.fn(), regenerateLinkCodeApi: jest.fn() }))
const { default: mockStore } = jest.requireMock('@/store/useAccountLinkingStore')
const { generateLinkCodeApi: mockGenerate, regenerateLinkCodeApi: mockRegenerate } = jest.requireMock('../apiClients')
jest.mock('../components/Navbar', () => ({ __esModule: true, default: () => null }))
jest.mock('../components/BiometricGate', () => ({
  __esModule: true,
  default: ({ children }: { children: unknown }) => children
}))
let mockShownCode = ''
jest.mock('../components/CodeInput', () => ({
  __esModule: true,
  default: ({ value }: { value: string }) => {
    mockShownCode = value
    return null
  }
}))

const START = Date.UTC(2026, 11, 30, 10)
const reply = (code: string, expiredTime = '2026-12-30T10:05:00') => ({
  data: { data: { code, key: `key-${code}`, image: 'qr', expiredTime } }
})
let appStateListener: (state: string) => void = () => {}
let renderer: Rendered
let blurEffect: () => void

const focus = () => act(async () => void (blurEffect = mockFocusEffect()))
const blur = () => act(async () => blurEffect())
const mount = async () => {
  await act(async () => {
    renderer = create(createElement(StudentLinkShare)) as unknown as Rendered
  })
  await focus()
}
const reissue = () => {
  const button = renderer.root.findAll(
    (n) => typeof n.props.onPress === 'function' && n.findAll((c) => c.props.children === 'reissue_code').length > 0
  )
  return act(async () => void button[button.length - 1].props.onPress?.())
}
const tick = () => act(async () => void jest.advanceTimersByTime(1000))
const deferred = () => {
  let resolve: (value: unknown) => void = () => {}
  let reject: (error: Error) => void = () => {}
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  mockClock.now = START
  mockClock.synced = true
  mockGenerate.mockReset().mockResolvedValue(reply('AAAAAA'))
  mockRegenerate.mockReset()
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListener = listener as typeof appStateListener
    return { remove: jest.fn() }
  })
})
afterEach(async () => {
  await act(async () => renderer.unmount())
  jest.useRealTimers()
})

test('an expired code is hidden when regenerating fails, and fetched again in the foreground', async () => {
  mockRegenerate.mockRejectedValue(new Error('Network Error'))
  await mount()
  expect(mockShownCode).toBe('AAAAAA')
  mockClock.now = START + 5 * 60 * 1000
  await tick()
  expect(mockRegenerate).toHaveBeenCalledTimes(1)
  expect(mockShownCode).toBe('')
  await tick()
  expect(mockRegenerate).toHaveBeenCalledTimes(1)

  mockGenerate.mockResolvedValue(reply('BBBBBB', '2026-12-30T10:10:00'))
  await act(async () => appStateListener('active'))
  expect(mockShownCode).toBe('BBBBBB')
})

test('an unsynced clock never expires the code', async () => {
  mockClock.synced = false
  mockClock.now = START + 60 * 60 * 1000
  await mount()
  await tick()
  expect(mockShownCode).toBe('AAAAAA')
  expect(mockRegenerate).not.toHaveBeenCalled()
})

test('reissue, automatic regeneration and refocus never overlap', async () => {
  await mount()
  const running = deferred()
  mockRegenerate.mockReturnValue(running.promise)
  await reissue()
  await reissue()
  mockClock.now = START + 5 * 60 * 1000
  await tick()
  await blur()
  await focus()
  expect(mockRegenerate).toHaveBeenCalledTimes(1)
  expect(mockGenerate).toHaveBeenCalledTimes(1)
  await act(async () => running.resolve(reply('CCCCCC', '2026-12-30T10:10:00')))
  expect(mockShownCode).toBe('CCCCCC')
})

test('a regenerated code that arrives after the screen is gone is not stored', async () => {
  await mount()
  const running = deferred()
  mockRegenerate.mockReturnValue(running.promise)
  await reissue()
  await blur()
  await act(async () => renderer.unmount())
  await act(async () => running.resolve(reply('LATEEE')))
  expect(mockStore.getState().linkKey).toBeNull()
})

describe('the server clock never synced', () => {
  const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms))
  beforeEach(() => {
    mockClock.synced = false
    // Useless on purpose: the device clock is an hour ahead.
    mockClock.now = START + 60 * 60 * 1000
  })

  test('counts down from the moment the code was received and replaces it when it runs out', async () => {
    mockRegenerate.mockResolvedValue(reply('BBBBBB'))
    await mount()
    await wait(299 * 1000)
    expect(mockShownCode).toBe('AAAAAA')
    await wait(2000)
    expect(mockRegenerate).toHaveBeenCalledTimes(1)
    expect(mockShownCode).toBe('BBBBBB')
  })

  test("an older code's remaining time comes from the date of the reply", async () => {
    mockRegenerate.mockResolvedValue(reply('BBBBBB'))
    mockGenerate.mockResolvedValue({ ...reply('AAAAAA'), headers: { date: 'Wed, 30 Dec 2026 10:04:20 GMT' } })
    await mount()
    await wait(38 * 1000)
    expect(mockShownCode).toBe('AAAAAA')
    await wait(3000)
    expect(mockShownCode).toBe('BBBBBB')
  })
})

test('refocused before the fetch aborted by the blur settles: waits for it, then fetches once', async () => {
  const aborted = deferred()
  mockGenerate.mockReturnValueOnce(aborted.promise)
  await mount()
  await blur()
  await focus()
  expect(mockGenerate).toHaveBeenCalledTimes(1)
  await act(async () => aborted.resolve(reply('OLDOLD')))
  expect(mockGenerate).toHaveBeenCalledTimes(2)
  expect(mockShownCode).toBe('AAAAAA')
})
