import { createElement } from 'react'
import { AppState } from 'react-native'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { AlarmType, TimerStatus } from '@/utils/enums'
import useAlarm from '../useAlarm'

jest.mock('@/services/api/alarmService', () => ({
  pauseStudentAlarmApi: jest.fn(),
  getAlarmApi: jest.fn(),
  startStudentAlarmApi: jest.fn(),
  toggleAlarmSpeakerApi: jest.fn()
}))
const { pauseStudentAlarmApi: mockPut, getAlarmApi: mockGet, startStudentAlarmApi: mockStart, toggleAlarmSpeakerApi: mockSpeaker } = jest.requireMock('@/services/api/alarmService')
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: jest.requireActual('zustand').create((set: (s: object) => void) => ({
    user: { superId: 1, academyDomain: 'sample' },
    alarm: null,
    setAlarm: (alarm: unknown) => set({ alarm }),
    pusher: null
  }))
}))
const store = jest.requireMock('@/store/useAuthStore').default
const mockClock = { synced: true, unsure: false }
jest.mock('@/hooks/useServerTime', () => ({
  __esModule: true,
  default: () => ({
    getServerNow: () => Date.now(),
    synced: mockClock.synced,
    syncAttempted: true,
    isClockUnsure: () => mockClock.unsure
  })
}))
let mockNet: ((state: object) => void)[] = []
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { addEventListener: (l: (state: object) => void) => (mockNet.push(l), () => {}) }
}))
jest.mock('../useCountDownTimer', () => ({ __esModule: true, default: jest.fn(jest.requireActual('../useCountDownTimer').default) }))
const { default: mockCountDown } = jest.requireMock('../useCountDownTimer')
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('@/utils/helpers', () => ({
  ...jest.requireActual('@/utils/helpers/times'),
  getErrorMessage: () => 'error',
  toast: { error: jest.fn(), show: jest.fn(), dismiss: jest.fn() }
}))
const { toast } = jest.requireMock('@/utils/helpers')
const mockStorage = new Map<string, unknown>()
jest.mock('@/utils/storage', () => ({
  getDataStorage: async (key: string) => mockStorage.get(key) ?? null,
  setDataStorage: async (key: string, value: unknown) => void mockStorage.set(key, value),
  removeDataStorage: async (key: string) => void mockStorage.delete(key)
}))
jest.mock('@/utils/audio', () => ({ pauseAppAudioPlayer: jest.fn(), stopAndReleaseAppAudioPlayer: jest.fn(async () => {}) }))
jest.mock('../../partials/Alarm/audioToastController', () => ({ stopAudioToastSound: jest.fn(async () => {}) }))

const NOW = Date.UTC(2026, 11, 23, 10, 0, 0)
const alarm = {
  id: 5,
  status: TimerStatus.Started,
  startTime: new Date(NOW - 60_000).toISOString(),
  expiryTime: new Date(NOW + 1000).toISOString(),
  duration: 61_000,
  totalRunningTime: 0,
  speakerMode: false,
  rowVersion: 'A'
}
let roots: ReactTestRenderer[] = []
let hook: ReturnType<typeof useAlarm>
const Host = () => {
  hook = useAlarm(false, [])
  return null
}
const mount = () => act(async () => void roots.push(create(createElement(Host))))
const advance = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)))
const report = (isConnected: boolean) => act(async () => mockNet.forEach(l => l({ isConnected, isInternetReachable: isConnected })))

beforeEach(() => {
  jest.useFakeTimers({ now: NOW })
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => {} } as ReturnType<typeof AppState.addEventListener>)
  jest.spyOn(console, 'log').mockImplementation(() => {})
  mockNet = []
  mockStorage.clear()
  roots = []
  mockPut.mockReset()
  mockGet.mockReset()
  mockCountDown.mockImplementation(jest.requireActual('../useCountDownTimer').default)
  Object.values(toast).forEach(fn => (fn as jest.Mock).mockClear())
  Object.assign(mockClock, { synced: true, unsure: false })
  store.setState({ alarm })
})
afterEach(async () => {
  await act(async () => roots.forEach(r => r.unmount()))
  jest.useRealTimers()
  jest.restoreAllMocks()
})

