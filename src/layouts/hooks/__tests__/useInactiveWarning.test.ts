import { createElement } from 'react'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { INACTIVITY_LIMIT, INTERVAL_INACTIVITY_LIMIT } from '../../configs/constants'
import useInactiveWarning from '../useInactiveWarning'

let mockJump = 0
jest.mock('@/hooks/useServerTime', () => ({
  __esModule: true,
  default: () => ({ getServerNow: () => Date.now() + mockJump })
}))
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('@/utils/audio', () => ({
  createAppAudioPlayer: jest.fn(async () => ({})),
  replayAppAudioPlayer: jest.fn(async () => {}),
  stopAppAudioPlayer: jest.fn(async () => {}),
  stopAndReleaseAppAudioPlayer: jest.fn(async () => {})
}))

jest.mock('../../assets/warning.mp3', () => 1, { virtual: true })

const onLimitReached = jest.fn()
let showWarning = false
let root: ReactTestRenderer
const Host = () => {
  showWarning = useInactiveWarning(true, onLimitReached).showWarning
  return null
}

beforeEach(async () => {
  jest.useFakeTimers()
  mockJump = 0
  await act(async () => void (root = create(createElement(Host))))
})
afterEach(() => {
  act(() => root.unmount())
  jest.useRealTimers()
})

it('a clock jump is not inactivity', async () => {
  mockJump = 2 * 60 * 60_000
  await act(async () => void (await jest.advanceTimersByTimeAsync(2 * INTERVAL_INACTIVITY_LIMIT)))
  expect(showWarning).toBe(false)
  expect(onLimitReached).not.toHaveBeenCalled()
})

it('still warns after the inactivity limit', async () => {
  await act(async () => void (await jest.advanceTimersByTimeAsync(INACTIVITY_LIMIT + INTERVAL_INACTIVITY_LIMIT)))
  expect(showWarning).toBe(true)
})
