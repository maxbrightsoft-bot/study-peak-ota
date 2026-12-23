import useServerTime from "@/hooks/useServerTime";
import { TimerStatus } from "@/utils/enums";
import { getRemainTimeFromMinutes } from "@/utils/helpers";
import { useState, useRef, useEffect } from "react";

interface Props {
    isLoading: boolean;
    startTime?: string;
    lastResumeTime?: string;
    status?: TimerStatus;
    duration?: number;
    runningTime: number;
    playAudio: (time: number, start?: boolean) => void;
}

const ONE_SECOND = 1000;

const useCountDownTimer = (props: Props) => {
    const {
        isLoading,
        startTime,
        lastResumeTime,
        status,
        duration,
        runningTime,
        playAudio,
    } = props;
    

    const [remainTime, setRemainTime] = useState<number>();
    const timeoutRef = useRef<NodeJS.Timeout | null>(null);
    const playAudioRef = useRef(playAudio);
    playAudioRef.current = playAudio;
    const { getServerNow, synced, syncAttempted, isClockUnsure } = useServerTime();
    // The server time is known, or its sync gave up and the device clock is used.
    const clockReady = synced || syncAttempted;

    useEffect(() => {
        if (!duration || !startTime) {
            setRemainTime(undefined);
            return;
        }

        if (isLoading) return;

        if (status === TimerStatus.Paused) {
            setRemainTime(Math.max(Math.floor((duration - runningTime) / ONE_SECOND), 0));
            return;
        }

        if (status !== TimerStatus.Started) return;

        if (!clockReady) {
            setRemainTime(undefined);
            return;
        }

        const tick = () => {
            const serverNow = getServerNow();

            const remain = getRemainTimeFromMinutes(
                startTime,
                duration,
                runningTime,
                serverNow,
                lastResumeTime
            );

            if (typeof remain !== "number") return;

            const seconds = Math.floor(remain / ONE_SECOND);

            // No sound on a time the server has not confirmed.
            if (synced && !isClockUnsure()) playAudioRef.current(seconds);
            setRemainTime(seconds);
            timeoutRef.current = setTimeout(tick, ONE_SECOND);
        };

        tick();

        return () => {
            if (timeoutRef.current) {
                clearTimeout(timeoutRef.current);
                timeoutRef.current = null;
            }
        };
    }, [
        startTime,
        lastResumeTime,
        duration,
        status,
        runningTime,
        isLoading,
        synced,
        clockReady,
    ]);

    return remainTime;
};

export default useCountDownTimer;