it('sends one stop while offline, then one on reconnect', async () => {
  mockPut.mockRejectedValue(new Error('Network Error'))
  await mount()
  await mount() // several screens use the hook at once
  await report(false)
  await advance(10_000)
  expect(mockPut).toHaveBeenCalledTimes(1)
  expect(toast.error).not.toHaveBeenCalled()

  mockPut.mockResolvedValue({ data: { ...alarm, status: TimerStatus.Stopped, rowVersion: 'B' } })
  await report(true)
  await advance(2000)
  expect(mockPut).toHaveBeenCalledTimes(2)
  expect(store.getState().alarm.status).toBe(TimerStatus.Stopped)
})

it('does not stop before the time is confirmed by the server', async () => {
  mockPut.mockResolvedValue({ data: { ...alarm, status: TimerStatus.Stopped, rowVersion: 'B' } })
  mockClock.synced = false
  await mount()
  await advance(5000)
  expect(mockPut).not.toHaveBeenCalled()
  Object.assign(mockClock, { synced: true, unsure: true })
  await act(async () => store.setState({ alarm: { ...alarm } }))
  await advance(5000)
  expect(mockPut).not.toHaveBeenCalled()
  mockClock.unsure = false
  await advance(2000)
  expect(mockPut).toHaveBeenCalledTimes(1)
})

it('keeps the picked minutes and other toasts when a reload finds no alarm running', async () => {
  const idle = { ...alarm, status: TimerStatus.Stopped }
  store.setState({ alarm: idle })
  mockGet.mockResolvedValue({ data: idle })
  await mount()
  await act(async () => hook.getAlarm())
  await act(async () => hook.alarmClockProps.panelProps.onChange(60))
  toast.dismiss.mockClear()
  await report(false)
  await report(true)
  await advance(0)
  expect(mockGet).toHaveBeenCalledTimes(2)
  expect(hook.alarmClockProps.panelProps.value).toBe(60)
  expect(toast.dismiss).not.toHaveBeenCalled()
})

it('ignores a reload older than the alarm on screen', async () => {
  const started = { ...alarm, expiryTime: new Date(NOW + 600_000).toISOString(), rowVersion: 'AAAAAAAAAAE=' }
  const paused = { ...started, status: TimerStatus.Paused, rowVersion: 'AAAAAAAAAAI=' }
  store.setState({ alarm: paused })
  mockGet.mockResolvedValue({ data: started })
  await mount()
  await act(async () => hook.getAlarm())
  expect(store.getState().alarm).toEqual(paused)
})

it('tells the student the time is up when the clock jumps past the end before the count shows it', async () => {
  store.setState({ alarm: { ...alarm, id: 4 } }) // the end is told once per run
  mockCountDown.mockReturnValue(5)
  mockPut.mockResolvedValue({ data: { ...alarm, status: TimerStatus.Stopped, rowVersion: 'B' } })
  await mount()
  await advance(2000)
  expect(mockPut).toHaveBeenCalledTimes(1)
  expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ remainTime: 0 }))
})

it('gives the automatic stop a time limit, so a request that hangs cannot block the next try', async () => {
  store.setState({ alarm: { ...alarm, rowVersion: 'hangs' } }) // failures are remembered per row version
  mockPut.mockRejectedValue(new Error('timeout'))
  await mount()
  await advance(2000)
  expect(mockPut).toHaveBeenCalledWith(expect.anything(), { timeout: 15_000 })
})

it('stays silent when the automatic stop fails, and reloads the alarm only when it was refused', async () => {
  store.setState({ alarm: { ...alarm, rowVersion: 'refused' } })
  mockGet.mockResolvedValue({ data: { ...alarm, status: TimerStatus.Stopped, rowVersion: 'B' } })
  mockPut.mockRejectedValue({ response: { status: 503 } })
  await mount()
  await advance(2000)
  expect(mockGet).not.toHaveBeenCalled()
  mockPut.mockRejectedValue({ response: { status: 420 } })
  await advance(31_000)
  expect(mockPut).toHaveBeenCalledTimes(2)
  expect(mockGet).toHaveBeenCalledTimes(1)
  expect(store.getState().alarm.status).toBe(TimerStatus.Stopped)
  expect(toast.error).not.toHaveBeenCalled()
})

