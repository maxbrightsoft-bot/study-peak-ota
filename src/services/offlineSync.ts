import AsyncStorage from "@react-native-async-storage/async-storage";
import NetInfo from "@react-native-community/netinfo";
import { AppState } from "react-native";
import { ConfidenceLevel } from "@/utils/enums";
import { answerQuestionExam } from "@/containers/DoExam/apiClients";
import { answerQuestionTextbook } from "@/containers/DoTextbook/apiClients";
import useAuthStore from "@/store/useAuthStore";
import { getGuestSession } from "@/containers/GuestExam/utils/guestSession";
import { deliverGuestBackup } from "@/containers/GuestExam/utils/guestBackup";
import { drainGuestEnds } from "@/containers/GuestExam/utils/guestPendingEnd";
import {
  AnswerOutcome,
  classifyAnswerOutcome,
  dropDeliveredActiveQuestions,
  getHttpStatus,
  isBackupKeyActive,
  parseBackup,
  runBackupFlight,
  settleBackup,
  shouldSweepBackup,
  validRunningTime
} from "@/utils/helpers/answerBackup";
import { EarlierSheet, getExamEndTime } from "@/utils/helpers/answerBackupHistory";
import { ANSWER_REQUEST_TIMEOUT_MS, sendBackupSheet, sentTimesKey } from "@/utils/helpers/answerSendPolicy";
import { noteLateAnswers } from "@/utils/helpers/lateAnswers";
import { getServerNow, resyncServerTime } from "@/hooks/useServerTime";

type BackupQuestion = {
  id: number;
  selectedAnswers?: number[];
  textualAnswers?: string[];
  duration?: number;
  isStar?: boolean;
  confidence?: ConfidenceLevel;
  answerTime?: number;
  unit?: string;
};

type Backup = { activeQuestionIds?: number[]; lastAnswerTime?: number; runningTime?: number; questions?: BackupQuestion[]; rejected?: boolean; studentExamSessionId?: number };

const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/**
 * Exam backups are keyed rc.<academyId>.<examCode>.<userId>. Replay only the signed-in student's own backups,
 * never during a guest exam (the request would go out on the guest token) and never another user's.
 */
export const shouldSyncRecoverKey = (key: string, currentUserId: number | undefined, hasGuestSession: boolean) => {
  if (hasGuestSession || currentUserId === undefined || currentUserId === null) return false;
  return key.split(".")[3] === String(currentUserId);
};

/** Textbook backups are keyed trc.<scope>.<textbookId>.<studentTextbookId>.<userId>: same own-user rule as exams. */
export const shouldSyncTextbookKey = (key: string, currentUserId: number | undefined, hasGuestSession: boolean) => {
  if (hasGuestSession || currentUserId === undefined || currentUserId === null) return false;
  return key.split(".")[4] === String(currentUserId);
};

/** A student exam backup goes out only for its own user, in the academy it was written in, and never in a guest session. */
export const canSendStudentBackup = (
  key: string,
  ctx: { userId?: number; academyId?: number; hasGuestSession: boolean }
): boolean =>
  key.split(".").length >= 4 &&
  ctx.academyId !== undefined &&
  key.split(".")[1] === String(ctx.academyId) &&
  shouldSyncRecoverKey(key, ctx.userId, ctx.hasGuestSession);

/**
 * A textbook backup (trc.<scope>.…) goes out only for its own user, in the space it was written in: scope is the academy id,
 * or `local` in "My study space" (no academy selected), where the screen writes it.
 */
export const canSendTextbookBackup = (
  key: string,
  ctx: { userId?: number; academyId?: number; hasGuestSession: boolean }
): boolean =>
  key.split(".").length >= 5 &&
  key.split(".")[1] === (ctx.academyId !== undefined ? String(ctx.academyId) : "local") &&
  shouldSyncTextbookKey(key, ctx.userId, ctx.hasGuestSession);

export type FlushTarget = { key: string; kind: "student" | "guest" | "textbook" };

