import _ from "lodash"
import moment, { Moment } from "moment"
import { DATE_MIN_VALUE, DATE_TIME_MIN_VALUE } from "../constants"
import { TimerStatus } from "../enums/subject"
import { isNewerRowVersion } from "../rowVersion"
import type { AlarmResponse } from "../types/alarm"
import type { SubjectTimerResponse } from "../types/subjects"

export const getLocalDayOfWeek = (utcDateTime: string, dayOfWeek: number) => {
    const currentDayOfWeek = moment.utc(utcDateTime).weekday()
    let diff = dayOfWeek - currentDayOfWeek
    if (diff < 0) diff += 7
    return moment.utc(utcDateTime).add(diff, "days").local().weekday()
}

export const parseUTC = (t: string) => {
  if (!t) return NaN;

  if (/[zZ]|[+-]\d{2}:\d{2}$/.test(t)) {
    return new Date(t).getTime();
  }
  return new Date(t + 'Z').getTime();
};

export const diffFromNow = (
  time: string,
  nowMs: number,
  targetTime?: string
) => {
  const baseNow = targetTime
    ? parseUTC(targetTime)
    : nowMs;

  const t = parseUTC(time);

  return baseNow - t;
};

export const formatMinutesToTime = (minutes: number) => {
  const safeMinutes = Math.max(0, minutes || 0)
  const totalSeconds = Math.floor(safeMinutes * 60)

  const mins = Math.floor(totalSeconds / 60)
  const secs = totalSeconds % 60

  const paddedMins = String(mins).padStart(2, '0')
  const paddedSecs = String(secs).padStart(2, '0')

  return `${paddedMins}:${paddedSecs}`
}

export const isValidTime = (time?: string) => {
    if (!time || time === DATE_MIN_VALUE || time === DATE_TIME_MIN_VALUE) return false
    return true
}

export const getUtcDayOfWeek = (
    localDateTime: moment.Moment,
    dayOfWeek: number
) => {
    const currentDayOfWeek = (_.cloneDeep(localDateTime) as moment.Moment).local().weekday()
    let diff = dayOfWeek - currentDayOfWeek
    if (diff < 0) diff += 7
    return localDateTime.add(diff, "days").utc().weekday()
}

export const getLessonDateTime = (time: string, date?: string): Moment => {
    const originalDate = date ? moment.utc(date) : moment.utc().startOf('day');
    let lessonDate = originalDate.clone().startOf('day').add(moment.duration(time));
    
    if (lessonDate.isBefore(originalDate))
        lessonDate = lessonDate.add(1, 'day');
    return lessonDate.local();
}
export const getLessonFormat = (t: any, date: string, startTime: string, endTime: string) => {
    const startDate = getLessonDateTime(startTime, date)
    const endDate = getLessonDateTime(endTime, date)
    const isSameDate = startDate.isSame(endDate, 'day')
    const dateFormat = isSameDate ? `${startDate.format("HH:mm")} ~ ${endDate.format("HH:mm")} ${startDate.format(t("date_format"))}` : `${startDate.format(`HH:mm ${t("date_format")}`)} ~ ${startDate.format(`HH:mm ${t("date_format")}`)}`
    return dateFormat
}
export const convertHHMMSStoSeconds = (time?: string) => {
    if(!time) return 0
    var times = time.split(":")
    return +times[0] * 60 * 60 + +times[1] * 60 + +times[2]
}

export const timeSpanToMinutes = (time?: string | number | null): number => {
    if (time === undefined || time === null || time === '') return 0
    if (typeof time === 'number') return Number.isFinite(time) ? Math.floor(time) : 0
    const trimmed = String(time).trim()
    if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.floor(Number(trimmed))
    const mins = moment.duration(trimmed).asMinutes()
    return Number.isFinite(mins) ? Math.floor(mins) : 0
}

// The estimated server time can be a few ms before the start: never a negative time.
const getPassedTime = (time: string, nowTime: number) => Math.max(0, diffFromNow(time, nowTime))

export const getRemainTimeFromMinutes = (startTime: string, duration: number, runningTime: number, nowTime: number, lastResumeTime?: string) => {
    const time = (!lastResumeTime || lastResumeTime === DATE_TIME_MIN_VALUE) ? startTime : lastResumeTime
    const timePass = getPassedTime(time, nowTime)
    if (isNaN(timePass)) return null
    const totalTimePassed = runningTime + timePass
    if (totalTimePassed > duration) return 0
    return duration - totalTimePassed
}