it('keeps the end notice on screen when the automatic stop succeeds at once', async () => {
  const running = { ...alarm, id: 9 }
  store.setState({ alarm: running })
  mockPut.mockResolvedValue({ data: { ...running, status: TimerStatus.Stopped, rowVersion: 'B' } })
  await mount()
  await mount() // the other screens get the stopped alarm too
  toast.dismiss.mockClear()
  await advance(5000)
  expect(store.getState().alarm.status).toBe(TimerStatus.Stopped)
  expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ remainTime: 0 }))
  expect(toast.dismiss).not.toHaveBeenCalled()
})

it('keeps the end notice when the stop answer has no Z in its start time', async () => {
  const running = { ...alarm, id: 10 }
  store.setState({ alarm: running })
  mockPut.mockResolvedValue({ data: { ...running, startTime: running.startTime.replace('Z', ''), status: TimerStatus.Stopped, rowVersion: 'B' } })
  await mount()
  toast.dismiss.mockClear()
  await advance(5000)
  expect(store.getState().alarm.status).toBe(TimerStatus.Stopped)
  expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ remainTime: 0 }))
  expect(toast.dismiss).not.toHaveBeenCalled()
})

it('closes the notice when the student or another device stops the alarm', async () => {
  const running = { ...alarm, id: 6, expiryTime: new Date(NOW + 600_000).toISOString(), duration: 660_000 }
  store.setState({ alarm: running })
  mockPut.mockResolvedValue({ data: { ...running, status: TimerStatus.Stopped, rowVersion: 'B' } })
  mockGet.mockResolvedValue({ data: { ...running, status: TimerStatus.Stopped, rowVersion: 'B' } })
  await mount()
  await act(async () => hook.getAlarm())
  expect(toast.dismiss).toHaveBeenCalled()
})

it('lets the student pause while a background reload is slow, and ignores its late answer', async () => {
  const running = { ...alarm, id: 7, expiryTime: new Date(NOW + 600_000).toISOString(), duration: 660_000, rowVersion: 'AAAAAAAAAAE=' }
  const paused = { ...running, status: TimerStatus.Paused, totalRunningTime: 60_000, rowVersion: 'AAAAAAAAAAI=' }
  store.setState({ alarm: running })
  mockGet.mockResolvedValueOnce({ data: running })
  await mount()
  await act(async () => hook.getAlarm())
  let answer: (res: object) => void = () => {}
  mockGet.mockReturnValue(new Promise(resolve => (answer = resolve)))
  await report(false)
  await report(true)
  await advance(0)
  expect(mockGet).toHaveBeenCalledTimes(2)
  expect(hook.alarmClockProps.isLoading).toBe(false)
  mockPut.mockResolvedValue({ data: paused })
  await act(async () => hook.alarmClockProps.alarmProps.onPause())
  await act(async () => answer({ data: running }))
  expect(store.getState().alarm.status).toBe(TimerStatus.Paused)
})

it('rings the end bell once, although a screen counts past the end while the stop is answered', async () => {
  const running = { ...alarm, id: 8 }
  store.setState({ alarm: running })
  mockPut.mockResolvedValue({ data: { ...running, status: TimerStatus.Stopped, rowVersion: 'B' } })
  await mount()
  const { playAudio } = mockCountDown.mock.lastCall![0] // still holds the running alarm
  await advance(2000)
  expect(store.getState().alarm.status).toBe(TimerStatus.Stopped)
  await act(async () => playAudio(0))
  expect(toast.show).toHaveBeenCalledTimes(1)
})

