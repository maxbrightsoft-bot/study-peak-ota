import { createElement } from 'react'
import { AppState } from 'react-native'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { TimerStatus } from '@/utils/enums'
import useTimers from '../useTimer'

jest.mock('@/services/api/subjectService', () => ({
  getStudentSubjectListApi: jest.fn(),
  pauseStudentSubjectApi: jest.fn(),
  saveStudentSubjectTimerApi: jest.fn(),
  startStudentSubjectTimerApi: jest.fn(),
  stopStudentSubjectApi: jest.fn()
}))
const api = jest.requireMock('@/services/api/subjectService')
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: jest.requireActual('zustand').create((set: (s: object) => void) => ({
    user: { superId: 1, academyDomain: 'sample' },
    timers: [],
    setTimers: (timers: unknown) => set({ timers: timers ?? [] }),
    setActiveTimerId: (activeTimerId: unknown) => set({ activeTimerId }),
    setActiveTimerSeconds: (activeTimerSeconds: unknown) => set({ activeTimerSeconds }),
    pusher: null
  }))
}))
const store = jest.requireMock('@/store/useAuthStore').default
jest.mock('@/hooks/useServerTime', () => ({
  __esModule: true,
  default: () => ({ getServerNow: () => Date.now(), synced: true, syncAttempted: true, isClockUnsure: () => false })
}))
let mockNet: ((state: object) => void)[] = []
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { addEventListener: (l: (state: object) => void) => (mockNet.push(l), () => {}) }
}))
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('@/utils/helpers', () => ({
  ...jest.requireActual('@/utils/helpers/times'),
  getErrorMessage: () => 'error',
  toast: { error: jest.fn() }
}))
const { toast } = jest.requireMock('@/utils/helpers')
jest.mock('@/utils/storage', () => ({ setDataStorage: async () => {}, removeDataStorage: async () => {} }))
jest.mock('../../configs/fn', () => ({ sortTimersBySubject: (timers: unknown) => timers }))

const NOW = Date.UTC(2026, 11, 23, 10, 0, 0)
const MIN = '0001-01-01T00:00:00'
const timer = {
  id: 7,
  timerId: 70,
  status: TimerStatus.Started,
  startTime: new Date(NOW - 60_000).toISOString(),
  lastResumeTime: MIN,
  duration: 0,
  rowVersion: 'A'
}
let hook: ReturnType<typeof useTimers>
let root: ReactTestRenderer
const Host = () => {
  hook = useTimers(false, () => {})
  return null
}
const advance = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)))
const report = (isConnected: boolean) => act(async () => mockNet.forEach(l => l({ isConnected, isInternetReachable: isConnected })))

beforeEach(async () => {
  jest.useFakeTimers({ now: NOW })
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => {} } as ReturnType<typeof AppState.addEventListener>)
  mockNet = []
  Object.values(api).forEach(fn => (fn as jest.Mock).mockReset())
  toast.error.mockClear()
  store.setState({ timers: [], activeTimerId: undefined, activeTimerSeconds: undefined })
  api.getStudentSubjectListApi.mockResolvedValue({ data: { items: [timer] } })
  api.saveStudentSubjectTimerApi.mockResolvedValue({ data: { data: timer } })
  await act(async () => void (root = create(createElement(Host))))
  await act(async () => hook.getTimers())
})
afterEach(async () => {
  await act(async () => root.unmount())
  jest.useRealTimers()
  jest.restoreAllMocks()
})

it('keeps the timers when a forced reload fails', async () => {
  api.getStudentSubjectListApi.mockRejectedValue(new Error('Network Error'))
  api.pauseStudentSubjectApi.mockRejectedValue(new Error('Network Error'))
  api.saveStudentSubjectTimerApi.mockRejectedValue(new Error('Network Error'))
  await act(async () => void hook.studyTimerProps.onStartOrPause(timer as never))
  await advance(5000)
  expect(api.getStudentSubjectListApi).toHaveBeenCalledTimes(3) // the first load, the reload, and its second try
  expect(store.getState().timers).toEqual([timer])
  expect(store.getState().activeTimerId).toBe(7)
  expect(store.getState().activeTimerSeconds).toBe(65)
})

it('reloads the timers when the network is back', async () => {
  const paused = { ...timer, status: TimerStatus.Paused, rowVersion: 'B' }
  await report(false)
  api.getStudentSubjectListApi.mockResolvedValue({ data: { items: [paused] } })
  await report(true)
  await advance(0)
  expect(api.getStudentSubjectListApi).toHaveBeenCalledTimes(2)
  expect(store.getState().timers).toEqual([paused])
})

