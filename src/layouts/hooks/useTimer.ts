import { useState, useEffect, useRef, useCallback } from "react"
import moment from "moment"
import _ from "lodash"
import {
    getStudentSubjectListApi,
    getSuperStudentSubjectListApi,
    pauseStudentSubjectApi,
    pauseSuperStudentSubjectApi,
    saveStudentSubjectTimerApi,
    saveSuperStudentSubjectTimerApi,
    startStudentSubjectTimerApi,
    startSuperStudentSubjectTimerApi,
    stopStudentSubjectApi,
    stopSuperStudentSubjectApi
} from "../../services/api/subjectService"
import { SubjectTimerResponse } from "../../utils/types"
import { StudyTimerTabProps } from "../partials/Timer/StudyTimerTab"
import { TimeUpdateDialogProps } from "../partials/Timer/TimeUpdateDialog"
import {
    INTERVAL_SAVE_TIMER,
    STUDY_SYNC_CHANNEL_PREFIX,
    TIMER_CHANGED_EVENT,
    TIMER_KEY
} from "../configs/constants"
import { sortTimersBySubject } from "../configs/fn"
import { isNewerRowVersion } from "@/utils/rowVersion"
import { shareRequest } from "@/utils/shareRequest"
import { getStudyScope } from "@/utils/studyScope"
import { parsePayload } from "@/utils/pusherChannels"
import useAuthStore from "@/store/useAuthStore"
import { TimerStatus } from "@/utils/enums"
import {
    applyTimerAnswer,
    AutoStopFailure,
    canAutoStop,
    getCountTime,
    getErrorMessage,
    isOlderTimerList,
    isPast,
    isRefused,
    TIMER_REQUEST_TIMEOUT_MS,
    toast
} from "@/utils/helpers"
import { DATE_TIME_MIN_VALUE } from "@/utils/constants"
import { useTranslation } from "react-i18next"
import { removeDataStorage, setDataStorage } from "@/utils/storage"
import useServerTime from "@/hooks/useServerTime"
import useOnReconnect from "@/hooks/useOnReconnect"
import useReloadUntilDone from "./useReloadUntilDone"

const REQUEST_CONFIG = { timeout: TIMER_REQUEST_TIMEOUT_MS }

// Shared: several screens use this hook at once.
const autoStop: { isSending: boolean; failure?: AutoStopFailure } = { isSending: false }