it('shows why the alarm did not start', async () => {
  store.setState({ alarm: null })
  mockStart.mockRejectedValueOnce(new Error('Network Error'))
  await mount()
  await act(async () => void hook.alarmClockProps.panelProps.onStart(AlarmType.Default, 45))
  expect(toast.error).toHaveBeenCalledWith('failed_to_start_the_alarm')
})

const longRun = { ...alarm, id: 11, expiryTime: new Date(NOW + 600_000).toISOString(), duration: 660_000 }

it.each([[1, longRun], [0, null]])('sends %i reload from a screen that never fetched the alarm', async (times, shown) => {
  store.setState({ alarm: shown })
  mockGet.mockResolvedValue({ data: longRun })
  await mount()
  await report(false)
  await report(true)
  await advance(0)
  expect(mockGet).toHaveBeenCalledTimes(times)
})

it('sends one reload for all screens', async () => {
  store.setState({ alarm: longRun })
  mockGet.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({ data: longRun }), 100)))
  for (let i = 0; i < 3; i++) {
    await mount()
    await act(async () => void hook.getAlarm())
    await advance(100)
  }
  mockGet.mockClear()
  await report(false)
  await report(true)
  await advance(1000)
  expect(mockGet).toHaveBeenCalledTimes(1)
})

// A request without a time limit never ends.
const hang = (...args: any[]) =>
  new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), args.at(-1)?.timeout ?? 1e9))
const A1 = 'AAAAAAAAAAE='
const A2 = 'AAAAAAAAAAI='
const minute = { ...alarm, id: 12, startTime: new Date(NOW).toISOString(), expiryTime: new Date(NOW + 60_000).toISOString(), duration: 60_000, rowVersion: A1 }
const pausedMinute = { ...minute, status: TimerStatus.Paused, rowVersion: A2 }

it('keeps counting while a pause hangs, then takes the server state', async () => {
  store.setState({ alarm: minute })
  mockPut.mockImplementation(hang)
  mockGet.mockResolvedValue({ data: pausedMinute })
  await mount()
  await act(async () => void hook.alarmClockProps.alarmProps.onPause())
  await advance(5000)
  expect(hook.alarmClockProps.alarmProps.remainTime).toBe(55)
  await advance(10_000)
  expect(mockPut).toHaveBeenCalledWith(expect.anything(), { timeout: 15_000 })
  expect(toast.error).toHaveBeenCalledTimes(1)
  expect(store.getState().alarm.status).toBe(TimerStatus.Paused)
  expect(hook.alarmClockProps.alarmProps.isLoading).toBe(false)
})

it('takes the server state when a pause is refused', async () => {
  store.setState({ alarm: minute })
  mockPut.mockRejectedValue({ response: { status: 409 } })
  mockGet.mockResolvedValue({ data: pausedMinute })
  await mount()
  await act(async () => void hook.alarmClockProps.alarmProps.onPause())
  await advance(0)
  expect(mockGet).toHaveBeenCalledTimes(1)
  expect(toast.error).toHaveBeenCalledTimes(1)
  expect(store.getState().alarm.status).toBe(TimerStatus.Paused)
})

it('gives up a load that hangs, so later ones go out', async () => {
  store.setState({ alarm: minute })
  mockGet.mockImplementation(hang)
  await mount()
  await act(async () => void hook.getAlarm())
  await advance(15_000)
  expect(hook.alarmClockProps.isLoading).toBe(false)
  await act(async () => void hook.getAlarm())
  expect(mockGet).toHaveBeenCalledTimes(2)
  await advance(15_000)
})

it('rings once while the automatic stop is waiting', async () => {
  store.setState({ alarm: { ...alarm, id: 13, rowVersion: 'waits' } })
  mockPut.mockImplementation(hang)
  await mount()
  await advance(10_000)
  expect(toast.show).toHaveBeenCalledTimes(1)
  await advance(10_000)
})

it.each([[2, true], [0, false]])('sends %i loads in all after a reconnect when the first one failed: %s', async (times, tried) => {
  store.setState({ alarm: null })
  mockGet.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue({ data: minute })
  await mount()
  if (tried) await act(async () => hook.getAlarm())
  await report(false)
  await report(true)
  await advance(0)
  expect(mockGet).toHaveBeenCalledTimes(times)
  expect(store.getState().alarm).toEqual(tried ? minute : null)
})