it('retries the 24-hour stop only every 30 s while offline, without a toast', async () => {
  const over = { ...timer, limitedReachedTime: new Date(NOW - 1000).toISOString() }
  api.saveStudentSubjectTimerApi.mockResolvedValue({ data: { data: over } })
  api.stopStudentSubjectApi.mockRejectedValue(new Error('Network Error'))
  await act(async () => store.setState({ timers: [over], activeTimerId: undefined }))
  await act(async () => store.setState({ activeTimerId: 7 }))
  await advance(10_000)
  expect(api.stopStudentSubjectApi).toHaveBeenCalledTimes(1)
  expect(toast.error).not.toHaveBeenCalled()
  await advance(25_000)
  expect(api.stopStudentSubjectApi).toHaveBeenCalledTimes(2)
})

it('keeps every loaded page and the running timer on a silent reload', async () => {
  const all = Array.from({ length: 20 }, (_, i) => ({ ...timer, id: i + 1, status: i === 17 ? TimerStatus.Started : TimerStatus.Stopped }))
  api.getStudentSubjectListApi.mockImplementation(async (size: number, page: number) => ({ data: { items: all.slice(size * (page - 1), size * page) } }))
  await act(async () => store.setState({ timers: all, activeTimerId: 18 }))
  await report(false)
  await report(true)
  await advance(0)
  expect(store.getState().timers).toHaveLength(20)
  expect(store.getState().activeTimerId).toBe(18)
})

it('sends one 24-hour stop from all screens, silently while the server is down', async () => {
  const over = { ...timer, limitedReachedTime: new Date(NOW - 1000).toISOString() }
  api.saveStudentSubjectTimerApi.mockResolvedValue({ data: { data: over } })
  api.stopStudentSubjectApi.mockImplementation(() => new Promise((_, reject) => setTimeout(() => reject({ response: { status: 503 } }), 3000)))
  let other: ReactTestRenderer | undefined
  await act(async () => void (other = create(createElement(Host))))
  await act(async () => store.setState({ timers: [over], activeTimerId: undefined }))
  await act(async () => store.setState({ activeTimerId: 7 }))
  await advance(10_000)
  expect(api.stopStudentSubjectApi).toHaveBeenCalledTimes(1)
  expect(api.stopStudentSubjectApi).toHaveBeenCalledWith(7, 70, expect.anything(), { timeout: 15_000 })
  expect(toast.error).not.toHaveBeenCalled()
  await act(async () => other?.unmount())
})

const V1 = 'AAAAAAAAAAE='
const V2 = 'AAAAAAAAAAI='
const holdList = () => {
  let answer: (items: object[]) => void = () => {}
  api.getStudentSubjectListApi.mockReset()
  api.getStudentSubjectListApi.mockReturnValueOnce(new Promise(resolve => (answer = items => resolve({ data: { items } }))))
  return (items: object[]) => act(async () => answer(items))
}
const show = (timers: object[]) => act(async () => store.setState({ timers, activeTimerId: undefined }))

it('keeps a timer started while an older list was on its way', async () => {
  const idle = { ...timer, status: TimerStatus.Stopped, rowVersion: V1 }
  const started = { ...timer, timerId: 71, rowVersion: V2 }
  await show([idle])
  const answer = holdList()
  api.getStudentSubjectListApi.mockResolvedValue({ data: { items: [started] } })
  api.startStudentSubjectTimerApi.mockResolvedValue({ data: started })
  api.saveStudentSubjectTimerApi.mockResolvedValue({ data: { data: started } })
  await report(false)
  await report(true)
  await act(async () => void hook.studyTimerProps.onStartOrPause(idle as never, true))
  await answer([idle])
  expect(store.getState().timers).toEqual([started])
  expect(store.getState().activeTimerId).toBe(7)
  expect(api.pauseStudentSubjectApi).not.toHaveBeenCalled()
  expect(api.getStudentSubjectListApi).toHaveBeenCalledTimes(2)
})

it('drops a timer deleted on another device', async () => {
  await show([{ ...timer, status: TimerStatus.Paused, rowVersion: V2 }])
  const never = { ...timer, timerId: 0, status: TimerStatus.NotStarted, rowVersion: '' }
  api.getStudentSubjectListApi.mockReset()
  api.getStudentSubjectListApi.mockResolvedValue({ data: { items: [never] } })
  await report(false)
  await report(true)
  await advance(0)
  expect(store.getState().timers).toEqual([never])
  expect(api.getStudentSubjectListApi).toHaveBeenCalledTimes(2)
})

