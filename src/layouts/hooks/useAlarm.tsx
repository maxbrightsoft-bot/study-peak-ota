import { useState, useEffect, useRef, useCallback } from 'react'
import _ from 'lodash'
import moment from 'moment'
import { useTranslation } from 'react-i18next'
import { Audio } from 'expo-av'

import {
  getAlarmApi,
  getSuperAdminAlarmApi,
  pauseStudentAlarmApi,
  pauseSuperStudentAlarmApi,
  startStudentAlarmApi,
  startSuperStudentAlarmApi,
  toggleAlarmSpeakerApi,
  toggleSuperAlarmSpeakerApi
} from '@/services/api/alarmService'

import { AlarmClockTabProps } from '../partials/Alarm/AlarmClockTab'
import { AudioGuideModalProps } from '../components/AudioGuideModal'

import useAuthStore from '@/store/useAuthStore'
import useCountDownTimer from './useCountDownTimer'

import { SubjectTimerResponse } from '@/utils/types'
import { AlarmResponse } from '@/utils/types/alarm'
import { AlarmType, TimerStatus } from '@/utils/enums'
import {
  AutoStopFailure,
  canAutoStop,
  getAlarmReload,
  goesOnAfterEnd,
  getErrorMessage,
  isPast,
  isRefused,
  isRunning,
  isSameAlarmRun,
  parseUTC,
  TIMER_REQUEST_TIMEOUT_MS,
  toast
} from '@/utils/helpers'
import {
  ALARM_CHANGED_EVENT,
  DEFAULT_AUDIO_URL,
  STUDY_SYNC_CHANNEL_PREFIX
} from '../configs/constants'
import { isNewerRowVersion } from '@/utils/rowVersion'
import { shareRequest } from '@/utils/shareRequest'
import { getStudyScope } from '@/utils/studyScope'
import { parsePayload } from '@/utils/pusherChannels'
import { getDataStorage, setDataStorage, removeDataStorage } from '@/utils/storage'
import { ToastExamStatus } from '../configs/enums'
import { TOAST_EXAM_STATUS, BASE_URL } from '@/utils/constants'
import useServerTime from '@/hooks/useServerTime'
import useOnReconnect from '@/hooks/useOnReconnect'
import useReloadUntilDone from './useReloadUntilDone'
import { stopAudioToastSound } from '../partials/Alarm/audioToastController'

const DEFAULT_ALARM_DURATION = 45
const TOTAL_MILLISECONDS_IN_MINUTE = 60 * 1000
const TOTAL_SECONDS_IN_TEN_MINUTES = 10 * 60
const TOTAL_MILLISECONDS_IN_TEN_MINUTES = 1000 * TOTAL_SECONDS_IN_TEN_MINUTES

const REQUEST_CONFIG = { timeout: TIMER_REQUEST_TIMEOUT_MS }

// Shared: several screens use this hook at once, and the alarm must be stopped by one of them only.
const autoStop: { isSending: boolean; failure?: AutoStopFailure } = { isSending: false }

// Shared too: the student's pauses, resumes and stops that wait for an answer. The alarm may already be paused then, so no
// screen may ring or stop it.
let waitingActions = 0

// Shared too: the run whose end notice was shown. It closes by itself, so the stop that follows must not hide it.
let endNoticeRun: string | undefined
const getRunKey = (alarm: AlarmResponse) => `${alarm.id}|${parseUTC(alarm.startTime)}`

