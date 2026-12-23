import { createElement } from 'react'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { TimerStatus } from '@/utils/enums'
import useCountDownTimer from '../useCountDownTimer'

const mockClock = { synced: false, syncAttempted: false, unsure: false }
const mockGetServerNow = () => Date.now()
jest.mock('@/hooks/useServerTime', () => ({
  __esModule: true,
  default: () => ({
    getServerNow: mockGetServerNow,
    synced: mockClock.synced,
    syncAttempted: mockClock.syncAttempted,
    isClockUnsure: () => mockClock.unsure
  })
}))
jest.mock('@/utils/helpers', () => jest.requireActual('@/utils/helpers/times'))

const NOW = Date.UTC(2026, 11, 23, 10, 0, 0)
const playAudio = jest.fn()
let result: number | undefined
let root: ReactTestRenderer

const Host = () => {
  // Started 40 minutes ago with a 30-minute duration: time is up.
  result = useCountDownTimer({
    isLoading: false,
    startTime: new Date(NOW - 40 * 60_000).toISOString(),
    duration: 30 * 60_000,
    runningTime: 0,
    status: TimerStatus.Started,
    playAudio
  } as unknown as Parameters<typeof useCountDownTimer>[0])
  return null
}
const mount = () => act(() => void (root = create(createElement(Host))))
const rerender = () => act(() => root.update(createElement(Host)))

beforeEach(() => {
  jest.useFakeTimers({ now: NOW })
  playAudio.mockClear()
  Object.assign(mockClock, { synced: false, syncAttempted: false, unsure: false })
})
afterEach(() => {
  act(() => root.unmount())
  jest.useRealTimers()
})

it('shows nothing before the first sync', () => {
  mount()
  expect(result).toBeUndefined()
  expect(playAudio).not.toHaveBeenCalled()
})

it('counts without a sound when the sync failed, then plays once synced', () => {
  mockClock.syncAttempted = true
  mount()
  expect(result).toBe(0)
  expect(playAudio).not.toHaveBeenCalled()
  mockClock.synced = true
  rerender()
  expect(playAudio).toHaveBeenCalledWith(0)
})

it('plays nothing while the clock is unsure', () => {
  Object.assign(mockClock, { synced: true, syncAttempted: true, unsure: true })
  mount()
  act(() => void jest.advanceTimersByTime(3000))
  expect(playAudio).not.toHaveBeenCalled()
  mockClock.unsure = false
  act(() => void jest.advanceTimersByTime(1000))
  expect(playAudio).toHaveBeenCalledWith(0)
})