type FlushContext = {
  userId: number | undefined;
  /** The selected academy: a student exam backup (rc.<academyId>.…) is sent only there; others stay pending. */
  academyId: number | undefined;
  hasGuestSession: boolean;
  /** The exam screen owning the key is open: it sends that backup itself. */
  isActive: (key: string) => boolean;
};

/**
 * The backups the app flusher sends: the signed-in student's exam (`rc.`) and textbook (`trc.`) backups, and every
 * guest backup (`grc.`: delivered with the live guest token or through late-answers, so also with nobody signed in).
 */
export const selectFlushTargets = (keys: readonly string[], { userId, academyId, hasGuestSession, isActive }: FlushContext): FlushTarget[] => {
  const pick = (prefix: string, kind: FlushTarget["kind"], accept: (key: string) => boolean) =>
    keys.filter(key => key.startsWith(prefix) && !isActive(key) && accept(key)).map(key => ({ key, kind }));
  return [
    ...pick(
      "rc.",
      "student",
      key => canSendStudentBackup(key, { userId, academyId, hasGuestSession })
    ),
    ...pick("grc.", "guest", () => true),
    ...pick("trc.", "textbook", key => canSendTextbookBackup(key, { userId, academyId, hasGuestSession }))
  ];
};

const doDeliverStudentBackup = async (key: string): Promise<AnswerOutcome> => {
  const examCode = key.split(".")[2];
  const data = parseBackup(await AsyncStorage.getItem(key)) as Backup | null;
  if (!data?.questions?.length) {
    await AsyncStorage.removeItem(key);
    return "delivered";
  }
  if (data.rejected) return "rejected";
  const body = {
    lastAnswerTime: data.lastAnswerTime ?? 0,
    runningTime: validRunningTime(data.runningTime, data.questions),
    questions: data.questions.map(i => ({
      questionId: i.id,
      selectedAnswers: i.selectedAnswers,
      duration: i.duration ?? 0,
      isStar: !!i.isStar,
      confidence: i.confidence,
      answerTime: i.answerTime ?? 0,
      textualAnswers: i.textualAnswers,
      unit: i.unit
    })),
    timezone: timezone()
  };
  let outcome: AnswerOutcome;
  let examEndTime: number | undefined;
  try {
    const response = await sendBackupSheet(
      body,
      sheet => answerQuestionExam(examCode, sheet, undefined, undefined, { timeout: ANSWER_REQUEST_TIMEOUT_MS }),
      resyncServerTime,
      getServerNow,
      sentTimesKey(key, data.studentExamSessionId)
    );
    outcome = classifyAnswerOutcome(response);
  } catch (error) {
    outcome = classifyAnswerOutcome(undefined, error);
    examEndTime = getExamEndTime(error);
  }
  const hasInTimeSheet = await settleBackup(key, data.lastAnswerTime, outcome, key.replace("rc.", "rb."), examEndTime, undefined, late => noteLateAnswers(key, late));
  // Ends: each in-time sheet has fewer earlier ones.
  return hasInTimeSheet ? doDeliverStudentBackup(key) : outcome;
};

/** Sends a signed-in student's exam backup on their token (refresh included); same keep/remove rules as guests. */
const deliverStudentBackup = (key: string) =>
  runBackupFlight(key, () => {
    // Another academy's session would get the answers refused (and the backup marked rejected): keep it for later.
    const { user, selectedAcademy } = useAuthStore.getState();
    if (!canSendStudentBackup(key, { userId: user?.id, academyId: selectedAcademy?.id ?? undefined, hasGuestSession: !!getGuestSession() }))
      return Promise.resolve<AnswerOutcome>("retry");
    return doDeliverStudentBackup(key).catch((): AnswerOutcome => "retry");
  });

/** Sends one exam backup now, also while its exam screen is open (which asks for it). */
export const deliverBackup = (key: string): Promise<AnswerOutcome> =>
  key.startsWith("grc.") ? deliverGuestBackup(key, getGuestSession()) : deliverStudentBackup(key);

