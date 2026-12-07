import { createElement } from 'react'
import { AppState } from 'react-native'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { ExamStatus } from '@/utils/enums'
import useCountDownTimer from '../useCountDownTimer'

// Like the real hook, getServerNow is one stable function (useCallback with no deps).
const mockGetServerNow = () => Date.now()
jest.mock('../useServerTime', () => ({
  __esModule: true,
  default: () => ({ getServerNow: mockGetServerNow, synced: true, syncAttempted: true })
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