const useTimers = (open: boolean, handleToggle: () => void) => {
    const user = useAuthStore(state => state.user)
    const parentViewMode = useAuthStore(state => state.parentViewMode)
    const timers = useAuthStore(state => state.timers)
    const setTimers = useAuthStore(state => state.setTimers)
    const activeTimerId = useAuthStore(state => state.activeTimerId)
    const activeTimerSeconds = useAuthStore(state => state.activeTimerSeconds)
    const setActiveTimerId = useAuthStore(state => state.setActiveTimerId)
    const setActiveTimerSeconds = useAuthStore(state => state.setActiveTimerSeconds)
    const pusher = useAuthStore(state => state.pusher)
    const subscribeChannel = useAuthStore(state => state.subscribeChannel)
    const unsubscribeChannelSafe = useAuthStore(state => state.unsubscribeChannelSafe)
    const saveIntervalRef = useRef<NodeJS.Timeout | null>(null)
    const timerIntervalRef = useRef<NodeJS.Timeout | null>(null)
    const fetchedRef = useRef<string | null | undefined>(undefined)
    const attemptedRef = useRef(false)
    // The scope a load is waiting for: it must not hold back the load of another academy.
    const fetchingRef = useRef<string | undefined>(undefined)
    const { t } = useTranslation()
    const timersRef = useRef<SubjectTimerResponse[]>(timers)
    timersRef.current = timers
    const getTimersRef = useRef<((
        page?: number,
        isLoadMore?: boolean,
        force?: boolean,
        isRetry?: boolean,
        isSilent?: boolean
    ) => Promise<boolean>) | undefined>(undefined)

    const [loadingItem, setLoadingItem] = useState(false)
    const [isFetching, setFetching] = useState(false)
    const [currentPage, setCurrentPage] = useState(1)
    const [hasMore, setHasMore] = useState(true)
    const pageSize = 15;
    const [openTimeUpdateDialog, setOpenTimeUpdateDialog] = useState<SubjectTimerResponse>()
    const { getServerNow, synced, syncAttempted, isClockUnsure } = useServerTime();

    const academyDomain = user?.academyDomain?.toLowerCase?.() ?? ""
    const onAcademy = academyDomain || user?.isLearningSpace
    const scope = getStudyScope(user)
    // False when the student signed out or changed academy while a request was on its way.
    const isCurrentScope = () => getStudyScope(useAuthStore.getState().user) === scope

    const handleChangeTime = (data: SubjectTimerResponse, time: number) => {
        if (!user?.superId) return
        if (
            ((academyDomain !== fetchedRef.current && onAcademy) ||
                (!onAcademy && fetchedRef.current !== null)) &&
            data.id !== activeTimerId
        ) return
        setActiveTimerSeconds(time)
    }

    const handleOpenDialogEditTimer = (data: SubjectTimerResponse) => {
        setOpenTimeUpdateDialog(data)
        handleToggle()
    }

    const handleCloseDialogEditTimer = () => {
        setOpenTimeUpdateDialog(undefined)
        handleToggle()
    }

    // The list on screen now: the next page can come while a request is on its way.
    const currentTimers = () => useAuthStore.getState().timers

    // False when the answer is older than the screen: the running timer must then stay as it is too.
    const showTimerAnswer = (shown: SubjectTimerResponse[], answer: SubjectTimerResponse) => {
        const newTimers = applyTimerAnswer(shown, answer)
        setTimers(sortTimersBySubject(newTimers))
        return newTimers !== shown
    }

    const stopTimer = async (data: SubjectTimerResponse, isAuto: boolean) => {
        if (parentViewMode?.isActive) return
        const isActive = activeTimerId === data.id
        const isStarted = data.status === TimerStatus.Started
        const timerKey = `${TIMER_KEY}.${user?.superId}.${data.id}.${data.timerId}`
        const nowTime = getServerNow()
        if (isAuto) autoStop.isSending = true
        setLoadingItem(true)
        try {
            const stop = onAcademy ? stopStudentSubjectApi : stopSuperStudentSubjectApi
            const res = await stop(data.id, data.timerId, {
                stopTime: moment(nowTime).utc().valueOf(),
                rowVersion: data.rowVersion
            }, REQUEST_CONFIG)
            if (!isCurrentScope()) return
            if (showTimerAnswer(currentTimers(), res.data)) {
                setActiveTimerId(isStarted && isActive ? undefined : data.id)
                handleChangeTime(res.data, 0)
            }
            await removeDataStorage(timerKey)
        } catch (error: any) {
            if (!isCurrentScope()) return
            if (isAuto) {
                autoStop.failure = { rowVersion: data.rowVersion, at: performance.now() }
                // It goes again later, nothing for the student to do. A refusal: take the server's state.
                if (isRefused(error)) void reloadUntilDone()
                return
            }
            toast.error(getErrorMessage(t, error))
            // The server may have done it although no answer came.
            void reloadUntilDone()
        } finally {
            if (isAuto) autoStop.isSending = false
            setLoadingItem(false)
        }
    }
    const handleStopTimer = (data: SubjectTimerResponse) => stopTimer(data, false)

    const handlePauseTimer = async (
        data: SubjectTimerResponse,
        updateState = true,
        onSuccess?: (data: SubjectTimerResponse) => void,
        onError?: (error: any) => void
    ) => {
        if (parentViewMode?.isActive || data.status === TimerStatus.Paused) return data
        const nowTime = getServerNow()
        const timerKey = `${TIMER_KEY}.${user?.superId}.${data.id}.${data.timerId}`
        try {
            const pause = onAcademy ? pauseStudentSubjectApi : pauseSuperStudentSubjectApi
            const res = await pause(data.id, {
                status: TimerStatus.Paused,
                pauseTime: data.pauseTime ?? moment(nowTime).utc().valueOf(),
                timerId: data.timerId,
                rowVersion: data.rowVersion
            }, REQUEST_CONFIG)
            if (!isCurrentScope()) return data
            if (updateState) {
                setTimers(sortTimersBySubject(applyTimerAnswer(currentTimers(), res.data)))
            }
            onSuccess?.(res.data)
            await removeDataStorage(timerKey)
            return res.data
        } catch (error) {
            onError?.(error)
            return data
        }
    }

    const handlePauseAllTimers = async (
        exceptId?: number,
        timerData?: SubjectTimerResponse[],
        onError?: (error: any) => void
    ) => {
        const tasks = (timerData ?? timers)
            .filter(i =>
                i.status === TimerStatus.Started &&
                i.id !== exceptId &&
                i.timerId
            )
            .map(i => handlePauseTimer(i, false, undefined, onError))
        return Promise.all(tasks)
    }

    const handleStartOrPauseTimer = async (
        data: SubjectTimerResponse,
        isRestart?: boolean,
        isTimerRunning?: boolean
    ) => {
        if (parentViewMode?.isActive) return
        const isActive = activeTimerId === data.id
        const isStarted = data.status === TimerStatus.Started
        const isPaused = data.status === TimerStatus.Paused
        const isStopped = data.status === TimerStatus.Stopped
        const timerKey = `${TIMER_KEY}.${user?.superId}.${data.id}.${data.timerId}`

        if (
            isRestart &&
            !isPaused &&
            !isStopped &&
            !isStarted &&
            !data.limitedTimeReached
        ) return

        setLoadingItem(true)
        try {
            const pausedTimers = await handlePauseAllTimers(data.id)
            if (!isCurrentScope()) return
            const getMergedTimers = () => pausedTimers.reduce<SubjectTimerResponse[]>(
                (list, paused) => applyTimerAnswer(list, paused),
                currentTimers()
            )
            const nowTime = getServerNow()

            if (data.timerId && !isRestart) {
                if (!isActive && !isPaused) {
                    setActiveTimerId(data.id)
                    setTimers(
                        sortTimersBySubject(getMergedTimers().map(timer =>
                            timer.id === data.id
                                ? { ...timer, lastResumeTime: moment(nowTime).utc().toISOString() }
                                : timer
                        ))
                    )
                } else {
                    const pause = onAcademy ? pauseStudentSubjectApi : pauseSuperStudentSubjectApi
                    const res = await pause(data.id, {
                        status: isPaused ? TimerStatus.Started : TimerStatus.Paused,
                        pauseTime: !isPaused ? moment(nowTime).utc().valueOf() : 0,
                        timerId: data.timerId,
                        rowVersion: data.rowVersion
                    }, REQUEST_CONFIG)
                    if (!isCurrentScope()) return
                    if (showTimerAnswer(getMergedTimers(), res.data))
                        setActiveTimerId(isStarted && isActive ? undefined : data.id)
                }
            } else {
                const start = onAcademy ? startStudentSubjectTimerApi : startSuperStudentSubjectTimerApi
                const res = await start(data.id, REQUEST_CONFIG)
                if (!isCurrentScope()) return
                const timerSelected = res.data

                const mergedTimers = getMergedTimers()
                const exists = mergedTimers.some(t => t.id === data.id)
                if (!exists) setTimers(sortTimersBySubject([timerSelected, ...mergedTimers]))
                if (!exists || showTimerAnswer(mergedTimers, timerSelected)) {
                    setActiveTimerId(isStarted && isActive ? undefined : data.id)
                    handleChangeTime(timerSelected, 0)
                }
            }

            await removeDataStorage(timerKey)
        } catch (error) {
            if (!isCurrentScope()) return
            toast.error(getErrorMessage(t, error))
            // The server may have done it although no answer came.
            void reloadUntilDone()
        } finally {
            setLoadingItem(false)
        }
    }

    // isFresh: not the answer of a request another screen sent before. Answers whether the server's list was taken.
    const getTimers = async (
        page: number = 1,
        isLoadMore: boolean = false,
        force: boolean = false,
        isRetry: boolean = false,
        isSilent: boolean = false,
        isFresh: boolean = false
    ): Promise<boolean> => {
        if (!user?.superId || fetchingRef.current === scope) return false
        if (
            !force &&
            ((onAcademy && fetchedRef.current === academyDomain) ||
                (!onAcademy && fetchedRef.current === null)) &&
            !open && !isLoadMore
        ) return true

        let isDone = false
        let shouldRetry = false
        // A background reload takes every page loaded so far at once: the running timer may be past the first one.
        const pages = isSilent ? Math.max(1, Math.ceil(timersRef.current.length / pageSize)) : 1
        const size = pages * pageSize
        fetchingRef.current = scope
        attemptedRef.current = true
        setFetching(true)
        try {
            const load = async (): Promise<SubjectTimerResponse[]> => {
                const getList = onAcademy ? getStudentSubjectListApi : getSuperStudentSubjectListApi
                const send = (): Promise<{ data: any }> => getList(size, page, REQUEST_CONFIG)
                const res = isSilent && !isFresh
                    ? await shareRequest(`timers|${scope}|${size}|${page}`, send)
                    : await send()
                return res.data?.items ?? []
            }
            let items = await load()
            // Ask once more, then take the answer as it is: a deleted timer always looks older than the screen.
            if (isOlderTimerList(items, useAuthStore.getState().timers)) items = await load()
            // Another student or academy: this list is no longer wanted.
            if (!isCurrentScope()) return true
            fetchedRef.current = onAcademy ? academyDomain : null

            const newItems = items

            const activeId = newItems.find(
                i =>
                    i.status === TimerStatus.Started &&
                    !i.pauseTime &&
                    !i.limitedTimeReached
            )?.id

            let pauseFailed = false
            const paused = await handlePauseAllTimers(activeId, newItems, () => {
                pauseFailed = true
            })
            if (!isCurrentScope()) return true

            const finalItems = newItems.map(i =>
                paused.find(p => p.id === i.id) ?? i
            )

            setTimers(sortTimersBySubject(isLoadMore ? [...useAuthStore.getState().timers, ...finalItems] : finalItems))
            if (!isLoadMore) {
                setActiveTimerId(activeId)
            }
            
            setHasMore(items.length === size)
            setCurrentPage(isSilent ? pages : page)
            shouldRetry = pauseFailed && !isRetry
            isDone = true
        } catch (error) {
            if (!isCurrentScope()) return true
            // A failed reload keeps the running list; only another academy's list must go. A forced reload can come
            // before this hook's own first fetch (another screen loaded the list): the list is then current too.
            const isCurrentList =
                fetchedRef.current === (onAcademy ? academyDomain : null) ||
                (force && fetchedRef.current === undefined)
            if (!isLoadMore && !isCurrentList) setTimers([])
            if (!isSilent) toast.error(getErrorMessage(t, error))
        } finally {
            if (fetchingRef.current === scope) {
                fetchingRef.current = undefined
                setFetching(false)
            }
        }
        if (shouldRetry) await getTimers(1, false, true, true, isSilent)
        return isDone
    }

    getTimersRef.current = getTimers
    const reloadUntilDone = useReloadUntilDone(() => getTimers(1, false, true, true, true, true))

    useEffect(() => {
        if (!pusher || !user?.superId) return
        const channelName = `${STUDY_SYNC_CHANNEL_PREFIX}${user.superId}`
        const handleTimerChanged = (raw: unknown) => {
            const payload = parsePayload<SubjectTimerResponse>(raw)
            if (!payload?.id) return
            if (payload.isDeleted) {
                getTimersRef.current?.(1, false, true, true, true)
                return
            }
            const current = timersRef.current.find(i => i.id === payload.id)
            // unknown subject ids are ignored: the list is the source of truth for which subjects exist
            if (!current || !isNewerRowVersion(payload.rowVersion, current.rowVersion)) return
            // only the current session or a newer one: a late event for an older timer must not replace it
            const isCurrentOrNewerSession =
                payload.timerId === current.timerId ||
                !current.startTime ||
                moment(payload.startTime).valueOf() >= moment(current.startTime).valueOf()
            if (!isCurrentOrNewerSession) return
            const newList = timersRef.current.map(i => (i.id === payload.id ? payload : i))
            timersRef.current = newList
            setTimers(newList)
            const currentActiveId = useAuthStore.getState().activeTimerId
            if (payload.status === TimerStatus.Started) setActiveTimerId(payload.id)
            else if (currentActiveId === payload.id) setActiveTimerId(undefined)
        }
        const getEventHandlers = () => [
            { eventName: TIMER_CHANGED_EVENT, handler: handleTimerChanged }
        ]
        subscribeChannel(pusher, channelName, getEventHandlers).catch(() => { })
        return () => {
            unsubscribeChannelSafe(pusher, channelName, getEventHandlers)
        }
    }, [pusher, user?.superId])

    const loadMoreTimers = () => {
        if (!hasMore || isFetching) return
        getTimers(currentPage + 1, true)
    }

    const selectedTimer = timers.find(i => i.id === activeTimerId)

    const handleSaveTimer = useCallback(async () => {
        if (
            parentViewMode?.isActive ||
            !selectedTimer ||
            selectedTimer.status !== TimerStatus.Started ||
            loadingItem ||
            selectedTimer.pauseTime
        ) return

        try {
            const nowTime = getServerNow()
            const save = onAcademy ? saveStudentSubjectTimerApi : saveSuperStudentSubjectTimerApi
            const res = await shareRequest(
                `check-in|${scope}|${selectedTimer.id}|${selectedTimer.timerId}|${selectedTimer.lastResumeTime}`,
                () => save(
                    selectedTimer.id,
                    selectedTimer.timerId,
                    { savedTime: moment(nowTime).utc().valueOf() },
                    REQUEST_CONFIG
                )
            )
            const timerResponse = res.data.data
            if (!isCurrentScope()) return
            const shown = currentTimers()
            const newTimers = applyTimerAnswer(shown, timerResponse)
            // Older than the screen: the timer was paused or resumed meanwhile.
            if (newTimers === shown) return
            setTimers(sortTimersBySubject(newTimers))
            if (
                timerResponse.status !== TimerStatus.Started &&
                useAuthStore.getState().activeTimerId === selectedTimer.id
            ) setActiveTimerId(undefined)
        } catch { }
    }, [
        selectedTimer?.id,
        selectedTimer?.status,
        selectedTimer?.pauseTime,
        loadingItem,
        onAcademy,
        timers,
        parentViewMode?.isActive
    ])

    useEffect(() => {
        if (
            parentViewMode?.isActive ||
            !selectedTimer ||
            selectedTimer.status !== TimerStatus.Started ||
            loadingItem ||
            selectedTimer.pauseTime
        ) return

        handleSaveTimer()
        saveIntervalRef.current = setInterval(handleSaveTimer, INTERVAL_SAVE_TIMER)

        return () => {
            if (saveIntervalRef.current) {
                clearInterval(saveIntervalRef.current)
                saveIntervalRef.current = null
            }
        }
    }, [
        selectedTimer?.id,
        selectedTimer?.status,
        selectedTimer?.pauseTime,
        loadingItem,
        parentViewMode?.isActive
    ])

    // Check in first, so the server decides whether the timer had to pause, then take its state.
    useOnReconnect(async () => {
        autoStop.failure = undefined
        if (!attemptedRef.current) return
        await handleSaveTimer()
        await getTimersRef.current?.(1, false, true, true, true)
    }, !!user?.superId)

    // The server time is known, or its sync gave up and the device clock is used.
    const clockReady = synced || syncAttempted

    useEffect(() => {
        if (
            !selectedTimer ||
            selectedTimer.status !== TimerStatus.Started ||
            selectedTimer.id !== activeTimerId ||
            !clockReady
        ) return

        const timerKey = `${TIMER_KEY}.${user?.superId}.${selectedTimer.id}.${selectedTimer.timerId}`
        let ticking = false

        const tick = async () => {
            if (ticking) return
            ticking = true
            const nowTime = getServerNow();
            try {
                const {
                    startTime,
                    lastResumeTime,
                    duration,
                    pauseTime,
                    limitedReachedTime
                } = selectedTimer

                const startOfTime =
                    lastResumeTime !== DATE_TIME_MIN_VALUE
                        ? lastResumeTime
                        : startTime

                if (synced && !isClockUnsure() && isPast(limitedReachedTime, nowTime)) {
                    if (!loadingItem && !autoStop.isSending && canAutoStop(autoStop.failure, selectedTimer.rowVersion, performance.now()))
                        stopTimer(selectedTimer, true)
                    return
                }

                if (startOfTime === DATE_TIME_MIN_VALUE || pauseTime) return

                const time = getCountTime(startOfTime, duration, nowTime)
                if (typeof time !== "number") {
                    handleChangeTime(selectedTimer, 0)
                    return
                }

                const secs = Math.floor(time / 1000)
                handleChangeTime(selectedTimer, secs)

                if (!parentViewMode?.isActive) {
                    await setDataStorage(timerKey, `${nowTime}`)
                }
            } finally {
                ticking = false
            }
        }

        tick()
        timerIntervalRef.current = setInterval(tick, 1000)

        return () => {
            if (timerIntervalRef.current) {
                clearInterval(timerIntervalRef.current)
                timerIntervalRef.current = null
            }
        }
    }, [
        selectedTimer?.id,
        selectedTimer?.status,
        selectedTimer?.pauseTime,
        selectedTimer?.startTime,
        selectedTimer?.lastResumeTime,
        selectedTimer?.duration,
        selectedTimer?.rowVersion,
        activeTimerId,
        loadingItem,
        parentViewMode?.isActive,
        clockReady,
        synced
    ])

    const isTimerRunning = timers.some(t => t.status === TimerStatus.Started)

    const studyTimerProps: StudyTimerTabProps = {
        getTimers: async () => void (await getTimers()),
        isFetching,
        loadingItem,
        subjects: timers,
        activeTimerId,
        time: activeTimerSeconds,
        onStartOrPause: handleStartOrPauseTimer,
        onEditTimer: handleOpenDialogEditTimer,
        onStopTimer: handleStopTimer,
        hasMore,
        loadMoreTimers
    }

    const timeUpdateDialogProps: TimeUpdateDialogProps = {
        seconds: activeTimerSeconds,
        data: openTimeUpdateDialog,
        activeTimerId,
        open: !!openTimeUpdateDialog,
        onClose: handleCloseDialogEditTimer
    }

    return {
        timers,
        studyTimerProps,
        timeUpdateDialogProps,
        isTimerRunning,
        handlePauseCurrentTimer: async (
            onSuccess?: (data: SubjectTimerResponse) => void,
            onError?: (error: any) => void
        ) => {
            if (!selectedTimer) return
            setLoadingItem(true)
            await handlePauseTimer(selectedTimer, true, onSuccess, onError)
            setLoadingItem(false)
        },
        getTimers
    }
}

export default useTimers