const useAlarm = (open: boolean, timers: SubjectTimerResponse[], noAction?: boolean) => {
  const { t } = useTranslation()
  const user = useAuthStore(state => state.user)
  const alarm = useAuthStore(state => state.alarm)
  const setAlarm = useAuthStore(state => state.setAlarm)
  const pusher = useAuthStore(state => state.pusher)
  const subscribeChannel = useAuthStore(state => state.subscribeChannel)
  const unsubscribeChannelSafe = useAuthStore(state => state.unsubscribeChannelSafe)
  const alarmRef = useRef<AlarmResponse | null>(alarm)
  alarmRef.current = alarm
  // The alarm on screen now, also after this screen closed.
  const shownAlarm = () => useAuthStore.getState().alarm
  const handleUpdateAlarmRef = useRef<((data: AlarmResponse, isGet?: boolean) => void) | undefined>(undefined)
  const [alarmDuration, setAlarmDuration] = useState(DEFAULT_ALARM_DURATION)
  const [loadingItem, setLoadingItem] = useState(false)
  // The student's pause, resume or stop is waiting: until the server answers, the alarm still runs there.
  const [keepsCounting, setKeepsCounting] = useState(false)
  const [isFetching, setFetching] = useState(false)
  // The scope a load is waiting for: it must not hold back the load of another academy.
  const fetchingRef = useRef<string | undefined>(undefined)
  const [speaker, setSpeaker] = useState(true)
  const stoppingRef = useRef(false)
  const { getServerNow, synced, isClockUnsure } = useServerTime();

  const [selectedTimer, setSelectedTimer] = useState<{
    timer: SubjectTimerResponse
    duration: number
  }>()

  const [audioPopupProps, setAudioPopupProps] = useState<any>(null)

  const soundRef = useRef<Audio.Sound | null>(null)
  const toastIdRef = useRef<string | null>(null)

  const startAudio = useRef(false)
  const tenMinAudio = useRef(false)

  const fetchedRef = useRef<string | null | undefined>(undefined)
  const attemptedRef = useRef(false)

  const academyDomain = user?.academyDomain?.toLowerCase?.() ?? ''
  const onAcademy = academyDomain || user?.isLearningSpace
  const scope = getStudyScope(user)
  // False when the student signed out or changed academy while a request was on its way.
  const isCurrentScope = () => getStudyScope(useAuthStore.getState().user) === scope

  useEffect(() => {
    return () => {
      const cleanup = async () => {
        try {
          await soundRef.current?.stopAsync()
          await soundRef.current?.unloadAsync()
        } catch (e) {
          console.log({ e })
        } finally {
          soundRef.current = null
        }
      }

      cleanup()
    }
  }, [])

  const resetAudioFlags = () => {
    startAudio.current = false
    tenMinAudio.current = false
  }

  const stopCurrentAudio = async () => {
    try {
      await stopAudioToastSound()
      await soundRef.current?.stopAsync()
      await soundRef.current?.unloadAsync()
    } catch (e) {
      console.log('Error stopping sound:', e)
    } finally {
      soundRef.current = null
    }
  }

  const dismissAudioToast = async () => {
    toast.dismiss()
    await stopCurrentAudio()
    await removeDataStorage(TOAST_EXAM_STATUS)
    setAudioPopupProps(null)
  }

  const handleUpdateAlarm = (data: AlarmResponse, isGet?: boolean) => {
    // A late answer: the alarm changed again meanwhile, e.g. on another device.
    const current = shownAlarm()
    if (current?.id === data.id && isNewerRowVersion(current.rowVersion, data.rowVersion)) return
    setAlarm(data)

    // Its real end rings again.
    if (endNoticeRun === getRunKey(data) && goesOnAfterEnd(current, data)) {
      endNoticeRun = undefined
      void removeDataStorage(TOAST_EXAM_STATUS)
    }

    if (data.status === TimerStatus.Started || data.status === TimerStatus.Paused) {
      setAlarmDuration((data.duration ?? 0) / TOTAL_MILLISECONDS_IN_MINUTE)
      setSpeaker(data.speakerMode)
    } else {
      setAlarmDuration(DEFAULT_ALARM_DURATION)
      setSpeaker(true)
    }

    if (data.status === TimerStatus.Started && !isGet) {
      resetAudioFlags()
    }

    if (data.status === TimerStatus.Stopped) {
      if (endNoticeRun === getRunKey(data)) resetAudioFlags()
      else void resetEverything()
    }
  }

  const resetEverything = async () => {
    resetAudioFlags()
    await dismissAudioToast()
  }

  const showAudioPopup = async (remainSeconds: number, stage: ToastExamStatus, currentAlarm: AlarmResponse) => {
    const status = await getDataStorage(TOAST_EXAM_STATUS)
    if (status === stage) return

    await setDataStorage(TOAST_EXAM_STATUS, stage)
    const nowTime = getServerNow()

    toastIdRef.current = `audio-${nowTime}`

    const audioUrls = currentAlarm.subject?.audioUrls ?? []
    let audioSrc = ''

    if (currentAlarm.speakerMode) {
      switch (stage) {
        case ToastExamStatus.Start:
          audioSrc = audioUrls[0] || audioUrls[1] || DEFAULT_AUDIO_URL
          break
        case ToastExamStatus.PreEnd:
          audioSrc = audioUrls[2] || DEFAULT_AUDIO_URL
          break
        case ToastExamStatus.End:
          audioSrc = audioUrls[3] || DEFAULT_AUDIO_URL
          break
      }
    }

    if (audioSrc && !audioSrc.startsWith('http')) {
      audioSrc = `${BASE_URL}${audioSrc.startsWith('/') ? '' : '/'}${audioSrc}`
    }

    const encodedAudioSrc = audioSrc ? encodeURI(audioSrc) : ''

    const config = {
      soundRef,
      toastId: toastIdRef.current,
      audioSrc: encodedAudioSrc,
      remainTime: remainSeconds,
      alarm: currentAlarm
    }

    setAudioPopupProps(config)
    toast.show(config)
  }

  const handleShowAudioToast = async (remainSeconds: number, start = false, alarmParam?: AlarmResponse) => {
    const currentAlarm = alarmParam ?? alarm
    if (!currentAlarm || noAction) return

    if (start && !startAudio.current) {
      startAudio.current = true
      await showAudioPopup(remainSeconds, ToastExamStatus.Start, currentAlarm)
    }

    if (
      currentAlarm.duration >= 1.5 * TOTAL_MILLISECONDS_IN_TEN_MINUTES &&
      remainSeconds <= TOTAL_SECONDS_IN_TEN_MINUTES &&
      remainSeconds > 0 &&
      !tenMinAudio.current
    ) {
      tenMinAudio.current = true
      await showAudioPopup(remainSeconds, ToastExamStatus.PreEnd, currentAlarm)
    }

    if (remainSeconds <= 0) {
      // Once per run: the stop clears the flags while another screen may still count.
      if (endNoticeRun === getRunKey(currentAlarm)) return
      endNoticeRun = getRunKey(currentAlarm)
      await showAudioPopup(0, ToastExamStatus.End, currentAlarm)
    }
  }

  const setIsOpenTimerDialog = useAuthStore(state => state.setIsOpenTimerDialog)

  const resetAudio = async () => {
    await removeDataStorage(TOAST_EXAM_STATUS)
  }
  const handleCloseAudioGuide = () => {
    setSelectedTimer(undefined)
  }
  const handleStartSubjectAlarm = (duration: number, subject: SubjectTimerResponse) => {
    setSelectedTimer({ duration, timer: subject })
    setIsOpenTimerDialog(false)
  }

  // The server may have done it although no answer came: take its state, without holding the buttons for it.
  const handleActionError = (error: unknown, messageKey: string) => {
    if (!isCurrentScope()) return
    toast.error(t(messageKey, { message: getErrorMessage(t, error) }))
    void reloadUntilDone()
  }

  const handleStartSelectedSubjectAlarm = async (enable: boolean, duration?: number, subject?: SubjectTimerResponse, startTime?: number, skipPreAlarm?: boolean) => {
    const currentTimer = duration && subject && startTime ? { duration, timer: subject } : selectedTimer
    if (!currentTimer) return
    setLoadingItem(true)
    try {
      const start = onAcademy
        ? startStudentAlarmApi
        : startSuperStudentAlarmApi
      const res = await start({
        duration: currentTimer.duration,
        type: AlarmType.Subject,
        speakerMode: enable,
        subjectId: currentTimer.timer.id,
        startTime: duration && subject && startTime ? startTime : getServerNow()
      }, REQUEST_CONFIG)
      if (!isCurrentScope()) return
      handleUpdateAlarm(res.data)
      await resetEverything()
      if (!skipPreAlarm) {
        await handleShowAudioToast(currentTimer.duration * 60, true, res.data)
      }
    } catch (error) {
      handleActionError(error, "failed_to_start_the_alarm")
    } finally {
      setLoadingItem(false)
    }
  }

  const handleStartAlarm = async (
    type: AlarmType,
    duration: number,
    subject?: SubjectTimerResponse,
    skipPreAlarm?: boolean
  ) => {
    if (type === AlarmType.Subject && !subject) return
    if (type === AlarmType.Subject && !!subject) {
      handleStartSubjectAlarm(duration, subject)
      return;
    }

    setLoadingItem(true)
    try {
      const start = onAcademy ? startStudentAlarmApi : startSuperStudentAlarmApi
      const nowTime = getServerNow()
      const res = await start({
        duration,
        type,
        speakerMode: speaker,
        subjectId: subject?.id,
        startTime: moment(nowTime).utc().valueOf()
      }, REQUEST_CONFIG)
      if (!isCurrentScope()) return

      handleUpdateAlarm(res.data)
      await resetEverything()
      if (!skipPreAlarm) {
        await handleShowAudioToast(duration * 60, true, res.data)
      }
    } catch (error) {
      handleActionError(error, "failed_to_start_the_alarm")
    } finally {
      setLoadingItem(false)
    }
  }

  const handleStopAlarm = async (alarmParam?: AlarmResponse | null, isAutoFinish?: boolean) => {
    const currentAlarm = alarmParam ?? alarm

    if (!isAutoFinish) {
      await dismissAudioToast()
    }

    // Without an id the student never had an alarm.
    if (!currentAlarm?.id || currentAlarm.status === TimerStatus.Stopped || noAction || stoppingRef.current) return

    if (isAutoFinish && autoStop.isSending) return

    stoppingRef.current = true
    if (isAutoFinish) autoStop.isSending = true
    setLoadingItem(true)
    setKeepsCounting(!isAutoFinish)
    if (!isAutoFinish) waitingActions++
    try {
      const pause = onAcademy ? pauseStudentAlarmApi : pauseSuperStudentAlarmApi
      const nowTime = getServerNow()
      const res = await pause({
        id: currentAlarm.id,
        status: TimerStatus.Stopped,
        stopTime: moment(nowTime).utc().valueOf(),
        rowVersion: currentAlarm.rowVersion
      }, REQUEST_CONFIG)
      if (!isCurrentScope()) return

      await removeDataStorage(TOAST_EXAM_STATUS)
      handleUpdateAlarm(res.data)
      setAudioPopupProps(null)
    } catch (error: any) {
      if (isAutoFinish) {
        autoStop.failure = { rowVersion: currentAlarm.rowVersion, at: performance.now() }
      }
      if (!isCurrentScope()) return
      // An automatic stop never shows an error: it goes again later, nothing for the student to do.
      if (!isAutoFinish && error?.response?.status !== 409) toast.error(getErrorMessage(t, error))
      // The server may have done it although no answer came. An exam closes its screen right after this stop.
      if (!isAutoFinish || isRefused(error)) void reloadUntilDone(true)
    } finally {
      if (isAutoFinish) autoStop.isSending = false
      else waitingActions--
      setLoadingItem(false)
      setKeepsCounting(false)
      stoppingRef.current = false
    }
  }

  const handleToggleSpeaker = async (alarmParam?: AlarmResponse | null) => {
    const currentAlarm = alarmParam ?? alarm

    if (!currentAlarm?.id) return
    const next = !speaker
    setSpeaker(next)
    if (soundRef.current) {
      soundRef.current.muted = !next
    }

    try {
      const toggle = onAcademy ? toggleAlarmSpeakerApi : toggleSuperAlarmSpeakerApi

      const res = await toggle({
        id: currentAlarm.id,
        speakerMode: next,
        rowVersion: currentAlarm.rowVersion
      }, REQUEST_CONFIG)

      if (isCurrentScope()) handleUpdateAlarm(res.data)
    } catch {
      if (!isCurrentScope()) return
      setSpeaker(!next)
      if (soundRef.current) {
        soundRef.current.muted = next
      }
    }
  }

  const handleResumeOrPauseAlarm = async () => {
    if (!alarm || !alarm.id || alarm.status == TimerStatus.Stopped) return
    const isPaused = alarm.status === TimerStatus.Paused
    if (isPaused) soundRef.current?.pauseAsync()
    const nowTime = getServerNow()
    setLoadingItem(true)
    setKeepsCounting(true)
    waitingActions++
    try {
      const pause = onAcademy
        ? pauseStudentAlarmApi
        : pauseSuperStudentAlarmApi
      const res = await pause({
        id: alarm.id,
        status: isPaused ? TimerStatus.Started : TimerStatus.Paused,
        pauseTime: !isPaused ? moment(nowTime).utc().valueOf() : 0,
        rowVersion: alarm.rowVersion
      }, REQUEST_CONFIG)
      if (isCurrentScope()) handleUpdateAlarm(res.data)
    } catch (error) {
      handleActionError(error, isPaused ? "failed_to_start_the_alarm" : "failed_to_pause_the_alarm")
    }
    waitingActions--
    setLoadingItem(false)
    setKeepsCounting(false)
  }

  // force: reload although the alarm was fetched before, without a toast when it fails.
  // isFresh: not the answer of a request another screen sent before. Answers whether the server's state was taken.
  const getAlarm = async (force?: boolean, isFresh?: boolean): Promise<boolean> => {
    if (!user?.superId || fetchingRef.current === scope) return false

    if (!force && ((onAcademy && fetchedRef.current === academyDomain) || (!onAcademy && fetchedRef.current === null)) && !open)
      return true
    fetchingRef.current = scope
    attemptedRef.current = true
    // The loading cover takes every tap, so a background reload must not show it.
    if (!force) setFetching(true)
    try {
      const load = onAcademy ? getAlarmApi : getSuperAdminAlarmApi
      let res = force && !isFresh
        ? await shareRequest(`alarm|${scope}`, () => load(REQUEST_CONFIG))
        : await load(REQUEST_CONFIG)
      // "No alarm" has no version to compare: it may be older than the student's first alarm, so ask once more.
      if (isCurrentScope() && shownAlarm()?.id && !res.data.id) res = await load(REQUEST_CONFIG)
      // Another student or academy: this state is no longer wanted.
      if (!isCurrentScope()) return true

      fetchedRef.current = onAcademy ? academyDomain : null
      const reload = getAlarmReload(shownAlarm(), res.data)
      // A background reload must not reset the minutes the student is picking, or hide another screen's toast.
      if (reload === 'idle' && force) setAlarm(res.data)
      else if (reload !== 'stale') handleUpdateAlarm(res.data, reload !== 'newRun')
      return true
    } catch (error) {
      if (!force && isCurrentScope()) toast.error(getErrorMessage(t, error))
      return !isCurrentScope()
    } finally {
      if (fetchingRef.current === scope) {
        fetchingRef.current = undefined
        setFetching(false)
      }
    }
  }

  handleUpdateAlarmRef.current = handleUpdateAlarm
  const reloadUntilDone = useReloadUntilDone(() => getAlarm(true, true))

  useEffect(() => {
    if (!pusher || !user?.superId) return
    const channelName = `${STUDY_SYNC_CHANNEL_PREFIX}${user.superId}`
    const handleAlarmChanged = (raw: unknown) => {
      const payload = parsePayload<AlarmResponse>(raw)
      if (!payload?.id) return
      const current = alarmRef.current
      if (current?.id === payload.id && !isNewerRowVersion(payload.rowVersion, current.rowVersion)) return
      // only a plain update of the same run keeps the audio flags; a restart resets them
      handleUpdateAlarmRef.current?.(
        payload,
        !!current &&
          current.status === payload.status &&
          isSameAlarmRun(current, payload)
      )
    }
    const getEventHandlers = () => [
      { eventName: ALARM_CHANGED_EVENT, handler: handleAlarmChanged }
    ]
    subscribeChannel(pusher, channelName, getEventHandlers).catch(() => {})
    return () => {
      unsubscribeChannelSafe(pusher, channelName, getEventHandlers)
    }
  }, [pusher, user?.superId])

  // Not while an action waits, or when its answer is not drawn yet: the next count rings.
  const canFinish = () => !waitingActions && shownAlarm() === alarm

  const remainTime = useCountDownTimer({
    isLoading: loadingItem && !keepsCounting,
    runningTime: alarm?.totalRunningTime ?? 0,
    duration: alarm?.duration ?? 0,
    startTime: alarm?.startTime,
    lastResumeTime: alarm?.lastResumeTime,
    status: alarm?.status,
    playAudio: (...args) => {
      if (canFinish()) void handleShowAudioToast(...args)
    }
  })

  // Stops the alarm once the server time passes its expiry; after a failed stop, canAutoStop spaces the retries.
  useEffect(() => {
    if (!synced || loadingItem || noAction || alarm?.status !== TimerStatus.Started) return
    let timeout: ReturnType<typeof setTimeout>
    const check = () => {
      if (
        !autoStop.isSending &&
        canFinish() &&
        !isClockUnsure() &&
        isPast(alarm.expiryTime, getServerNow()) &&
        canAutoStop(autoStop.failure, alarm.rowVersion, performance.now())
      ) {
        // The count may not have reached 0 yet, e.g. after a sleep: tell the student here too.
        void handleShowAudioToast(0)
        handleStopAlarm(null, true)
      }
      timeout = setTimeout(check, 1000)
    }
    check()
    return () => clearTimeout(timeout)
  }, [synced, loadingItem, noAction, onAcademy, alarm])

  // The alarm may have changed on another device meanwhile, and a failed stop may go again at once.
  useOnReconnect(() => {
    autoStop.failure = undefined
    const isShown = !!alarmRef.current && isRunning(alarmRef.current)
    if (attemptedRef.current || isShown) void getAlarm(true)
  }, !noAction && !!user?.superId)

  const isAlarmRunning = alarm?.status === TimerStatus.Started

  const alarmClockProps: AlarmClockTabProps = {
    getAlarm: async () => void (await getAlarm()),
    isLoading: isFetching || loadingItem,
    isPlaying: alarm?.status === TimerStatus.Started || alarm?.status === TimerStatus.Paused,
    alarmProps: {
      alarmStatus: alarm?.status,
      onPause: handleResumeOrPauseAlarm,
      onResume: handleResumeOrPauseAlarm,
      onTerminate: handleStopAlarm,
      totalMinutes: alarmDuration,
      remainTime,
      isLoading: loadingItem
    },
    panelProps: {
      value: alarmDuration,
      subjects: timers,
      isLoading: loadingItem,
      onChange: setAlarmDuration,
      onIncrease: (v) => setAlarmDuration((s) => Math.max(0, s + v)),
      onStart: handleStartAlarm,
      onPauseOrResume: handleResumeOrPauseAlarm
    }
  }

  const audioGuideModalProps: AudioGuideModalProps = {
    open: !!selectedTimer,
    audioUrls: selectedTimer?.timer.audioUrls ?? [],
    onClose: handleCloseAudioGuide,
    onStart: (enable: boolean, skipPreAlarm?: boolean) => handleStartSelectedSubjectAlarm(enable, undefined, undefined, undefined, skipPreAlarm)
  }

  return {
    audioPopupProps,
    audioGuideModalProps,
    alarmClockProps,
    isAlarmRunning,
    speaker,
    handleStartSelectedSubjectAlarm,
    disabledSpeaker: loadingItem,
    handleToggleSpeaker,
    getAlarm,
    handleStopAlarm,
    handleResumeOrPauseAlarm
  }
}

export default useAlarm