it('drops an alarm that comes after sign-out', async () => {
  const user = store.getState().user
  store.setState({ alarm: null })
  let answer: (res: object) => void = () => {}
  mockGet.mockReturnValue(new Promise(resolve => (answer = resolve)))
  await mount()
  await act(async () => void hook.getAlarm())
  await act(async () => store.setState({ user: null, alarm: null }))
  await act(async () => answer({ data: minute }))
  expect(store.getState().alarm).toBeNull()
  await act(async () => store.setState({ user }))
})

it('loads the alarm of the new academy while the old load still waits', async () => {
  const user = store.getState().user
  store.setState({ alarm: null })
  let answer: (res: object) => void = () => {}
  mockGet.mockReturnValueOnce(new Promise(resolve => (answer = resolve))).mockResolvedValue({ data: pausedMinute })
  await mount()
  await act(async () => void hook.getAlarm())
  await act(async () => store.setState({ user: { ...user, academyDomain: 'other' } }))
  await act(async () => hook.getAlarm())
  expect(mockGet).toHaveBeenCalledTimes(2)
  await act(async () => answer({ data: { ...minute, id: 99 } }))
  expect(store.getState().alarm).toEqual(pausedMinute)
  await act(async () => store.setState({ user }))
})

it('does not ring while a pause is waiting', async () => {
  const last = { ...minute, id: 14, startTime: new Date(NOW - 57_000).toISOString(), expiryTime: new Date(NOW + 3000).toISOString() }
  store.setState({ alarm: last })
  mockPut.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({ data: { ...last, status: TimerStatus.Paused, totalRunningTime: 57_000, rowVersion: A2 } }), 6000)))
  await mount()
  await act(async () => void hook.alarmClockProps.alarmProps.onPause())
  await advance(8000)
  expect(store.getState().alarm.status).toBe(TimerStatus.Paused)
  expect(toast.show).not.toHaveBeenCalled()
})

it('ignores the late answer of a pause when the alarm changed meanwhile', async () => {
  store.setState({ alarm: minute })
  mockPut.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({ data: pausedMinute }), 6000)))
  await mount()
  await act(async () => void hook.alarmClockProps.alarmProps.onPause())
  const resumed = { ...minute, rowVersion: 'AAAAAAAAAAM=' }
  await act(async () => store.setState({ alarm: resumed }))
  await advance(7000)
  expect(store.getState().alarm).toEqual(resumed)
})

it('drops the answer of the speaker button after sign-out', async () => {
  const user = store.getState().user
  store.setState({ alarm: minute })
  let answer: () => void = () => {}
  mockSpeaker.mockReturnValue(new Promise(resolve => (answer = () => resolve({ data: { ...minute, rowVersion: A2 } }))))
  await mount()
  await act(async () => void hook.handleToggleSpeaker())
  expect(mockSpeaker).toHaveBeenCalledWith(expect.anything(), { timeout: 15_000 })
  await act(async () => store.setState({ user: null, alarm: null }))
  await act(async () => answer())
  expect(store.getState().alarm).toBeNull()
  await act(async () => store.setState({ user }))
})

it('asks for the server state again when the reload after a failed pause fails too', async () => {
  store.setState({ alarm: minute })
  mockPut.mockRejectedValue(new Error('Network Error'))
  mockGet.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue({ data: pausedMinute })
  await mount()
  await act(async () => void hook.alarmClockProps.alarmProps.onPause())
  await advance(2000)
  expect(mockGet).toHaveBeenCalledTimes(1)
  expect(store.getState().alarm.status).toBe(TimerStatus.Started)
  await advance(3000)
  expect(mockGet).toHaveBeenCalledTimes(2)
  expect(store.getState().alarm).toEqual(pausedMinute)
  expect(toast.error).toHaveBeenCalledTimes(1)
})

