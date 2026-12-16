import { isTeacherNotJoinedError } from "@/containers/GuestExam/configs/helpers";
import { ExamStatus } from "./constants";
import { ScheduleFormData, ScheduleRequest } from "./type";

export const formatTime = (t: any, timeInMilliseconds: number) => {
  const safeMs = Math.max(0, timeInMilliseconds || 0);
  const hours = Math.floor(safeMs / 3600000);
  const minutes = Math.floor((safeMs % 3600000) / 60000);
  const seconds = Math.floor((safeMs % 60000) / 1000);
  const totalSeconds = Math.floor(safeMs / 1000);
  return totalSeconds < 60
    ? `${totalSeconds}${t("seconds")}`
    : t("hours_mins_seconds", {
        hours: hours,
        mins: minutes,
        seconds: seconds
      });
};

export const convertScheduleFormToRequest = (scheduleFrom: ScheduleFormData) => {
  const date = scheduleFrom.date ?
        scheduleFrom.date.isUTC()
          ? scheduleFrom.date.format("YYYY-MM-DDTHH:mm:ss")
          : scheduleFrom.date
              .startOf("day")
              .utc()
              .format("YYYY-MM-DDTHH:mm:ss")
        : "";
    const schedule: ScheduleRequest = {
      title: scheduleFrom.title,
      startTime: scheduleFrom.startTime?.utc().format("HH:mm:ss") ?? "",
      endTime: scheduleFrom.endTime?.utc().format("HH:mm:ss") ?? "",
      date
    }
    
    return schedule
}

// The join's refusals are 420 (not found, closed, ended); 404 is kept in case a proxy answers it
export const isExamGoneError = (error: any) => [404, 420].includes(error?.response?.status);
// Another join of this attempt won the row: that one went through, so this student is in
export const isJoinConflict = (error: any) => error?.response?.status === 409;

/** Joins from the lobby: a conflict means another join of this attempt went through; a dropped request is tried once more */
export const joinFromLobby = async (join: () => Promise<unknown>): Promise<void> => {
  try {
    await join();
  } catch (error: any) {
    if (isJoinConflict(error)) return;
    if (isExamGoneError(error)) throw error;
    try {
      await join();
    } catch (retryError: any) {
      if (!isJoinConflict(retryError)) throw retryError;
    }
  }
};

export type LobbyProbe =
  | { ok: true; status?: ExamStatus; isLate?: boolean }
  | { ok: false; error: unknown };

/**
 * What the member_removed fallback does with its join: enter the exam, keep waiting, or give up.
 * Only a refusal means the exam is gone. A conflict (start-exam's join won), the teacher reloading their page,
 * or a network error keeps the wait
 */
export const classifyProbe = (probe: LobbyProbe): "enter" | "wait" | "gone" => {
  if (probe.ok) return probe.status !== ExamStatus.Pending || probe.isLate ? "enter" : "wait";
  if (isTeacherNotJoinedError(probe.error) || !isExamGoneError(probe.error)) return "wait";
  return "gone";
};