it('keeps a timer started while the next page loads', async () => {
  const page = Array.from({ length: 15 }, (_, i) => ({ ...timer, id: i + 1, status: TimerStatus.Stopped, rowVersion: V1 }))
  const started = { ...page[0], status: TimerStatus.Started, rowVersion: V2 }
  api.getStudentSubjectListApi.mockResolvedValue({ data: { items: page } })
  await act(async () => hook.getTimers(1, false, true))
  const answer = holdList()
  api.startStudentSubjectTimerApi.mockResolvedValue({ data: started })
  api.saveStudentSubjectTimerApi.mockResolvedValue({ data: { data: started } })
  await act(async () => hook.studyTimerProps.loadMoreTimers?.())
  await act(async () => void hook.studyTimerProps.onStartOrPause(page[0] as never, true))
  await answer([{ ...page[0], id: 16 }])
  expect(store.getState().timers).toHaveLength(16)
  expect(store.getState().timers[0].status).toBe(TimerStatus.Started)
  expect(store.getState().activeTimerId).toBe(1)
})

it('sends one check-in and one reload for all screens', async () => {
  const others: ReactTestRenderer[] = []
  for (let i = 0; i < 2; i++) {
    await act(async () => void others.push(create(createElement(Host))))
    await act(async () => hook.getTimers())
  }
  const slow = (data: object) => () => new Promise(resolve => setTimeout(() => resolve({ data }), 100))
  api.getStudentSubjectListApi.mockReset()
  api.saveStudentSubjectTimerApi.mockReset()
  api.getStudentSubjectListApi.mockImplementation(slow({ items: [timer] }))
  api.saveStudentSubjectTimerApi.mockImplementation(slow({ data: timer }))
  await report(false)
  await report(true)
  await advance(1000)
  expect(api.saveStudentSubjectTimerApi).toHaveBeenCalledTimes(1)
  expect(api.getStudentSubjectListApi).toHaveBeenCalledTimes(1)
  await act(async () => others.forEach(o => o.unmount()))
})

it.each(['start', 'stop'])('keeps the next page when it comes before the answer of a %s', async action => {
  const page = Array.from({ length: 15 }, (_, i) => ({ ...timer, id: i + 1, status: TimerStatus.Stopped, rowVersion: V1 }))
  const answered = { ...page[0], rowVersion: V2 }
  api.getStudentSubjectListApi.mockResolvedValue({ data: { items: page } })
  await act(async () => hook.getTimers(1, false, true))
  const answerPage = holdList()
  let answer: () => void = () => {}
  const send = action === 'start' ? api.startStudentSubjectTimerApi : api.stopStudentSubjectApi
  send.mockReturnValue(new Promise(resolve => (answer = () => resolve({ data: answered }))))
  await act(async () => hook.studyTimerProps.loadMoreTimers?.())
  await act(async () => void (action === 'start'
    ? hook.studyTimerProps.onStartOrPause(page[0] as never, true)
    : hook.studyTimerProps.onStopTimer(page[0] as never)))
  await answerPage([{ ...page[0], id: 16 }])
  await act(async () => answer())
  expect(store.getState().timers).toHaveLength(16)
  expect(store.getState().timers[0]).toEqual(answered)
})

it('checks in again after a check-in that never ends', async () => {
  api.saveStudentSubjectTimerApi.mockReset()
  api.saveStudentSubjectTimerApi.mockReturnValueOnce(new Promise(() => {})).mockResolvedValue({ data: { data: timer } })
  await advance(15_000)
  expect(api.saveStudentSubjectTimerApi).toHaveBeenCalledTimes(1)
  await advance(31_000)
  expect(api.saveStudentSubjectTimerApi.mock.calls.length).toBeGreaterThanOrEqual(2)
})

it('checks in again after pause and resume, although the check-in before still waits', async () => {
  api.saveStudentSubjectTimerApi.mockReset()
  api.saveStudentSubjectTimerApi.mockReturnValueOnce(new Promise(() => {})).mockResolvedValue({ data: { data: timer } })
  await advance(15_000)
  await act(async () => store.setState({ timers: [{ ...timer, status: TimerStatus.Paused, rowVersion: V1 }] }))
  await act(async () => store.setState({ timers: [{ ...timer, rowVersion: V2, lastResumeTime: new Date(NOW + 15_000).toISOString() }] }))
  expect(api.saveStudentSubjectTimerApi).toHaveBeenCalledTimes(2)
  await advance(15_000) // the held check-in is given up
})