it('asks again after a load that was sent before the pause', async () => {
  store.setState({ alarm: minute })
  mockPut.mockRejectedValue(new Error('timeout'))
  mockGet
    .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve({ data: minute }), 2000)))
    .mockResolvedValue({ data: pausedMinute })
  await mount()
  await act(async () => void hook.getAlarm(true))
  await act(async () => void hook.alarmClockProps.alarmProps.onPause())
  await advance(5000)
  expect(store.getState().alarm).toEqual(pausedMinute)
})

it('stops asking after a few tries, and when the screen is gone', async () => {
  store.setState({ alarm: minute })
  mockPut.mockRejectedValue(new Error('Network Error'))
  mockGet.mockRejectedValue(new Error('Network Error'))
  await mount()
  await act(async () => void hook.alarmClockProps.alarmProps.onPause())
  await advance(20_000)
  expect(mockGet).toHaveBeenCalledTimes(3)
  await act(async () => void hook.alarmClockProps.alarmProps.onPause())
  await advance(1000)
  expect(mockGet).toHaveBeenCalledTimes(4)
  await act(async () => roots.forEach(r => r.unmount()))
  roots = []
  await advance(20_000)
  expect(mockGet).toHaveBeenCalledTimes(4)
})

it('asks for the server state again after a failed stop, also when its screen is gone', async () => {
  store.setState({ alarm: minute })
  mockPut.mockRejectedValue(new Error('Network Error'))
  mockGet.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue({ data: { ...minute, status: TimerStatus.Stopped, rowVersion: A2 } })
  await mount()
  await act(async () => void hook.handleStopAlarm())
  await act(async () => roots.forEach(root => root.unmount()))
  roots = []
  await advance(2000)
  expect(store.getState().alarm.status).toBe(TimerStatus.Started)
  await advance(3000)
  expect(store.getState().alarm.status).toBe(TimerStatus.Stopped)
})

it('does not put back an alarm that changed after its screen was gone', async () => {
  store.setState({ alarm: minute })
  mockPut.mockRejectedValue(new Error('Network Error'))
  mockGet.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue({ data: minute })
  await mount()
  await act(async () => void hook.handleStopAlarm())
  await act(async () => roots.forEach(root => root.unmount()))
  roots = []
  await act(async () => store.setState({ alarm: pausedMinute }))
  await advance(5000)
  expect(mockGet).toHaveBeenCalledTimes(2)
  expect(store.getState().alarm).toEqual(pausedMinute)
})

const A3 = 'AAAAAAAAAAM='
const last = { ...minute, startTime: new Date(NOW - 57_000).toISOString(), expiryTime: new Date(NOW + 3000).toISOString() }
const resumedAt = (time: number, run: object) => ({
  ...run,
  status: TimerStatus.Started,
  totalRunningTime: 57_000,
  lastResumeTime: new Date(time).toISOString(),
  expiryTime: new Date(time + 3000).toISOString(),
  rowVersion: A3
})

it('with several screens, rings at the real end and not while a pause is waiting', async () => {
  const run = { ...last, id: 21 }
  store.setState({ alarm: run })
  mockPut.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({ data: { ...run, status: TimerStatus.Paused, totalRunningTime: 57_000, rowVersion: A2 } }), 6000)))
  await mount()
  await mount()
  await act(async () => void hook.alarmClockProps.alarmProps.onPause())
  await advance(8000)
  expect(store.getState().alarm.status).toBe(TimerStatus.Paused)
  expect(toast.show).not.toHaveBeenCalled()
  expect(mockPut).toHaveBeenCalledTimes(1)
  const resumed = resumedAt(NOW + 8000, run)
  mockPut.mockReset()
  mockPut.mockResolvedValueOnce({ data: resumed }).mockResolvedValue({ data: { ...resumed, status: TimerStatus.Stopped, rowVersion: 'AAAAAAAAAAQ=' } })
  await act(async () => void hook.alarmClockProps.alarmProps.onPause())
  await advance(5000)
  expect(toast.show).toHaveBeenCalledTimes(1)
  expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ remainTime: 0 }))
})

