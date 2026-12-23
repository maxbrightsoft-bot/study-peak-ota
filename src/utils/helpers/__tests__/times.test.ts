import { applyTimerAnswer, canAutoStop, getAlarmReload, getCountTime, getRemainTimeFromMinutes, isOlderTimerList, isPast, isRefused, isSameLocalDay } from '../times'

const NOW = Date.UTC(2026, 11, 23, 10, 0, 0)
const MIN = '0001-01-01T00:00:00'
const HALF_HOUR = 1800000

it('getCountTime counts from the start on the given clock', () => {
  expect(getCountTime('2026-12-23T09:59:00', 5000, NOW)).toBe(65000)
  expect(getCountTime('2026-12-23T10:00:01', 5000, NOW)).toBe(5000)
  expect(getCountTime('sai', 0, NOW)).toBeNull()
})

it('getRemainTimeFromMinutes stays between 0 and the duration', () => {
  const remain = (start: string, running = 0, resumed?: string) =>
    getRemainTimeFromMinutes(start, HALF_HOUR, running, NOW, resumed)
  expect(remain('2026-12-23T09:50:00', 0, MIN)).toBe(1200000)
  expect(remain('2026-12-23T09:00:00', 600000, '2026-12-23T09:55:00')).toBe(900000)
  expect(remain('2026-12-23T09:00:00')).toBe(0)
  expect(remain('2026-12-23T10:00:01')).toBe(HALF_HOUR)
})

it('isPast ignores empty, minimum and invalid dates', () => {
  expect(isPast('2026-12-23T09:59:59', NOW)).toBe(true)
  expect(isPast('2026-12-23T10:00:01', NOW)).toBe(false)
  expect(isPast(MIN, NOW)).toBe(false)
  expect(isPast(undefined, NOW)).toBe(false)
  expect(isPast('sai', NOW)).toBe(false)
})

it('canAutoStop waits 30 s after a failure, unless the row changed', () => {
  const failure = { rowVersion: 'A', at: 1000 }
  expect(canAutoStop(undefined, 'A', 0)).toBe(true)
  expect(canAutoStop(failure, 'A', 30999)).toBe(false)
  expect(canAutoStop(failure, 'A', 31000)).toBe(true)
  expect(canAutoStop(failure, 'B', 1001)).toBe(true)
})

it('getAlarmReload tells an old answer, the same run, a new run and no run apart', () => {
  const run = (change = {}) => ({ id: 5, status: 1, startTime: '2026-12-23T10:00:00', rowVersion: 'AAAAAAAAAAI=', ...change })
  const idle = run({ status: 3 })
  expect(getAlarmReload(run(), run({ rowVersion: 'AAAAAAAAAAE=' }))).toBe('stale')
  expect(getAlarmReload(run(), run({ status: 2, rowVersion: 'AAAAAAAAAAM=' }))).toBe('sameRun')
  expect(getAlarmReload(run(), idle)).toBe('sameRun')
  expect(getAlarmReload(run(), run({ startTime: '2026-12-23T11:00:00', rowVersion: 'AAAAAAAAAAM=' }))).toBe('newRun')
  expect(getAlarmReload(idle, run({ startTime: '2026-12-23T11:00:00', rowVersion: 'AAAAAAAAAAM=' }))).toBe('newRun')
  expect(getAlarmReload(idle, idle)).toBe('idle')
  expect(getAlarmReload(null, run())).toBe('sameRun')
})

it('getAlarmReload reads the start time with and without Z as the same run', () => {
  const run = (startTime: string, rowVersion: string) => ({ id: 5, status: 1, startTime, rowVersion })
  const started = run('2026-12-23T10:00:00.1234567Z', 'AAAAAAAAAAI=')
  expect(getAlarmReload(started, run('2026-12-23T10:00:00.1234567', 'AAAAAAAAAAM='))).toBe('sameRun')
  expect(getAlarmReload(started, run('2026-12-23T10:00:05.1234567', 'AAAAAAAAAAM='))).toBe('newRun')
})

it('isRefused is true only for an answer that a retry cannot change', () => {
  expect([400, 409, 420].map(status => isRefused({ response: { status } }))).toEqual([true, true, true])
  expect([undefined, 500, 503, 408, 429].map(status => isRefused(status ? { response: { status } } : new Error('Network Error')))).toEqual([false, false, false, false, false])
})

it('isOlderTimerList finds an answer older than the screen', () => {
  const V1 = 'AAAAAAAAAAE=', V2 = 'AAAAAAAAAAI='
  expect(isOlderTimerList([{ id: 7, rowVersion: V1 }], [{ id: 7, rowVersion: V2 }])).toBe(true)
  expect(isOlderTimerList([{ id: 7, rowVersion: V2 }], [{ id: 7, rowVersion: V1 }])).toBe(false)
  expect(isOlderTimerList([{ id: 7, rowVersion: V1 }], [{ id: 7, rowVersion: V1 }])).toBe(false)
  expect(isOlderTimerList([{ id: 7, rowVersion: V1 }], [{ id: 8, rowVersion: V2 }])).toBe(false)
  expect(isOlderTimerList([{ id: 7, rowVersion: V1 }], [])).toBe(false)
})

it('isSameLocalDay uses the day of the device', () => {
  // The tests run in Korea's time zone (jest.globalSetup.js): 08:50 and 09:10 there are two days in UTC.
  expect(isSameLocalDay('2026-12-22T23:50:00', Date.UTC(2026, 11, 23, 0, 10))).toBe(true)
  expect(isSameLocalDay('2026-12-23T14:50:00', Date.UTC(2026, 11, 23, 15, 10))).toBe(false)
  const at = (day: number, h: number, m: number) => new Date(2026, 11, day, h, m)
  const utc = (d: Date) => d.toISOString().replace('Z', '')
  expect(isSameLocalDay(utc(at(24, 0, 10)), +at(24, 23, 50))).toBe(true)
  expect(isSameLocalDay(utc(at(23, 23, 50)), +at(24, 0, 10))).toBe(false)
  expect(isSameLocalDay(MIN, NOW)).toBe(false)
  expect(isSameLocalDay(undefined, NOW)).toBe(false)
})

it('applyTimerAnswer keeps a newer timer on screen', () => {
  const V1 = 'AAAAAAAAAAE=', V2 = 'AAAAAAAAAAI='
  const shown = [{ id: 7, rowVersion: V2 }, { id: 8, rowVersion: V1 }]
  expect(applyTimerAnswer(shown, { id: 7, rowVersion: V1 })).toBe(shown)
  expect(applyTimerAnswer(shown, { id: 8, rowVersion: V2 })).toEqual([shown[0], { id: 8, rowVersion: V2 }])
  // No version: nothing to compare, the answer counts.
  expect(applyTimerAnswer(shown, { id: 7, rowVersion: '' })).toEqual([{ id: 7, rowVersion: '' }, shown[1]])
})
