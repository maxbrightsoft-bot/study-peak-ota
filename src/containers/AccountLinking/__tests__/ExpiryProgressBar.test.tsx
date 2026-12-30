import { createElement } from 'react'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import ExpiryProgressBar from '../components/ExpiryProgressBar'

// The repo's react-test-renderer types do not declare toJSON.
type Rendered = ReactTestRenderer & { toJSON: () => unknown }

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, opts?: { time?: string }) => `${key} ${opts?.time}` })
}))
const mockClock = { now: 0, synced: false }
jest.mock('@/hooks/useServerTime', () => ({
  __esModule: true,
  default: () => ({ synced: mockClock.synced }),
  getServerNow: () => mockClock.now
}))

const EXPIRY = '2026-12-30T10:00:00'
const EXPIRY_MS = Date.UTC(2026, 11, 30, 10)

let renderer: Rendered | undefined
beforeEach(() => jest.useFakeTimers())
afterEach(() => {
  act(() => renderer?.unmount())
  renderer = undefined
  jest.useRealTimers()
})

test('never expires on an unsynced clock; expires once by the server time after the sync', () => {
  const onExpire = jest.fn()
  const element = () => createElement(ExpiryProgressBar, { expiredTime: EXPIRY, onExpire })
  // The device clock is ten minutes ahead
  mockClock.now = EXPIRY_MS + 10 * 60 * 1000
  mockClock.synced = false
  act(() => {
    renderer = create(element()) as unknown as Rendered
  })
  act(() => void jest.advanceTimersByTime(3000))
  expect(onExpire).not.toHaveBeenCalled()
  expect(JSON.stringify(renderer?.toJSON())).toContain('--:--')

  mockClock.now = EXPIRY_MS - 2000
  mockClock.synced = true
  act(() => renderer?.update(element()))
  expect(JSON.stringify(renderer?.toJSON())).toContain('00:02')
  expect(onExpire).not.toHaveBeenCalled()

  mockClock.now = EXPIRY_MS
  act(() => void jest.advanceTimersByTime(3000))
  expect(onExpire).toHaveBeenCalledTimes(1)
})