it('rings again at the real end when the alarm was paused on another device before the first bell', async () => {
  const run = { ...last, id: 22 }
  store.setState({ alarm: run })
  mockPut.mockRejectedValue({ response: { status: 409 } })
  mockGet.mockResolvedValue({ data: { ...run, status: TimerStatus.Paused, totalRunningTime: 57_000, rowVersion: A2 } })
  await mount()
  await mount()
  await advance(5000)
  expect(toast.show).toHaveBeenCalledTimes(1)
  expect(store.getState().alarm.status).toBe(TimerStatus.Paused)
  const resumed = resumedAt(NOW + 5000, run)
  mockPut.mockReset()
  mockPut.mockResolvedValueOnce({ data: resumed }).mockResolvedValue({ data: { ...resumed, status: TimerStatus.Stopped, rowVersion: 'AAAAAAAAAAQ=' } })
  await act(async () => void hook.alarmClockProps.alarmProps.onPause())
  await advance(5000)
  expect(toast.show).toHaveBeenCalledTimes(2)
})

it.each([
  ['keeps a first alarm when an older answer says there is none', minute],
  ['takes "no alarm" when the server says it again', { id: 0, status: TimerStatus.NotStarted, rowVersion: '' }]
])('%s', async (_, second) => {
  store.setState({ alarm: minute })
  await mount()
  mockGet.mockResolvedValueOnce({ data: { id: 0, status: TimerStatus.NotStarted, rowVersion: '' } }).mockResolvedValue({ data: second })
  await report(false)
  await report(true)
  await advance(0)
  expect(mockGet).toHaveBeenCalledTimes(2)
  expect(store.getState().alarm).toEqual(second)
})

it('rings the end bell once when the same run is answered in its last second', async () => {
  // The end is not on a whole second: the count then reaches 0 before it.
  const run = { ...minute, id: 23, startTime: new Date(NOW - 56_500).toISOString(), expiryTime: new Date(NOW + 3500).toISOString() }
  store.setState({ alarm: run })
  mockPut.mockResolvedValue({ data: { ...run, status: TimerStatus.Stopped, rowVersion: A3 } })
  mockGet.mockResolvedValue({ data: { ...run, expiryTime: run.expiryTime.replace('Z', ''), rowVersion: A2 } })
  await mount()
  await report(false)
  await advance(3100)
  expect(toast.show).toHaveBeenCalledTimes(1)
  await report(true)
  await advance(3000)
  expect(mockGet).toHaveBeenCalled()
  expect(store.getState().alarm.status).toBe(TimerStatus.Stopped)
  expect(toast.show).toHaveBeenCalledTimes(1)
})

it('sends no stop when the student never had an alarm', async () => {
  store.setState({ alarm: { id: 0, status: TimerStatus.NotStarted, rowVersion: '' } })
  mockPut.mockRejectedValue({ response: { status: 400 } })
  await mount()
  await act(async () => void hook.handleStopAlarm())
  await advance(1000)
  expect(mockPut).not.toHaveBeenCalled()
  expect(toast.error).not.toHaveBeenCalled()
})

it('goes on asking after a failed stop although an earlier pause fails before the screen closes', async () => {
  store.setState({ alarm: minute })
  mockPut
    .mockImplementationOnce(() => new Promise((_, reject) => setTimeout(() => reject(new Error('Network Error')), 1000)))
    .mockRejectedValue(new Error('Network Error'))
  mockGet
    .mockRejectedValueOnce(new Error('Network Error'))
    .mockRejectedValueOnce(new Error('Network Error'))
    .mockResolvedValue({ data: { ...minute, status: TimerStatus.Stopped, rowVersion: A2 } })
  await mount()
  await act(async () => void hook.alarmClockProps.alarmProps.onPause())
  await act(async () => void hook.handleStopAlarm())
  await advance(1500)
  await act(async () => roots.forEach(root => root.unmount()))
  roots = []
  await advance(5000)
  expect(store.getState().alarm.status).toBe(TimerStatus.Stopped)
})