it('keeps every loaded page and the running timer when another device deletes one', async () => {
  let changed: (payload: object) => void = () => {}
  await act(async () => store.setState({
    pusher: {},
    subscribeChannel: async (_: object, __: string, handlers: () => { handler: typeof changed }[]) => void (changed = handlers()[0].handler),
    unsubscribeChannelSafe: () => {}
  }))
  const all = Array.from({ length: 20 }, (_, i) => ({ ...timer, id: i + 1, status: i === 17 ? TimerStatus.Started : TimerStatus.Stopped }))
  api.getStudentSubjectListApi.mockImplementation(async (size: number, page: number) => ({ data: { items: all.slice(size * (page - 1), size * page) } }))
  await act(async () => store.setState({ timers: all, activeTimerId: 18 }))
  await act(async () => changed({ id: 1, isDeleted: true }))
  await advance(0)
  expect(store.getState().timers).toHaveLength(20)
  expect(store.getState().activeTimerId).toBe(18)
  await act(async () => store.setState({ pusher: null }))
})

// A request without a time limit never ends.
const hang = (...args: any[]) =>
  new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), args.at(-1)?.timeout ?? 1e9))
const paused = { ...timer, status: TimerStatus.Paused, rowVersion: V2 }

it('keeps counting while a pause hangs, then takes the server state', async () => {
  api.pauseStudentSubjectApi.mockImplementation(hang)
  api.getStudentSubjectListApi.mockResolvedValue({ data: { items: [paused] } })
  await act(async () => void hook.studyTimerProps.onStartOrPause(timer as never))
  await advance(5000)
  expect(store.getState().activeTimerSeconds).toBe(65)
  await advance(10_000)
  expect(toast.error).toHaveBeenCalledTimes(1)
  expect(store.getState().timers).toEqual([paused])
})

it('sends no automatic stop while a pause is waiting', async () => {
  const soon = { ...timer, limitedReachedTime: new Date(NOW + 2000).toISOString() }
  api.saveStudentSubjectTimerApi.mockResolvedValue({ data: { data: soon } })
  await act(async () => store.setState({ timers: [soon] }))
  api.pauseStudentSubjectApi.mockImplementation(hang)
  await act(async () => void hook.studyTimerProps.onStartOrPause(soon as never))
  await advance(10_000)
  expect(api.stopStudentSubjectApi).not.toHaveBeenCalled()
  api.stopStudentSubjectApi.mockResolvedValue({ data: paused })
  await advance(10_000)
})

it('gives up a load that hangs, so later ones go out', async () => {
  api.getStudentSubjectListApi.mockReset()
  api.getStudentSubjectListApi.mockImplementation(hang)
  await act(async () => void hook.getTimers(1, false, true))
  await advance(15_000)
  await act(async () => void hook.getTimers(1, false, true))
  expect(api.getStudentSubjectListApi).toHaveBeenCalledTimes(2)
  await advance(15_000)
})

it.each([[2, true], [0, false]])('sends %i loads in all after a reconnect when the first one failed: %s', async (times, tried) => {
  await act(async () => root.unmount())
  mockNet = []
  Object.values(api).forEach(fn => (fn as jest.Mock).mockClear())
  api.getStudentSubjectListApi.mockRejectedValueOnce(new Error('Network Error'))
  await act(async () => store.setState({ timers: [], activeTimerId: undefined }))
  await act(async () => void (root = create(createElement(Host))))
  if (tried) await act(async () => hook.getTimers())
  await report(false)
  await report(true)
  await advance(0)
  expect(api.getStudentSubjectListApi).toHaveBeenCalledTimes(times)
  expect(store.getState().timers).toEqual(tried ? [timer] : [])
  expect(api.saveStudentSubjectTimerApi).toHaveBeenCalledTimes(tried ? 1 : 0)
  api.getStudentSubjectListApi.mockReset()
})

it.each([
  ['pause', { ...timer, rowVersion: V1 }, paused],
  ['resume', { ...paused, rowVersion: V1 }, { ...timer, rowVersion: V2 }]
])('a late check-in answer does not undo a %s', async (_, old, shown) => {
  let answer: () => void = () => {}
  api.saveStudentSubjectTimerApi.mockReset()
  api.saveStudentSubjectTimerApi.mockReturnValueOnce(new Promise(resolve => (answer = () => resolve({ data: { data: old } })))).mockResolvedValue({ data: { data: shown } })
  await advance(15_000)
  await act(async () => store.setState({ timers: [shown] }))
  await act(async () => answer())
  expect(store.getState().timers).toEqual([shown])
  expect(store.getState().activeTimerId).toBe(7)
})