export const getCountTime = (
  startTime: string,
  duration: number,
  nowTime: number
) => {
  const timePass = getPassedTime(startTime, nowTime)
  return isNaN(timePass) ? null : duration + timePass
}

export const isPast = (time: string | undefined, nowTime: number) =>
  isValidTime(time) && parseUTC(time as string) <= nowTime

// How long a failed automatic stop waits before the next try.
export const AUTO_STOP_RETRY_MS = 30 * 1000

// The api client has no time limit of its own. An automatic stop that hangs must also end before the next try is due.
export const TIMER_REQUEST_TIMEOUT_MS = 15 * 1000

// The server answered, and the same request would get the same answer again: take its state instead of retrying.
export const isRefused = (error: unknown) => {
  const status = (error as { response?: { status?: number } })?.response?.status
  return !!status && status < 500 && ![408, 429].includes(status)
}

export type AutoStopFailure = { rowVersion: string; at: number }

// May the automatic stop be sent (again)? nowPerf and failure.at are performance.now() times.
export const canAutoStop = (failure: AutoStopFailure | undefined, rowVersion: string, nowPerf: number) =>
  !failure || failure.rowVersion !== rowVersion || nowPerf - failure.at >= AUTO_STOP_RETRY_MS

type AlarmRun = Pick<AlarmResponse, 'id' | 'status' | 'startTime' | 'rowVersion'>

export const isRunning = (alarm: Pick<AlarmResponse, 'status'>) =>
  alarm.status === TimerStatus.Started || alarm.status === TimerStatus.Paused

// The answer of a start has a "Z" in its times and later answers have none: compare the moments, not the texts.
export const isSameAlarmRun = (a: Pick<AlarmResponse, 'id' | 'startTime'>, b: Pick<AlarmResponse, 'id' | 'startTime'>) =>
  a.id === b.id && (a.startTime === b.startTime || parseUTC(a.startTime) === parseUTC(b.startTime))

// How a reloaded alarm relates to the one on screen. "stale": the answer is older, e.g. the student paused while it was
// on its way. "idle": no alarm runs, before or now.
export const getAlarmReload = (current: AlarmRun | null | undefined, next: AlarmRun): 'stale' | 'idle' | 'newRun' | 'sameRun' => {
  if (current?.id === next.id && isNewerRowVersion(current.rowVersion, next.rowVersion)) return 'stale'
  if (!isRunning(next) && !(current && isRunning(current))) return 'idle'
  const isSameRun = !current || isSameAlarmRun(current, next)
  return isSameRun ? 'sameRun' : 'newRun'
}

// After the end bell of the alarm on screen: true when the server's answer shows that it goes on, e.g. it was paused in
// time on another device. The bell comes up to a second early, so "not over yet" alone does not tell.
export const goesOnAfterEnd = (
  current: Pick<AlarmResponse, 'id' | 'expiryTime'> | null | undefined,
  next: Pick<AlarmResponse, 'id' | 'expiryTime' | 'status'>
) =>
  current?.id === next.id &&
  (next.status === TimerStatus.Paused ||
    (next.status === TimerStatus.Started && parseUTC(next.expiryTime) > parseUTC(current.expiryTime)))

type TimerVersion = Pick<SubjectTimerResponse, 'id' | 'rowVersion'>

// A list asked for before the student started, paused or stopped a timer is older than the screen.
export const isOlderTimerList = (answer: TimerVersion[], onScreen: TimerVersion[]) =>
  answer.some(timer => {
    const shown = onScreen.find(i => i.id === timer.id)
    return !!shown && isNewerRowVersion(shown.rowVersion, timer.rowVersion)
  })

// Puts the server's answer for one timer into the list. The same list comes back when the screen is already newer, e.g.
// the student paused while a check-in was on its way.
export const applyTimerAnswer = <T extends TimerVersion>(timers: T[], answer: T): T[] =>
  answer.rowVersion && isOlderTimerList([answer], timers)
    ? timers
    : timers.map(timer => (timer.id === answer.id ? answer : timer))

// "The same day" for the student: the day of the device, not the UTC day.
export const isSameLocalDay = (time: string | undefined, nowMs: number) =>
  isValidTime(time) && moment(parseUTC(time as string)).isSame(moment(nowMs), 'day')
