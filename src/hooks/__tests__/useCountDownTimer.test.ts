import { createElement } from 'react'
import { AppState } from 'react-native'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { ExamStatus } from '@/utils/enums'
import useCountDownTimer from '../useCountDownTimer'

// Like the real hook, getServerNow is one stable function (useCallback with no deps).
let mockClockError = 0
const mockGetServerNow = () => Date.now() + mockClockError
const mockIsClockUnsure = jest.fn(() => false)
const mockResync = jest.fn(() => Promise.resolve())
jest.mock('../useServerTime', () => ({
  __esModule: true,
  default: () => ({ getServerNow: mockGetServerNow, synced: true, syncAttempted: true, isClockUnsure: mockIsClockUnsure, resync: mockResync })
}))

const mockCheckStatus = jest.fn()
jest.mock('../useCheckExamStatus ', () => ({
  __esModule: true,
  default: () => ({ checkStatus: mockCheckStatus })
}))

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }))

// The helpers barrel pulls in AsyncStorage; the hook only needs the real isValidTime.
jest.mock('@/utils/helpers', () => ({
  isValidTime: jest.requireActual('@/utils/helpers/times').isValidTime
}))

const NOW = Date.UTC(2026, 11, 7, 1, 0, 0)
const iso = (ms: number) => new Date(ms).toISOString()
const mockOnFinish = jest.fn()

type Props = Parameters<typeof useCountDownTimer>[0]

// Started 6 minutes ago with a 5-minute duration: time is already up.
const expired: Props = {
  code: 'HrBju',
  status: ExamStatus.InProgress,
  startTime: iso(NOW - 6 * 60_000),
  duration: 300,
  studentExamSessionId: 1,
  onFinish: mockOnFinish
}

const setup = (props: Props) => {
  const ref: { current?: number } = {}
  const Host = (p: Props) => {
    ref.current = useCountDownTimer(p)
    return null
  }
  let renderer: ReactTestRenderer
  act(() => {
    renderer = create(createElement(Host, props))
  })
  return {
    result: () => ref.current,
    update: (next: Props) => act(() => renderer.update(createElement(Host, next)))
  }
}

// react-native's jest mock of AppState has no currentState; the app is in the foreground here.
beforeAll(() => {
  Object.assign(AppState, { currentState: 'active' })
})

beforeEach(() => {
  jest.useFakeTimers({ now: NOW })
  mockCheckStatus.mockClear()
  mockOnFinish.mockClear()
  mockClockError = 0
  mockIsClockUnsure.mockReset().mockReturnValue(false)
  mockResync.mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  jest.useRealTimers()
})

it('polls again when a second expired exam is opened in the same screen instance', () => {
  const h = setup(expired)
  expect(mockCheckStatus).toHaveBeenCalledTimes(1)
  expect(mockCheckStatus).toHaveBeenLastCalledWith(expect.objectContaining({ code: 'HrBju', studentSessionId: 1 }))

  h.update({ ...expired, status: ExamStatus.Completed }) // getCheckStatus marks it Completed
  h.update({ ...expired, status: undefined }) // handleClear → exam undefined
  h.update(expired) // entered again while the server still says InProgress

  expect(mockCheckStatus).toHaveBeenCalledTimes(2)
})

it('returns undefined when the exam is not running', () => {
  const h = setup(expired)
  h.update({ ...expired, status: ExamStatus.Completed })
  expect(h.result()).toBeUndefined()
})

it('keeps remainTime while paused', () => {
  const h = setup({
    ...expired,
    startTime: iso(NOW - 60_000),
    status: ExamStatus.Paused,
    lastPausedAt: iso(NOW - 10_000)
  })
  expect(h.result()).toBe(250) // 300 - (60 - 10)
})

it('polls once when a running exam reaches zero', () => {
  const h = setup({ ...expired, startTime: iso(NOW - 295_000) })
  expect(h.result()).toBe(5)
  act(() => {
    jest.advanceTimersByTime(6_000)
  })
  expect(h.result()).toBe(0)
  expect(mockCheckStatus).toHaveBeenCalledTimes(1)
})

it('counts down again after a restart', () => {
  const h = setup(expired)
  h.update({ ...expired, status: ExamStatus.Completed })
  h.update({ ...expired, startTime: iso(NOW) })
  expect(h.result()).toBe(300)
})

it('guest calls onFinish, not checkStatus', () => {
  setup({ ...expired, isCheckStatus: false })
  expect(mockOnFinish).toHaveBeenCalledTimes(1)
  expect(mockCheckStatus).not.toHaveBeenCalled()
})

it('freezes on a second pause when only the pause time has a Z', () => {
  const h = setup({
    ...expired,
    startTime: iso(NOW - 60_000),
    status: ExamStatus.Paused,
    lastResumedAt: iso(NOW - 30_000).replace('Z', ''),
    lastPausedAt: iso(NOW - 10_000)
  })
  expect(h.result()).toBe(250)
  act(() => {
    jest.advanceTimersByTime(5_000)
  })
  expect(h.result()).toBe(250)
})

const noZ = (ms: number) => iso(ms).replace('Z', '')

it('stays paused when only the resume time has a Z', () => {
  const h = setup({
    ...expired,
    startTime: iso(NOW - 60_000),
    status: ExamStatus.Paused,
    lastResumedAt: iso(NOW - 30_000),
    lastPausedAt: noZ(NOW - 10_000)
  })
  expect(h.result()).toBe(250)
})

it('runs again when only the pause time has a Z', () => {
  const h = setup({
    ...expired,
    startTime: iso(NOW - 60_000),
    totalPausedTime: 20_000,
    lastPausedAt: iso(NOW - 30_000),
    lastResumedAt: noZ(NOW - 10_000)
  })
  expect(h.result()).toBe(260)
})

describe('a 10 minute exam and a clock 1 hour ahead', () => {
  const short: Props = { ...expired, startTime: iso(NOW - 60_000), duration: 600 }
  const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })
  beforeEach(() => {
    mockClockError = 3_600_000
  })

  it('counts on with the right time once the clock is corrected', async () => {
    const h = setup(short)
    expect(h.result()).toBe(0)
    mockClockError = 0
    await advance(1000)
    expect(h.result()).toBe(539)
    await advance(540_000)
    expect(h.result()).toBe(0)
    expect(mockCheckStatus).toHaveBeenCalledTimes(2)
  })

  it('stays at zero when a correction gives only a second or two back', async () => {
    const h = setup({ ...expired, startTime: iso(NOW - 298_000) })
    expect(h.result()).toBe(0)
    mockClockError = 0
    await advance(1000)
    expect(h.result()).toBe(0)
    expect(mockCheckStatus).toHaveBeenCalledTimes(1)
  })

  it('a guest exam asks for the time before it ends on an unsure clock', async () => {
    mockIsClockUnsure.mockReturnValue(true)
    mockResync.mockImplementation(async () => { mockClockError = 0 })
    const h = setup({ ...short, isCheckStatus: false })
    await advance(0)
    expect(mockOnFinish).not.toHaveBeenCalled()
    expect(h.result()).toBe(540)
  })

  it('a guest exam still ends when the time cannot be confirmed', async () => {
    mockIsClockUnsure.mockReturnValue(true)
    mockResync.mockRejectedValue(new Error('Server time not confirmed'))
    setup({ ...short, isCheckStatus: false })
    await advance(0)
    expect(mockResync).toHaveBeenCalledTimes(1)
    expect(mockOnFinish).toHaveBeenCalledTimes(1)
  })
})