/** A plain 4xx refusal does not change on a retry, so (as before) its backup goes. 401 (token), 408, 409 (another save at the same moment), 423 (paused), 426 (app update) and 429 are temporary. */
const isFinalHttpRefusal = (error: unknown) => {
  const status = getHttpStatus(error);
  return status !== undefined && status >= 400 && status < 500 && ![401, 408, 409, 423, 426, 429].includes(status);
};

/**
 * Applies what a send of a textbook backup came to. A textbook keeps no rejected backups: a refusal that leaves no
 * in-time sheet removes it (and its rollback copy). Resolves true when an in-time sheet took its place: send again.
 * Never touches a newer write: only the content stamped `sentLastAnswerTime` is removed.
 */
export const settleTextbookBackup = async (
  key: string,
  sentLastAnswerTime: number | undefined,
  outcome: AnswerOutcome,
  examEndTime?: number,
  earlier?: EarlierSheet[],
  rollbackKey?: string
): Promise<boolean> => {
  // examEndTime <= 0 (not started): nothing was in time, so there is no sheet to go back to.
  const hasInTimeSheet = await settleBackup(key, sentLastAnswerTime, outcome, rollbackKey, examEndTime !== undefined && examEndTime > 0 ? examEndTime : undefined, earlier);
  // settleBackup marked it rejected: removing it as delivered drops it (unless a newer write came).
  if (!hasInTimeSheet && outcome === "rejected") await settleBackup(key, sentLastAnswerTime, "delivered", rollbackKey);
  return hasInTimeSheet;
};

/**
 * Sends a textbook backup. Kept on a pause (423), a server error or no network; sent again as its last sheet made
 * before the end when a mock textbook refuses a late tap (420 + examEndTime); dropped, with its trb. copy, when refused for good.
 */
const syncTextbookBackup = async (key: string): Promise<AnswerOutcome> => {
  // Another academy's session would get the answers refused (and the backup dropped): keep it for later.
  const { user, selectedAcademy } = useAuthStore.getState();
  if (!canSendTextbookBackup(key, { userId: user?.id, academyId: selectedAcademy?.id ?? undefined, hasGuestSession: !!getGuestSession() }))
    return "retry";
  const textbookId = Number(key.split(".")[2]);
  const rollbackKey = key.replace("trc.", "trb.");
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return "delivered";
  const data = parseBackup(raw) as Backup | null;
  if (!data) {
    await AsyncStorage.multiRemove([key, rollbackKey]);
    return "delivered";
  }
  if (!data.questions || !data.questions.length) {
    await AsyncStorage.removeItem(key);
    return "delivered";
  }
  const body = {
    lastAnswerTime: data.lastAnswerTime,
    questions: data.questions.map(i => ({
      questionId: i.id,
      selectedAnswers: i.selectedAnswers,
      textualAnswers: i.textualAnswers,
      duration: i.duration,
      isStar: i.isStar,
      // The server sets the confidence from the request: leaving it out would clear the student's marks.
      confidence: i.confidence,
      answerTime: i.answerTime,
      unit: i.unit,
      // Only the questions the student answered themselves count as study (old backups have none: false as before).
      isActivelyAnswered: data.activeQuestionIds?.includes(i.id) ?? false
    })),
    timezoneOffset: new Date().getTimezoneOffset(),
    timezone: timezone()
  };

  let outcome: AnswerOutcome;
  let examEndTime: number | undefined;
  try {
    // The textbook route takes no runningTime.
    outcome = classifyAnswerOutcome(await answerQuestionTextbook(textbookId, body as Parameters<typeof answerQuestionTextbook>[1]));
  } catch (error) {
    outcome = classifyAnswerOutcome(undefined, error);
    if (outcome === "retry" && isFinalHttpRefusal(error)) outcome = "rejected";
    examEndTime = getExamEndTime(error);
    if (__DEV__) console.log(`Failed to sync textbook ${textbookId}:`, getHttpStatus(error));
  }
  // Ends: each in-time sheet has fewer earlier ones.
  if (await settleTextbookBackup(key, data.lastAnswerTime, outcome, examEndTime, undefined, rollbackKey)) return syncTextbookBackup(key);
  // A newer write made during the send must not keep the ids this send delivered.
  if (outcome === "delivered" && data.activeQuestionIds) await dropDeliveredActiveQuestions(key, data.lastAnswerTime, data.activeQuestionIds);
  return outcome;
};

