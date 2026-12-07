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
  isBackupKeyActive,
  parseBackup,
  runBackupFlight,
  settleBackup,
  shouldSweepBackup
} from "@/utils/helpers/answerBackup";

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

type Backup = { lastAnswerTime?: number; runningTime?: number; questions?: BackupQuestion[]; rejected?: boolean };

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
      key =>
        key.split(".").length >= 4 &&
        academyId !== undefined &&
        key.split(".")[1] === String(academyId) &&
        shouldSyncRecoverKey(key, userId, hasGuestSession)
    ),
    ...pick("grc.", "guest", () => true),
    ...pick("trc.", "textbook", key => key.split(".").length >= 5 && shouldSyncTextbookKey(key, userId, hasGuestSession))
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
    runningTime: data.runningTime || 0,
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
  try {
    outcome = classifyAnswerOutcome(await answerQuestionExam(examCode, body));
  } catch (error) {
    outcome = classifyAnswerOutcome(undefined, error);
  }
  await settleBackup(key, data.lastAnswerTime, outcome, key.replace("rc.", "rb."));
  return outcome;
};

/** Sends a signed-in student's exam backup on their token (refresh included); same keep/remove rules as guests. */
const deliverStudentBackup = (key: string) => runBackupFlight(key, () => doDeliverStudentBackup(key).catch((): AnswerOutcome => "retry"));

const syncTextbookBackup = async (key: string) => {
  const textbookId = Number(key.split(".")[2]);
  const dataStr = await AsyncStorage.getItem(key);
  if (!dataStr) return;
  try {
    const data = JSON.parse(dataStr) as Backup;
    if (!data.questions || !data.questions.length) {
      await AsyncStorage.removeItem(key);
      return;
    }
    const body = {
      lastAnswerTime: data.lastAnswerTime,
      questions: data.questions.map(i => ({
        questionId: i.id,
        selectedAnswers: i.selectedAnswers,
        textualAnswers: i.textualAnswers,
        duration: i.duration,
        isStar: i.isStar,
        answerTime: i.answerTime,
        unit: i.unit
      })),
      timezone: timezone()
    };

    // Same body as before this change (the textbook route takes no runningTime).
    const res = await answerQuestionTextbook(textbookId, body as Parameters<typeof answerQuestionTextbook>[1]);
    if (res.data && res.data.status === 0) {
      throw new Error(res.data.message || "Validation error");
    }
    // Sync success: remove key and rollback key
    await AsyncStorage.removeItem(key);
    await AsyncStorage.removeItem(key.replace("trc.", "trb."));
    if (__DEV__) console.log(`Synced offline answers for textbook ${textbookId}`);
  } catch (err) {
    const error = err as { code?: string; message?: string; response?: { status?: number } };
    if (__DEV__) console.log(`Failed to sync textbook ${textbookId}:`, error?.response?.status ?? error?.message);
    // If not a network error, remove key
    if (error?.code !== "ERR_NETWORK" && error?.message !== "Network Error") {
      await AsyncStorage.removeItem(key);
      await AsyncStorage.removeItem(key.replace("trc.", "trb."));
    }
  }
};

const ROLLBACK_OF: Record<string, string> = { "rb.": "rc.", "grb.": "grc." };

/**
 * Drops exam backups (any user, any guest) that are unreadable, empty, or older than 30 days after their last write,
 * and orphan rollback copies (`rb.`/`grb.`) whose backup is gone or swept. Keys of an open exam screen are left alone.
 */
const sweepExamBackups = async (keys: readonly string[], now: number) => {
  const candidates = keys.filter(key => (key.startsWith("rc.") || key.startsWith("grc.")) && !isBackupKeyActive(key));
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
        await syncTextbookBackup(key);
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
