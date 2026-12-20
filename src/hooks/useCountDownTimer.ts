import { useState, useRef, useCallback, useEffect } from "react";
import moment from "moment";
import { ExamStatus } from "@/utils/enums";
import { isValidTime } from "@/utils/helpers";
import { useIsFocused } from "@react-navigation/native";
import { AppState } from "react-native";
import useServerTime from "./useServerTime";
import useCheckExamStatus from "./useCheckExamStatus ";

interface Props {
    lastResumedAt?: string;
    lastResumedTime?: string;
    totalPausedTime?: number;
    lastPausedAt?: string;
    lastPausedTime?: string;
    startTime?: string;
    code?: string;
    status?: ExamStatus;
    duration?: number;
    studentExamSessionId?: number;
    isRunning?: boolean;
    textbookId?: number;
    isCheckStatus?: boolean;
    onFinish: () => void;
}

const ONE_SECOND = 1000;
// At zero, only a correction of the clock larger than this (seconds) starts the countdown again.
const MIN_TIME_BACK = 2;

const useCountDownTimer = (props: Props) => {
    const {
        textbookId,
        lastResumedAt,
        lastPausedAt,
        lastPausedTime,
        lastResumedTime,
        totalPausedTime,
        studentExamSessionId,
        startTime,
        status,
        code,
        isRunning = true,
        isCheckStatus = true,
        duration,
        onFinish,
    } = props;

    const { getServerNow, synced, syncAttempted, isClockUnsure, resync } = useServerTime();
    const [remainTime, setRemainTime] = useState<number>();
    const countdownTimeoutRef = useRef<number | null>(null);
    const isFinishedRef = useRef(false);
    const isTickingRef = useRef(false);
    const isCheckStatusRef = useRef(isCheckStatus);
    const isFocused = useIsFocused();
    const [appState, setAppState] = useState(AppState.currentState);

    const { checkStatus } = useCheckExamStatus(onFinish, status === ExamStatus.Paused || (remainTime !== undefined && remainTime > 0));

    const diffFromNowMs = useCallback((time: string): number => {
        const input = moment.utc(time);
        if (!input.isValid()) return 0;
        return getServerNow() - input.valueOf();
    }, [getServerNow]);

    useEffect(() => {
        const sub = AppState.addEventListener('change', (nextState) => {
            setAppState(nextState);
            if (nextState !== 'active') {
                if (countdownTimeoutRef.current) {
                    clearTimeout(countdownTimeoutRef.current);
                }
                isTickingRef.current = false;
            }
        });

        return () => sub.remove();
    }, []);

    useEffect(() => {
        const isCounting = (status === ExamStatus.InProgress || status === ExamStatus.Paused) && !!startTime && !!duration;
        if (!isCounting) {
            // The exam screen stays mounted: a stale 0 would make the next run's 0 a no-op and never start the status check.
            isFinishedRef.current = false;
            setRemainTime(undefined);
            return;
        }
        if (!isFocused || appState !== 'active') return;
        if (!isRunning) return;
        if (isTickingRef.current) return;

        // Wait for the first server-time sync; if it failed, run on the device clock rather than show 00:00 forever.
        if (!synced && !syncAttempted) return;

        isTickingRef.current = true;
        isFinishedRef.current = false;

        const pauseTime = lastPausedAt ?? lastPausedTime;
        const resumeTime = lastResumedAt ?? lastResumedTime;

        let isActive = true;
        let isTimeChecked = false;

        const tick = () => {
            if (!isActive || !isRunning) return;

            const isValidPauseTime = isValidTime(pauseTime);
            const isValidResumeTime = isValidTime(resumeTime);

            const isCurrentlyPaused = isValidResumeTime
                ? moment.utc(pauseTime).isAfter(moment.utc(resumeTime))
                : isValidPauseTime;

            const pausedTimeDuringCurrentPause = isCurrentlyPaused
                ? diffFromNowMs(pauseTime || '')
                : 0;

            const totalPausedTimeNow = (totalPausedTime || 0) + pausedTimeDuringCurrentPause;

            const elapsed = diffFromNowMs(startTime) - totalPausedTimeNow;

            const remain = duration - Math.floor(elapsed / 1000);

            if (remain <= (isFinishedRef.current ? MIN_TIME_BACK : 0)) {
                setRemainTime(0);
                if (isCheckStatusRef.current) {
                    // The status check decides about the end. Keep looking: the clock may have been ahead.
                    isFinishedRef.current = true;
                    countdownTimeoutRef.current = window.setTimeout(tick, ONE_SECOND);
                    return;
                }
                if (isFinishedRef.current) return;
                // A guest exam ends on this clock alone: confirm the time first when the device clock jumped.
                if (isClockUnsure() && !isTimeChecked) {
                    isTimeChecked = true;
                    resync().catch(() => undefined).then(tick);
                    return;
                }
                isFinishedRef.current = true;
                onFinish();
                return;
            }

            isFinishedRef.current = false;
            setRemainTime(remain);
            countdownTimeoutRef.current = window.setTimeout(tick, ONE_SECOND);
        };

        tick();

        return () => {
            isActive = false;
            isTickingRef.current = false;
            if (countdownTimeoutRef.current) {
                clearTimeout(countdownTimeoutRef.current);
            }
        };
    }, [
        startTime,
        duration,
        status,
        isRunning,
        synced,
        syncAttempted,
        diffFromNowMs,
        lastPausedAt,
        lastPausedTime,
        lastResumedAt,
        lastResumedTime,
        totalPausedTime,
        onFinish,
        isFocused,
        appState,
        isClockUnsure,
        resync,
    ]);

    useEffect(() => {
        if (typeof remainTime === "number" && remainTime <= 0 && isCheckStatusRef.current)
            checkStatus({ code, textbookId, studentSessionId: studentExamSessionId, examStatus: status });
    }, [remainTime]);

    useEffect(() => {
        return () => {
            if (countdownTimeoutRef.current) clearTimeout(countdownTimeoutRef.current);
        };
    }, []);

    return remainTime;
};

export default useCountDownTimer;