/** Sends one textbook backup now, also while its screen is open (which asks for it). */
export const deliverTextbookBackup = (key: string): Promise<AnswerOutcome> => runBackupFlight(key, () => syncTextbookBackup(key));

const ROLLBACK_OF: Record<string, string> = { "rb.": "rc.", "grb.": "grc." };

/**
 * Drops exam backups (any user, any guest) that are unreadable, empty, or older than 30 days after their last write,
 * and orphan rollback copies (`rb.`/`grb.`) whose backup is gone or swept. Keys of an open exam screen are left alone.
 */
const sweepExamBackups = async (keys: readonly string[], now: number) => {
  const candidates = keys.filter(key => (key.startsWith("rc.") || key.startsWith("grc.") || key.startsWith("trc.")) && !isBackupKeyActive(key));
  const entries = candidates.length ? await AsyncStorage.multiGet(candidates) : [];
  const drop = new Set(entries.filter(([, raw]) => shouldSweepBackup(parseBackup(raw), now)).map(([key]) => key));
  const present = new Set(keys);
  keys.forEach(key => {
    const prefix = Object.keys(ROLLBACK_OF).find(p => key.startsWith(p));
    if (!prefix) return;
    const backupKey = ROLLBACK_OF[prefix] + key.slice(prefix.length);
    if (isBackupKeyActive(backupKey)) return;
    if (!present.has(backupKey) || drop.has(backupKey)) drop.add(key);
  });
  if (drop.size) await AsyncStorage.multiRemove([...drop]);
};

/**
 * Sends every pending backup, one request at a time (guest public routes share one per-IP rate limit): a 429 ends
 * the run, the next trigger goes on. Then retries the queued guest revokes. Never throws, never logs answers or keys.
 */
export const syncOfflineAnswers = async () => {
  try {
    await sweepExamBackups(await AsyncStorage.getAllKeys(), Date.now());
    const guestSession = getGuestSession();
    const targets = selectFlushTargets(await AsyncStorage.getAllKeys(), {
      userId: useAuthStore.getState().user?.id,
      academyId: useAuthStore.getState().selectedAcademy?.id ?? undefined,
      hasGuestSession: !!guestSession,
      isActive: isBackupKeyActive
    });
    for (const { key, kind } of targets) {
      if (kind === "textbook") {
        if ((await deliverTextbookBackup(key)) === "throttled") break;
        continue;
      }
      const outcome = kind === "student" ? await deliverStudentBackup(key) : await deliverGuestBackup(key, getGuestSession());
      if (outcome === "throttled") break;
    }
  } catch (e) {
    if (__DEV__) console.log("Failed to sync offline answers:", (e as { message?: string })?.message);
  }
  await drainGuestEnds().catch(() => {});
};

let isSyncing = false;
let isRerunRequested = false;

/** Single flight: a trigger during a run asks for one more run afterwards. */
export const triggerOfflineSync = () => {
  if (isSyncing) {
    isRerunRequested = true;
    return;
  }
  isSyncing = true;
  isRerunRequested = false;
  syncOfflineAnswers().finally(() => {
    isSyncing = false;
    if (isRerunRequested) triggerOfflineSync();
  });
};

/** App-level (also with nobody signed in): runs now, on reconnect and when the app returns to the foreground. */
export const startOfflineSyncListener = () => {
  const unsubscribeNet = NetInfo.addEventListener(state => {
    if (state.isConnected && state.isInternetReachable) {
      triggerOfflineSync();
    }
  });
  const appStateSub = AppState.addEventListener("change", next => {
    if (next === "active") triggerOfflineSync();
  });
  triggerOfflineSync();
  return () => {
    unsubscribeNet();
    appStateSub.remove();
  };
};