it('drops a list and a check-in that come after sign-out', async () => {
  const user = store.getState().user
  let answer: () => void = () => {}
  api.saveStudentSubjectTimerApi.mockReset()
  api.saveStudentSubjectTimerApi.mockReturnValue(new Promise(resolve => (answer = () => resolve({ data: { data: timer } }))))
  await advance(15_000)
  const answerList = holdList()
  await act(async () => void hook.getTimers(1, false, true))
  await act(async () => store.setState({ user: null, timers: [], activeTimerId: undefined }))
  await answerList([timer])
  await act(async () => answer())
  expect(store.getState().timers).toEqual([])
  expect(store.getState().activeTimerId).toBeUndefined()
  await act(async () => store.setState({ user }))
})

it('loads the list of the new academy while the old load still waits', async () => {
  const user = store.getState().user
  const answer = holdList()
  api.getStudentSubjectListApi.mockResolvedValue({ data: { items: [paused] } })
  await act(async () => void hook.getTimers(1, false, true))
  await act(async () => store.setState({ user: { ...user, academyDomain: 'other' }, timers: [], activeTimerId: undefined }))
  await act(async () => hook.getTimers())
  expect(api.getStudentSubjectListApi).toHaveBeenCalledTimes(2)
  await answer([{ ...timer, id: 99 }])
  expect(store.getState().timers).toEqual([paused])
  await act(async () => store.setState({ user }))
})

it('ignores the late answer of a pause when the timer was resumed meanwhile', async () => {
  const resumed = { ...timer, rowVersion: 'AAAAAAAAAAM=' }
  api.pauseStudentSubjectApi.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({ data: paused }), 6000)))
  api.saveStudentSubjectTimerApi.mockResolvedValue({ data: { data: resumed } })
  await act(async () => void hook.studyTimerProps.onStartOrPause(timer as never))
  await act(async () => store.setState({ timers: [resumed] }))
  await advance(7000)
  expect(store.getState().timers).toEqual([resumed])
  expect(store.getState().activeTimerId).toBe(7)
})

it('asks for the server state again when the reload after a failed pause fails too', async () => {
  api.pauseStudentSubjectApi.mockRejectedValue(new Error('Network Error'))
  api.saveStudentSubjectTimerApi.mockRejectedValue(new Error('Network Error'))
  api.getStudentSubjectListApi.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue({ data: { items: [paused] } })
  await act(async () => void hook.studyTimerProps.onStartOrPause(timer as never))
  await advance(2000)
  expect(store.getState().timers).toEqual([timer])
  await advance(3000)
  expect(store.getState().timers).toEqual([paused])
  expect(toast.error).toHaveBeenCalledTimes(1)
})

it('ignores the late answer of a stop when the timer was started again meanwhile', async () => {
  const restarted = { ...timer, timerId: 71, rowVersion: 'AAAAAAAAAAM=' }
  api.stopStudentSubjectApi.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({ data: { ...timer, status: TimerStatus.Stopped, rowVersion: V2 } }), 6000)))
  api.saveStudentSubjectTimerApi.mockResolvedValue({ data: { data: restarted } })
  await act(async () => void hook.studyTimerProps.onStopTimer(timer as never))
  await act(async () => store.setState({ timers: [restarted] }))
  await advance(7000)
  expect(store.getState().timers).toEqual([restarted])
  expect(store.getState().activeTimerId).toBe(7)
  expect(store.getState().activeTimerSeconds).not.toBe(0)
})

it('keeps the buttons locked when a background reload ends while a start waits', async () => {
  const idle = { ...timer, status: TimerStatus.Stopped, rowVersion: V1 }
  await show([idle])
  api.getStudentSubjectListApi.mockResolvedValue({ data: { items: [idle] } })
  api.startStudentSubjectTimerApi.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({ data: { ...timer, rowVersion: V2 } }), 6000)))
  await act(async () => void hook.studyTimerProps.onStartOrPause(idle as never, true))
  await report(false)
  await report(true)
  await advance(1000)
  expect(hook.studyTimerProps.loadingItem).toBe(true)
  await advance(6000)
  expect(hook.studyTimerProps.loadingItem).toBe(false)
})
