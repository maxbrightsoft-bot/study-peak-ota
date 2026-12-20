import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ExamQuestion,
  Question,
  StoredStudentAnswer,
  StudentAnswerRequest
} from "../config/types";
import { answerQuestionExam } from "../apiClients";
import _ from "lodash";
import useAuthStore from "@/store/useAuthStore";
import useAppStore from "@/store/useAppStore";
import { useTranslation } from "react-i18next";
import { answerRefusedMessage, diffFromNow, isAnswerChangedElsewhere, isInvalidAnswerRequest, getErrorMessage, toast, toISOString, hasAnyTextualAnswer } from "@/utils/helpers";
import { ActivityAction, ActivityResource, AppScreen, ExamStatus, ExamType, QuestionAnswerType, ConfidenceLevel } from "@/utils/enums";
import moment from "moment";
import { ExamSessionResponse } from "@/utils/types";
import { AppState } from "react-native";
import NetInfo from '@react-native-community/netinfo';
import { getDataStorage, removeDataStorage, setDataStorage } from "@/utils/storage";
import useServerTime from "@/hooks/useServerTime";
import { logError } from "@/utils/helpers/crashlyticsLogger";
import { useActivityTracking } from "@/hooks/useActivityTracking";
import { examBackupKeys } from "../config/backupKeys";
import { deliverGuestBackup } from "@/containers/GuestExam/utils/guestBackup";
import { getGuestSession, guestBackupKeys, type GuestSession } from "@/containers/GuestExam/utils/guestSession";
import { AnswerOutcome, classifyAnswerOutcome, isAttemptRemovedOutcome, isExamPausedOutcome, getHttpStatus, holdBackupFlight, markBackupKeyActive, parseBackup, settleBackup, validRunningTime, withBackupKeyLock } from "@/utils/helpers/answerBackup";
import { ANSWER_IDLE_MS, ANSWER_JITTER_MS, ANSWER_REQUEST_TIMEOUT_MS, autoResendDelay, clampAnswerTimes, forgetSentTimes, getSentDuration, getSentTime, hasSavableAnswer, isPermanentRefusal, isQuestionSetRefusal, isSelectionDropped, networkResendDelay, reconnectDelay, slowResendDelay, nextSendAt, NotSentError, overlaySheetAnswers, pickChangedQuestions, pickJitter, pickRefused, POP_QUIZ_DEBOUNCE_MS, sendWithRightClock, sentTimesKey, SERVER_CLOCK_TOLERANCE_MS, shouldReloadQuestions, shouldResendFull, STAMP_AHEAD_LIMIT_MS } from "@/utils/helpers/answerSendPolicy";
import { createReconnectDetector } from "@/utils/helpers/reconnectDetector";
import { areLateAnswersTold, forgetLateAnswers, markLateAnswersTold, noteLateAnswers, noteSavedAnswers, onLateAnswer, takeLateAnswers } from "@/utils/helpers/lateAnswers";
import { getExamEndTime, keepEarlierSheets } from "@/utils/helpers/answerBackupHistory";
import { deliverBackup, triggerOfflineSync } from "@/services/offlineSync";
import { isAttemptPaused } from "../config/liveEvents";

/** Bounds the backup re-send before a manual finish: offline, the backup simply stays for the app flusher. */
const FINISH_FLUSH_TIMEOUT_MS = 5000;
/** The longest a flush waits: a pause, an end or a finish must not hang on a request. The send itself goes on and settles its backup. */
const FLUSH_BOUND_MS = 3000;
/** A pop quiz refuses answers after Finish, so Finish waits this long for the last one; also the limit of its requests. */
export const POP_QUIZ_WAIT_MS = 20000;
/** With less than this left after a pause, the waiting answers go out at once instead of after a random wait. */
const RESUME_AT_ONCE_MS = 10000;
/** A refusal waits at most this long for the end of Finish, which takes up to POP_QUIZ_WAIT_MS in a pop quiz. */
const HAND_IN_REFUSAL_WAIT_MS = 30000;
const DATE_TIME_FORMAT = "YYYY-MM-DDTHH:mm:ss.SSSZ"

/** Resolves when the work ends, or after ms; the work goes on. */
const within = (work: Promise<unknown>, ms: number) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>(resolve => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
};

/** When the exam ends, as the countdown shows it; undefined when it has no duration. */
const getExamEnd = (exam?: ExamSessionResponse): number | undefined => {
  if (!exam?.duration) return undefined;
  const start = moment.utc(exam.isLate ? exam.startTimeSession : exam.startTime).valueOf();
  return start + moment.duration(exam.duration).asMilliseconds() + (exam.totalPausedTime || 0);
};

/** A question as a send carries it: an answer has at least 1 s, and a time spent has an answer time. */
const toAnswer = (question: Question, sheetTime: number, isActivelyAnswered: boolean) => {
  let duration = Math.max(0, Math.round(question.duration || 0));
  let answerTime = question.answerTime && question.answerTime > 0 ? question.answerTime : 0;
  if (answerTime > 0 && duration === 0) {
    duration = 1000;
  } else if (duration > 0 && answerTime === 0) {
    answerTime = sheetTime;
  }
  return {
    questionId: question.id,
    selectedAnswers: question.selectedAnswers,
    textualAnswers: question.textualAnswers,
    duration,
    isStar: !!question.isStar,
    confidence: question.confidence,
    answerTime,
    unit: question.unit,
    isActivelyAnswered
  };
};

/** Attempts (sentTimesKey) with an answer made at an earlier time than one sent before it: the clock was ahead, and is corrected. */
const correctedClocks = new Set<string>();

type SentAnswer = StudentAnswerRequest['questions'][number];
const contentOf = ({ selectedAnswers, textualAnswers, unit, isStar, confidence, duration }: SentAnswer) =>
  JSON.stringify([selectedAnswers ?? [], textualAnswers ?? [], unit ?? '', !!isStar, confidence ?? null, duration]);

/** Whether the sent question is what the screen shows. Not by its times: they may have been lowered meanwhile. */
const isSentAsShown = (sent: SentAnswer, shown: Question) => contentOf(sent) === contentOf(toAnswer(shown, 0, false));

/** Whether the server holds each of these answers already, also when more time was spent on them since. */
const isAllAccepted = (sent: SentAnswer[], accepted?: Question[]): boolean =>
  sent.every(q => {
    const older = accepted?.find(a => a.id === q.questionId);
    return !!older && contentOf({ ...q, duration: 0 }) === contentOf({ ...toAnswer(older, 0, false), duration: 0 });
  });

/** The person who answers on this device now: a guest by their own backups (a new token is the same guest). */
const getPerson = (isGuest: boolean): string | undefined => {
  if (!isGuest) return useAuthStore.getState().user?.id?.toString();
  const session = getGuestSession();
  return session && `guest ${session.backupScope ?? session.token}`;
};

/** A refused sheet, and the questions as the server last accepted them. */
type RefusedSheet = { sent: SentAnswer[]; before: Question[] };

/** The questions with what the refused sheet changed taken back; a question changed again since keeps its newer answer. */
const takeBack = (questions: Question[], { sent, before }: RefusedSheet): Question[] =>
  questions.map(question => {
    const refused = sent.find(q => q.questionId === question.id);
    const older = before.find(q => q.id === question.id);
    return refused && older && isSentAsShown(refused, question) && !isSentAsShown(refused, older) ? older : question;
  });

/** Whether the sheet shows a refused answer that differs from the accepted one: only then is something taken back. */
const isRefusedShown = (questions: Question[], { sent, before }: RefusedSheet) =>
  sent.some(refused => {
    const question = questions.find(q => q.id === refused.questionId);
    const older = before.find(q => q.id === refused.questionId);
    return !!question && isSentAsShown(refused, question) && !(older && isSentAsShown(refused, older));
  });

/** The questions with what the server took from this send. */
const withAccepted = (questions: Question[], sent: SentAnswer[]): Question[] =>
  questions.map(question => {
    const taken = sent.find(q => q.questionId === question.id);
    if (!taken) return question;
    const { selectedAnswers, textualAnswers, unit, isStar, confidence, duration, answerTime } = taken;
    return { ...question, selectedAnswers, textualAnswers, unit, isStar, confidence, duration, answerTime } as Question;
  });

/** The sheet the screen goes back to when a send is refused. */
interface RollbackSheet {
  lastAnswerTime: string;
  runningTime: number;
  questions: Question[];
}

/**
 * Where a send goes, fixed when it is made: the screen may show another exam (the same hook serves every exam of the
 * tab) by the time a paced or queued send goes out.
 */
interface SendTarget {
  examCode: string;
  recoverKey?: string;
  rollbackKey?: string;
  /** Guest: the attempt's own session and id. Its answers go out on that token only, also after a retake started another one. */
  guestSession?: GuestSession;
  /** Who made it: a message after the screen closed is only for them (a shared device). */
  person?: string;
  studentExamSessionId?: number;
  /** Under which the times of its sends are kept (sentTimesKey). */
  sentKey: string;
  isPopQuiz: boolean;
  /** Only the changed questions (a regular exam send); a callback send and a pop quiz send the full list. */
  isPartial: boolean;
}

interface ScheduledAnswerCall {
  body: StudentAnswerRequest;
  lastAnswerTime: string;
  callback?: Function;
  /** The callbacks of queued sends this one replaced: they run after it. */
  replacedCallbacks?: Function[];
  skipAutoNext?: boolean;
  target: SendTarget;
  /** The value of resetCount when the send was made: after a restart or a leave it is an old sheet's send. */
  resetCount: number;
  /** The value of restartCount when the send was made: after a restart it must not go out any more. */
  restartCount: number;
  /** A resend of a send with a callback: its failure is not shown, like that send's. */
  isQuiet?: boolean;
  /** Pop quiz: the sheet before this send, handed down to a newer send that reports a refusal of the whole sheet (an exam: acceptedSheets). */
  rollback?: RollbackSheet;
}

interface Props {
  examId?: number;
  exam?: ExamSessionResponse;
  examCode: string;
  questionList?: Question[];
  isEnding?: boolean;
  isProgressing?: boolean;
  updateExam?: React.Dispatch<React.SetStateAction<ExamSessionResponse | undefined>>
  updateQuestionList?: (questions: Question[]) => void;
  updateExamLastTimeAnswer?: (lastTimeAnswer: string) => void;
  handleExamEnded?: () => void;
  handleUpdateSlider?: (questionId: number) => void;
  handleNextQuestion: (isError?: boolean) => void
  /** Guest exam: no signed-in user/academy; its recovery keys are scoped by the child (guestBackupScope). */
  isGuest?: boolean
  /** Guest: this attempt's session. Its answers go out on this token only, also after a retake started another one. */
  guestSession?: GuestSession
  /** The guest session's backupScope (undefined: the bare exam code, older sessions). */
  guestBackupScope?: string
  /** Guest: the academy of the attempt, stored in the backup so it can be delivered without a token. */
  guestAcademy?: { domain: string; isLearningSpace: boolean }
  /** A send was refused because the exam is paused: the screen may have missed the pause (offline) and should re-read it. */
  onExamPaused?: () => void
  /** Guest: a send was refused because the teacher deleted this attempt: the screen ends the guest exam. */
  onAttemptRemoved?: () => void
  /** The server says the teacher changed the exam's questions: the screen should tell the student and reload it. */
  onQuestionsChanged?: () => void
  /** A send was refused because the answers changed elsewhere: take the saved ones from the server. */
  onAnswersRefused?: () => void
  /**
   * The full list was refused for a changed question set (an old server while the teacher edits): load the questions
   * again and show keep(list), the unsent answers put back on them. Resolves true when that list is on the screen.
   */
  reloadKeepingAnswers?: (keep: (questions: Question[]) => Question[] | undefined) => Promise<boolean>
}
const useExamSolving = (props: Props) => {
  const {
    examId,
    exam,
    examCode,
    updateExam,
    questionList = [],
    isEnding = false,
    isProgressing = true,
    updateExamLastTimeAnswer,
    updateQuestionList,
    handleExamEnded,
    handleUpdateSlider,
    handleNextQuestion,
    isGuest = false,
    guestSession,
    guestBackupScope,
    guestAcademy,
    onExamPaused,
    onAttemptRemoved,
    onQuestionsChanged,
    onAnswersRefused,
    reloadKeepingAnswers
  } = props;
  const isAutoNextQuestion = useAppStore(state => state.isAutoNextQuestion);
  const { getServerNow, synced, syncAttempted, syncing, resync, retryNow } = useServerTime();
  const { track, trackError } = useActivityTracking({ screen: AppScreen.DoExam })

  const getServerTimeFormatted = useCallback(() => {
    const serverNow = getServerNow();
    const time = moment(serverNow).format(DATE_TIME_FORMAT);
    const now = toISOString(time);
    const nowTime = moment(now).utc().valueOf();
    return { time, now, nowTime };
  }, [getServerNow]);

  const lastStamp = useRef(0);
  /** The last stamp made by counting up from an answer the server holds, not read from the clock. */
  const countedStamp = useRef<number | undefined>(undefined);
  /** The last time the stamps were lowered (a new object each time): a send made before it may carry a later time than newer taps. */
  const stampCorrection = useRef<{ at: number } | undefined>(undefined);
  /**
   * The device clock was ahead and is corrected: everything unsent of this attempt goes back to the right time, so the
   * new tap is still the newest and the server does not refuse it as a time in the future.
   */
  const lowerStamps = (nowTime: number) => {
    // Not below the answer the server already took or is about to take (it allows a clock a little ahead): it would refuse the next one.
    const savedAt = examRef.current?.lastAnswerTime ? moment.utc(examRef.current.lastAnswerTime).valueOf() : 0;
    const endTime = getExamEnd(examRef.current) ?? Infinity;
    const at = Math.max(nowTime, ...[savedAt, inFlightTime.current].filter(time => time - nowTime <= SERVER_CLOCK_TOLERANCE_MS && time <= endTime));
    // The next stamps count up from that answer.
    if (at === lastStamp.current) countedStamp.current = at;
    if (at >= lastStamp.current) return;
    // Counted up from that answer's time: lowered to it, two taps would get the same one.
    if (at > nowTime && lastStamp.current === countedStamp.current) return;
    // A send that waits behind the running one may hold an older value of a newer change: that change stays later than it.
    const queued = pendingApiCall.current;
    const queuedTime = queued?.target.recoverKey === recoverKeyRef.current && queued!.body.lastAnswerTime >= at ? queued!.body.lastAnswerTime : undefined;
    const newest = queuedTime !== undefined && queuedTime < lastStamp.current ? at + 1 : at;
    const changed = changedFor(recoverKeyRef.current);
    changed.forEach((stamp, id) => changed.set(id, queuedTime !== undefined && stamp > queuedTime ? newest : Math.min(stamp, at)));
    settledTime.current = Math.min(settledTime.current, at);
    const unsent = unsentBackup.current;
    if (unsent) unsentBackup.current = { ...clampAnswerTimes(unsent, newest), earlier: unsent.earlier?.map(sheet => clampAnswerTimes(sheet as unknown as StoredStudentAnswer, at)) };
    // In place: their timers hold these objects.
    [pendingApiCall.current, ...Object.values(scheduledCalls.current)].forEach(call => {
      const to = call === queued ? at : newest;
      if (!call || call.target.recoverKey !== recoverKeyRef.current || call.body.lastAnswerTime <= to) return;
      call.body = clampAnswerTimes(call.body, to);
      call.lastAnswerTime = new Date(to).toISOString();
    });
    clearAutoResend();
    stampCorrection.current = { at };
    lastStamp.current = newest;
    countedStamp.current = newest;
  };
  /**
   * The time of an answer tap. Strictly increasing: two taps in one millisecond, or a clock that stepped back, must not
   * give a later tap a stamp a queued send's body already covers (that send would carry the new question's old value).
   */
  const getAnswerStamp = useCallback(() => {
    const { time, now, nowTime } = getServerTimeFormatted();
    // An answer the server took from a clock that was ahead: it refuses an earlier time.
    const savedAt = examRef.current?.lastAnswerTime ? moment.utc(examRef.current.lastAnswerTime).valueOf() : 0;
    if (savedAt > nowTime && savedAt - nowTime <= SERVER_CLOCK_TOLERANCE_MS && savedAt > lastStamp.current && examRef.current?.examType !== ExamType.PopQuiz) lastStamp.current = countedStamp.current = savedAt;
    const endTime = getExamEnd(examRef.current) ?? Infinity;
    const isEndedByStamp = lastStamp.current >= endTime && nowTime < endTime;
    if ((isEndedByStamp || lastStamp.current - nowTime > STAMP_AHEAD_LIMIT_MS) && examRef.current?.examType !== ExamType.PopQuiz) lowerStamps(nowTime);
    if (nowTime > lastStamp.current) {
      lastStamp.current = nowTime;
      return { time, now, nowTime };
    }
    if (countedStamp.current === lastStamp.current) countedStamp.current += 1;
    lastStamp.current += 1;
    const bumped = moment(lastStamp.current).format(DATE_TIME_FORMAT);
    return { time: bumped, now: toISOString(bumped), nowTime: lastStamp.current };
  }, [getServerTimeFormatted]);

  const user = useAuthStore(state => state.user)
  const selectedAcademy = useAuthStore(state => state.selectedAcademy)
  const academyId = selectedAcademy?.id
  const academyDomain: string | undefined = user?.academyDomain;
  const userId: number | undefined = user?.id;

  const { t } = useTranslation();
  const apiTimeouts = useRef<{ [key: string]: NodeJS.Timeout }>({});

  const ltAnswerTime = useRef<string | undefined>(undefined);
  // The student tapped the locked sheet: the lock banner shows even before the first sync run gave up.
  const [lockTapped, setLockTapped] = useState(false);
  useEffect(() => {
    if (synced) setLockTapped(false);
  }, [synced]);
  const serverTimeLock = useMemo(
    () => ({
      visible: !synced && (syncAttempted || lockTapped),
      syncing,
      onRetry: () => void retryNow().catch(() => undefined)
    }),
    [synced, syncAttempted, lockTapped, syncing, retryNow]
  );
  const runningTimeRef = useRef<number | undefined>(undefined);
  // The running time (server clock) of the previous tap: each tap adds only the time since then to its question.
  const lastRealTotalRef = useRef<number | undefined>(undefined);
  const totalAnsweredTimeRef = useRef<number | undefined>(undefined);
  const isCallingApi = useRef<boolean>(false);
  const pendingApiCall = useRef<ScheduledAnswerCall | null>(null);
  /**
   * Per attempt (recoverKey): questions changed since the last send that took them, with the lastAnswerTime of their
   * latest change; a regular send carries only these (the backup keeps the full sheet).
   */
  const changedSets = useRef(new Map<string, Map<number, number>>());
  const changedFor = (key?: string) => {
    const k = key ?? '';
    let set = changedSets.current.get(k);
    if (!set) changedSets.current.set(k, (set = new Map<number, number>()));
    return set;
  };
  /** When the oldest unsent change was made and the jitter picked for this batch, per exam (rollbackKey); an exam's entry goes when its batch goes out. */
  const batchStart = useRef<Record<string, { firstChangeAt: number; jitterMs: number }>>({});
  /** Attempts (recoverKey) whose server refused a partial send with QuestionIdsDoNotMatch (an old backend): their sends are full. */
  const serverNeedsFull = useRef(new Set<string>());
  /**
   * Attempts (recoverKey) with a full sheet (a restored backup) not settled yet: it may hold answers that are in no
   * changed set, and a delivered partial send would remove their only copy. Their sends stay full until one is settled.
   */
  const fullSendOwed = useRef(new Set<string>());
  /** Raised by a restart and by leaving: a send made before it must not act on the new sheet. */
  const resetCount = useRef(0);
  /**
   * Automatic resend after a temporary failure when the student taps nothing more: the waiting timer and how many
   * resends this run of failures used (network errors count apart), and whether the student saw the failure. A delivered or refused send ends
   * the run; a new tap replaces the waiting resend, and leaving the screen cancels it (the backup keeps the answers for
   * the app flusher).
   */
  const autoResend = useRef<{ timer?: ReturnType<typeof setTimeout>; attempt: number; networkAttempt: number; isShown?: boolean }>({ attempt: 0, networkAttempt: 0 });
  const clearAutoResend = () => {
    if (autoResend.current.timer) clearTimeout(autoResend.current.timer);
    autoResend.current.timer = undefined;
  };
  const endAutoResend = () => {
    clearAutoResend();
    autoResend.current.attempt = 0;
    autoResend.current.networkAttempt = 0;
    autoResend.current.isShown = false;
  };
  /** The waiting answers go out after a reconnect or a resume: a whole class has both at the same moment, so after a random wait. */
  const waitingSendTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelWaitingSend = () => {
    clearTimeout(waitingSendTimer.current);
    waitingSendTimer.current = undefined;
  };
  // Send what waits for its timer first: it is newer than the backup recoverAnswers re-sends.
  const sendWaitingAnswers = () => void flushPendingAnswers().finally(() => recoverAnswersRef.current());
  const sendWaitingAnswersIn = (delay: number) => {
    cancelWaitingSend();
    waitingSendTimer.current = setTimeout(() => {
      waitingSendTimer.current = undefined;
      // Left meanwhile: the app flusher sends the backup.
      if (!leftRef.current) sendWaitingAnswers();
    }, delay);
  };
  /** The screen was left (blurred): a send still on its way must not act on the next screen. */
  const leftRef = useRef(false);
  // While the screen is shown it sends its own backup: the app flusher leaves the key alone.
  const releaseBackupKey = useRef<(() => void) | undefined>(undefined);
  const ownBackupKey = (key?: string) => {
    releaseBackupKey.current?.();
    releaseBackupKey.current = key && !leftRef.current ? markBackupKeyActive(key) : undefined;
  };
  const setScreenLeft = useCallback((left: boolean) => {
    leftRef.current = left;
    ownBackupKey(recoverKeyRef.current);
    if (!left) return;
    clearAutoResend();
    cancelWaitingSend();
    // The tab stays mounted: what this screen could not send is the flusher's now.
    triggerOfflineSync();
  }, []);
  useEffect(() => () => clearAutoResend(), []);
  const isScreenLeft = useCallback(() => leftRef.current, []);
  const examCodeRef = useRef(examCode);
  examCodeRef.current = examCode;
  /** The paced send waiting behind each timer (by rollbackKey): a flush sends every one, also another exam's. */
  const scheduledCalls = useRef<{ [key: string]: ScheduledAnswerCall }>({});
  /** The sheet whose full send was refused for a changed question set and already reloaded and resent once. */
  const questionSetResentAt = useRef<number | undefined>(undefined);
  const [recoverExamCode, setRecoveredExamCode] = useState<string>();
  const questionListRef = useRef(questionList);
  questionListRef.current = questionList;
  /** The sheet of the latest tap while its backup is written: not on the screen yet, and the next tap adds to it. */
  const tappedSheet = useRef<{ key?: string; questions: Question[] } | undefined>(undefined);
  const examRef = useRef(exam);
  useEffect(() => {
    examRef.current = exam;
  }, [exam]);

  // Guest keys use their own prefixes and the guest session's scope (see examBackupKeys).
  const { recoverKey, rollbackKey } = useMemo(
    () => examBackupKeys({ examCode, isGuest, guestBackupScope, academyDomain, academyId, userId }),
    [academyDomain, academyId, examCode, userId, isGuest, guestBackupScope]
  );
  /** By attempt: the sheet refused while a newer answer waited. That one is sent with it, then once without it. */
  const refusedSheets = useRef(new Map<string, { sent: SentAnswer[]; isShown: boolean }>());
  /**
   * By attempt, while something is unsent: the sheet the server last accepted. A refused send goes back to it, whoever
   * started the send. Taken from the screen before the first unsent change; one from before a leave is taken again.
   * isUnsure: a send since then got no answer, so the server may hold more than this.
   */
  const acceptedSheets = useRef(new Map<string, RollbackSheet & { resetCount: number; isUnsure?: boolean }>());
  /** Attempts whose screen must take the saved answers from the server again, once nothing waits to be sent. */
  const owedReloads = useRef(new Set<string>());
  /** By attempt: what was refused while the screen closed, not shown. Finish can still fail (settleQuietRefusal). */
  const quietRefusals = useRef(new Map<string, { refused: RefusedSheet[]; message: string; isExamOver: boolean }>());
  /**
   * From the start of Finish until it is done (showFinishRefusal) or failed (settleQuietRefusal): the first refusal that
   * was to be shown meanwhile. Only the newest message stays on the screen, so it waits for the one of Finish.
   */
  const handIn = useRef<{ attempt: string; person?: string; refusal?: { message: string; isExamOver: boolean }; isShown?: boolean; owesReload?: boolean } | undefined>(undefined);
  /** The attempt whose Finish succeeded: nothing shows a refusal kept after that, so it is shown at once. isTold: the student saw one already. */
  const handedIn = useRef<{ attempt: string; isTold: boolean } | undefined>(undefined);
  /** The time of the exam send on its way: the server may take it, so a newer answer must not be earlier. */
  const inFlightTime = useRef(0);
  /** The student is handing in: the screen closes, so a refused resend stays quiet. */
  const isFinishing = useRef(false);
  const isEndingRef = useRef(isEnding);
  isEndingRef.current = isEnding;
  /** The teacher restarted the exam and the screen joins it again: a tap is still on the old sheet. */
  const isRejoining = useRef(false);
  const setRejoining = useCallback((value: boolean) => {
    isRejoining.current = value;
  }, []);
  const getRejoining = useCallback(() => isRejoining.current, []);
  /** Counts the restarts (resetCount also rises on leave, after which the answers are still sent). */
  const restartCount = useRef(0);
  /** The attempt id last seen under each backup key: a student's key stays the same after a restart. */
  const attemptIds = useRef(new Map<string, number>());
  /** The questions tapped since the screen opened, in order: newer than a backup that is read after them. */
  const tappedSinceOpen = useRef(new Set<number>());
  // With the exam code it names the attempt on screen: a guest retake keeps the code but gets its own key.
  const recoverKeyRef = useRef(recoverKey);
  recoverKeyRef.current = recoverKey;

  const latestScheduledCall = useRef<ScheduledAnswerCall | null>(null);

  // The newest unsent backup. Storage is async: reading it back could miss a tap made just before.
  const unsentBackup = useRef<StoredStudentAnswer | null>(null);
  // The changed set stays: a send still waiting for its timer (or queued) after leaving needs it. A restart clears it.
  useEffect(() => () => {
    unsentBackup.current = null;
    tappedSinceOpen.current.clear();
    endAutoResend();
  }, [recoverKey]);
  /** The attempt (recoverKey) whose stored backup was read since the screen opened. */
  const readBackupKey = useRef<string | undefined>(undefined);
  // The newest answer the server saved or refused for good.
  const settledTime = useRef(0);

  useEffect(() => {
    ownBackupKey(recoverKey);
    return () => ownBackupKey(undefined);
  }, [recoverKey]);

  /** The time (ms) since the previous tap, by the server clock. No floor here: the 1 s minimum is in the request mapping. */
  const getDiffTime = (now: string, totalRunningTime: number) => {
    const lastRealTotal = lastRealTotalRef.current ?? examRef.current?.runningTime ?? 0;
    lastRealTotalRef.current = totalRunningTime;
    ltAnswerTime.current = now;
    return Math.max(0, totalRunningTime - lastRealTotal);
  };

  /** A sheet with this running time is on the screen: its time is already in its questions, so the next tap counts from there. */
  const countTimeFrom = (runningTime = 0) => {
    lastRealTotalRef.current = Math.max(lastRealTotalRef.current ?? examRef.current?.runningTime ?? 0, runningTime);
  };

  /** The running time now, from the server clock: start to now, minus the paused time. Never a stored or server value. */
  const getRealRunningTime = (exam: ExamSessionResponse, now: string) =>
    Math.max(
      0,
      moment(now).diff(moment.utc(!exam.isLate ? exam.startTime : exam.startTimeSession).local(), "milliseconds") -
        (exam.totalPausedTime || 0)
    );

  /** Before the first server time sync the device clock may be wrong: the tap is refused, the lock banner shows and a sync starts now. */
  const isAnswerLocked = () => {
    if (synced) return false;
    setLockTapped(true);
    retryNow().catch(() => undefined);
    return true;
  };

  const getLatestSheet = () => (tappedSheet.current?.key === recoverKeyRef.current && tappedSheet.current?.questions) || questionListRef.current;

  /** Only one send waits behind the running one: the latest. What was to run after the replaced one runs after it. */
  const queueCall = (call: ScheduledAnswerCall) => {
    const replaced = pendingApiCall.current;
    const replacedCallbacks = [...(replaced?.replacedCallbacks ?? []), replaced?.callback, ...(call.replacedCallbacks ?? [])].filter((f): f is Function => !!f);
    pendingApiCall.current = { ...call, replacedCallbacks };
  };
  // The queue and the timers run the newest render's send: it reports to the screen's newest handlers.
  const processNextPendingCall = () => {
    const pending = pendingApiCall.current;
    if (pending) {
      pendingApiCall.current = null;
      updateAnswersRef.current(pending);
    }
  };

  /** Takes the refused answers out of the unsent backup, here and in storage: it would be refused as a whole. */
  const dropRefused = async (key: string | undefined, refused: RefusedSheet) => {
    const unsent = unsentBackup.current;
    if (!key || !unsent || key !== recoverKeyRef.current) return;
    const questions = takeBack(unsent.questions, refused);
    unsentBackup.current = { ...unsent, questions };
    if (tappedSheet.current?.key === key) tappedSheet.current = { key, questions };
    await withBackupKeyLock(key, async () => {
      const stored = parseBackup(await getDataStorage(key)) as StoredStudentAnswer | null;
      if (stored?.lastAnswerTime === unsent.lastAnswerTime) await setDataStorage(key, JSON.stringify({ ...stored, questions }));
    });
  };

  /** Takes refused answers off the screen. False when none shows any more: an answer changed since has its own send. */
  const takeOffScreen = (refused: RefusedSheet): boolean => {
    if (!isRefusedShown(getLatestSheet(), refused)) return false;
    const questions = takeBack(questionListRef.current, refused);
    // A tap can come before the next render.
    if (updateQuestionList) questionListRef.current = questions;
    updateQuestionList?.(questions);
    return true;
  };

  /** A refusal reason (status 0), or the title of a 420; a refusal that gives neither has a text of the app. */
  const getRefusalMessage = (message: unknown): string =>
    message && typeof message === "string" ? answerRefusedMessage(t, message) : t("answer_not_accepted");

  const keepQuietRefusal = (attempt: string, refused: RefusedSheet, message: string, isExamOver = false) => {
    if (handedIn.current?.attempt === attempt) {
      if (takeOffScreen(refused) && !isExamOver) showRefusal(attempt, message);
      return;
    }
    const earlier = quietRefusals.current.get(attempt);
    quietRefusals.current.set(attempt, { message, isExamOver, ...earlier, refused: [...(earlier?.refused ?? []), refused] });
  };

  const tellRefusal = (attempt: string, message: string, isExamOver = false) => {
    toast.error(message);
    // The refusal of another answer does not tell them.
    if (isExamOver || message === t("answer_after_exam_end")) markLateAnswersTold(attempt);
  };

  const showRefusal = (attempt: string, message: string, isExamOver = false) => {
    if (handIn.current?.attempt === attempt) handIn.current.refusal ??= { message, isExamOver };
    else {
      if (handedIn.current?.attempt === attempt) handedIn.current.isTold = true;
      tellRefusal(attempt, message, isExamOver);
    }
  };

  /** Handed in and left (the result opens by itself after some exams): a refusal that comes then is told too, once. */
  const showRefusalAfterLeave = (attempt: string, message: string) => {
    if (handIn.current?.attempt === attempt || (handedIn.current?.attempt === attempt && !handedIn.current.isTold)) showRefusal(attempt, message);
  };

  /** Finish can end after the student left and signed out: what it held is not for the next person. */
  const isForThisPerson = (person?: string) => person === getPerson(false) || person === getPerson(true);

  /** A later send saved what the screen shows for these questions: an older refusal of them has nothing left to say. */
  const forgetQuietRefusals = (attempt: string, saved: SentAnswer[]) => {
    const quiet = quietRefusals.current.get(attempt);
    if (!quiet) return;
    const shown = getLatestSheet();
    const isSaved = (id: number) => {
      const question = shown.find(q => q.id === id);
      return !!question && saved.some(q => q.questionId === id && isSentAsShown(q, question));
    };
    const refused = quiet.refused.map(sheet => ({ ...sheet, sent: sheet.sent.filter(q => !isSaved(q.questionId)) })).filter(sheet => isRefusedShown(shown, sheet));
    if (refused.length) quietRefusals.current.set(attempt, { ...quiet, refused });
    else quietRefusals.current.delete(attempt);
  };

  const reloadIfOwed = (attempt: string) => {
    const isWaiting = isCallingApi.current || pendingApiCall.current || latestScheduledCall.current || tappedSheet.current;
    if (isWaiting || !owedReloads.current.delete(attempt)) return;
    onAnswersRefused?.();
  };

  /**
   * The student handed in, and Finish failed: the screen stays open, so an answer refused meanwhile goes back now, with
   * its message and a reload.
   */
  const settleQuietRefusal = (): void => {
    const attempt = recoverKey ?? examCode;
    const { person, refusal, isShown, owesReload } = handIn.current ?? {};
    const waiting = isShown || !isForThisPerson(person) ? undefined : refusal;
    handIn.current = undefined;
    const quiet = quietRefusals.current.get(attempt);
    if (!(quiet || owesReload) || leftRef.current) {
      if (waiting) tellRefusal(attempt, waiting.message, waiting.isExamOver);
      return;
    }
    quietRefusals.current.delete(attempt);
    const isTakenBack = !!quiet && quiet.refused.filter(takeOffScreen).length > 0;
    const shown = waiting ?? (isTakenBack ? quiet : undefined);
    if (shown) tellRefusal(attempt, shown.message, shown.isExamOver);
    owedReloads.current.add(attempt);
    // Answers still unsent: the reload follows their send.
    if (!unsentBackup.current) {
      acceptedSheets.current.delete(attempt);
      reloadIfOwed(attempt);
    }
  };

  /**
   * Finish is done, also when the screen closed meanwhile: the student handed in without an answer refused during it, and
   * is told so once. isExamOver: the exam ended before Finish was saved; then an answer made after its end needs no message.
   */
  const showFinishRefusal = (isExamOver: boolean): void => {
    if (!handIn.current) return;
    const { attempt, person, refusal, isShown } = handIn.current;
    handIn.current = undefined;
    const quiet = quietRefusals.current.get(attempt);
    quietRefusals.current.delete(attempt);
    const isTakenBack = !!quiet && quiet.refused.filter(takeOffScreen).length > 0;
    const shown = refusal ?? (isTakenBack ? quiet : undefined);
    if (!isExamOver) handedIn.current = { attempt, isTold: !!isShown || !!shown };
    if (shown && !isShown && isForThisPerson(person) && !(isExamOver && shown.isExamOver)) tellRefusal(attempt, shown.message, shown.isExamOver);
  };

  /** Finish still runs after a long wait: what was refused meanwhile is shown now, and goes back. */
  const showHeldRefusal = (current: typeof handIn.current) => {
    if (!current || current.isShown || handIn.current !== current) return;
    const quiet = quietRefusals.current.get(current.attempt);
    quietRefusals.current.delete(current.attempt);
    const isTakenBack = !!quiet && quiet.refused.filter(takeOffScreen).length > 0;
    // Finish may still fail: the reload then follows, as for a refusal shown only then.
    current.owesReload = !!quiet;
    const shown = current.refusal ?? (isTakenBack ? quiet : undefined);
    if (!shown) return;
    current.isShown = true;
    if (isForThisPerson(current.person)) tellRefusal(current.attempt, shown.message, shown.isExamOver);
  };

  /**
   * The exam is over: tells a student once about an answer made after its end. A guest sees it on the result; while Finish
   * runs, its end tells it.
   */
  const tellLateAnswers = () => {
    if (!isEndingRef.current || guestSession || !recoverKey || handIn.current || leftRef.current) return;
    if (takeLateAnswers(recoverKey)) toast.error(t("answer_after_exam_end"));
  };
  useEffect(() => {
    if (!isEnding) return;
    tellLateAnswers();
    return onLateAnswer(tellLateAnswers);
  }, [isEnding, recoverKey, !!guestSession]);

  /** Where a send made now goes (see SendTarget). */
  const currentTarget = (isPartial: boolean): SendTarget => {
    const isPopQuiz = examRef.current?.examType === ExamType.PopQuiz;
    return {
      examCode,
      recoverKey,
      rollbackKey,
      guestSession,
      person: getPerson(!!guestSession),
      studentExamSessionId: guestSession ? examRef.current?.studentExamSessionId : undefined,
      sentKey: sentTimesKey(recoverKey ?? examCode, examRef.current?.studentExamSessionId),
      isPopQuiz,
      isPartial: isPartial && !isPopQuiz
    };
  };

  const updateAnswers = async (call: ScheduledAnswerCall) => {
    const { lastAnswerTime, callback, skipAutoNext, target } = call;
    let body = call.body;
    const attempt = target.recoverKey ?? target.examCode;
    const changed = changedFor(target.recoverKey);
    // A regular send takes the changed questions when it really goes out (a change made while it is in flight goes in
    // the next one). A callback send (backup, resend, finish) and a pop quiz carry the full sheet.
    let takenIds: [number, number][] = [];
    let fullBody = body;
    let isFullSend = true;
    if (target.isPartial) {
      // Only a change this body already holds: a question tapped after the body was built (its stamp is newer) has its
      // own, later send, and this body would carry its old value.
      takenIds = Array.from(changed).filter(([, stamp]) => stamp <= body.lastAnswerTime);
      const changedQuestions = pickChangedQuestions(body.questions, new Set(takenIds.map(([id]) => id)));
      const isFullOwed = fullSendOwed.current.has(attempt);
      // Nothing to send: the backup is settled by the next send or the app flusher.
      if (!changedQuestions.length && !isFullOwed) {
        call.replacedCallbacks?.forEach(run => run());
        return;
      }
      takenIds = takenIds.filter(([id]) => changedQuestions.some(q => q.questionId === id));
      takenIds.forEach(([id]) => changed.delete(id));
      // An id with no question in this body (the sheet changed under it) has nothing to send: drop it.
      changed.forEach((stamp, id) => {
        if (stamp <= body.lastAnswerTime && !body.questions.some(q => q.questionId === id)) changed.delete(id);
      });
      // A server that refused a partial send before gets the full list (the changed set still paces and dedupes), and so
      // does one that missed the last full sheet.
      if (!serverNeedsFull.current.has(attempt) && !isFullOwed) {
        body = { ...body, questions: changedQuestions };
        isFullSend = false;
      }
    }
    isCallingApi.current = true;
    const isRestarted = () => call.restartCount !== restartCount.current;
    let endFlight: ((outcome: AnswerOutcome) => Promise<void>) | undefined;
    let res: any = null;
    let error: any = null;
    /** The refusal after which this send went out again without the questions refused before. */
    let earlierRefusal: any = null;
    /** The response that named the questions it did not save: they are taken back and shown at once. */
    let namedRefusal: any = null;
    let isNamedShown = false;
    let namedAnswers: SentAnswer[] | undefined;
    /** An answer left out because it was made after the end waits until it can be told (lateAnswers). */
    let isLateAnswerKept = false;
    /** The screen said itself that the exam is over. */
    let isExamOverTold = false;
    let sentSheet = fullBody.questions;
    const refusedBefore = target.isPopQuiz ? undefined : refusedSheets.current.get(attempt);
    const acceptedSheet = acceptedSheets.current.get(attempt);
    // A pop quiz refused as a whole goes back to its own copy (call.rollback).
    const accepted = target.isPopQuiz ? undefined : acceptedSheet;
    const refusedSheet: RefusedSheet | undefined = refusedBefore && accepted && { sent: refusedBefore.sent, before: accepted.questions };
    /** The student saw the message for these answers already: the send that waited behind holds nothing new, or its new answers were saved. */
    const isRefusalShown = (isRejected: boolean) =>
      !!refusedBefore?.isShown &&
      (earlierRefusal ? !isRejected : sentSheet.every(q => refusedBefore.sent.some(r => r.questionId === q.questionId && contentOf(r) === contentOf(q))));
    const isQuiet = !!callback || !!call.isQuiet;
    // A resend the student did not start (reconnect, resume): only its final refusal is shown, and not while the screen
    // closes, unless this send waited behind a refused one: that one left the rest to it.
    const isClosing = () => isEndingRef.current || isFinishing.current;
    const reportsRefusals = () => !isQuiet || (!target.isPopQuiz && (!isClosing() || !!refusedBefore));
    const serverNow = getServerNow();
    const correctionBefore = stampCorrection.current;
    /** The newest change this send can hold: a tap made after the stamps were lowered is newer, whatever time the body has. */
    const limitToCorrection = (time: number) =>
      stampCorrection.current && stampCorrection.current !== correctionBefore ? Math.min(time, stampCorrection.current.at) : time;
    const isBeforeReset = () => call.resetCount !== resetCount.current;
    // The screen still shows this send's exam: only then may its response change the screen.
    const isOnScreen = () => !leftRef.current && !isBeforeReset() && target.examCode === examCodeRef.current && target.recoverKey === recoverKeyRef.current;
    try {
      // A background send of this backup (started before the screen opened) finishes first, and none starts beside this one.
      if (target.recoverKey) endFlight = await holdBackupFlight(target.recoverKey);
      // The answers behind a request wait for it, so one that hangs must end.
      const send = async (sent: StudentAnswerRequest) => {
        // Restarted during a wait: these answers are not the new attempt's.
        if (isRestarted()) throw new NotSentError('Exam restarted');
        if (!target.isPopQuiz && target.recoverKey === recoverKeyRef.current) inFlightTime.current = sent.lastAnswerTime;
        return answerQuestionExam(target.examCode, sent, target.guestSession, target.studentExamSessionId, {
          timeout: target.isPopQuiz ? POP_QUIZ_WAIT_MS : ANSWER_REQUEST_TIMEOUT_MS
        });
      };
      const sendBody = async () => {
        if (target.isPopQuiz) {
          res = (await send(body)).data;
          return;
        }
        const { response, sheet } = await sendWithRightClock(
          body, send, resync, () => limitToCorrection(getServerNow()), { key: target.sentKey, endTime: isOnScreen() ? getExamEnd(examRef.current) : undefined }
        );
        res = response.data;
        body = sheet;
      };
      /** Takes these questions out of this send: the full sheet, and a resend of it, have their accepted answers again. */
      const leaveOut = (ids: Set<number>) => {
        const older = new Map(acceptedSheet?.questions.map(q => [q.id, q]));
        const withAcceptedOnes = (questions: SentAnswer[]) =>
          questions.map(q => (ids.has(q.questionId) && older.has(q.questionId) ? toAnswer(older.get(q.questionId)!, fullBody.lastAnswerTime, false) : q));
        const sheet = isFullSend ? { ...body, questions: withAcceptedOnes(body.questions) } : undefined;
        fullBody = { ...fullBody, questions: withAcceptedOnes(fullBody.questions) };
        takenIds = takenIds.filter(([id]) => !ids.has(id));
        body = { ...body, questions: body.questions.filter(q => !ids.has(q.questionId)) };
        return sheet ?? clampAnswerTimes(fullBody, body.lastAnswerTime);
      };
      /** Sends the sheet once more without these questions; the full sheet when the server takes nothing else. */
      const sendWithout = async (ids: Set<number>) => {
        const fullSheet = leaveOut(ids);
        res = null;
        if (!serverNeedsFull.current.has(attempt)) {
          await sendBody();
          if (!shouldResendFull(true, res)) return;
          serverNeedsFull.current.add(attempt);
        }
        body = fullSheet;
        isFullSend = true;
        await sendBody();
      };
      await sendBody();
      // A server that still requires the full list refuses every partial send: send this sheet once in full (its
      // stamps and callback stay). Only a refusal of that full send is handled below.
      // It stays so for this attempt: an old server must not get two requests per tap. (HTTP 200, status 0, message
      // "InvalidRequest: QuestionIdsDoNotMatch".)
      if (shouldResendFull(!isFullSend, res)) {
        serverNeedsFull.current.add(attempt);
        body = clampAnswerTimes(fullBody, body.lastAnswerTime);
        isFullSend = true;
        await sendBody();
      }
      // A pop quiz refused (status 0) goes back as a whole. Saved without some answers (status 1), it has no other send for them.
      const named = target.isPopQuiz && res?.status !== 1 ? [] : pickRefused(body.questions, res);
      // Off the screen only a guest has a place (the result) that tells them.
      const current = getGuestSession();
      isLateAnswerKept = target.guestSession ? !!current && guestBackupKeys(current).recoverKey === attempt : isOnScreen();
      const noteLate = (late: SentAnswer[], isTold: boolean) => {
        if (res?.status !== 1 || !isLateAnswerKept) return;
        noteSavedAnswers(attempt, body.questions.filter(q => !late.includes(q)));
        noteLateAnswers(attempt, late.filter(q => !isAllAccepted([q], acceptedSheet?.questions)), isTold);
      };
      if (named.length) {
        namedRefusal = res;
        namedAnswers = [...(namedAnswers ?? []), ...named];
        const ids = new Set(named.map(q => q.questionId));
        const refused: RefusedSheet = { sent: sentSheet.filter(q => ids.has(q.questionId)), before: acceptedSheet?.questions ?? [] };
        const message = res.status === 1 ? t("answer_after_exam_end") : getRefusalMessage(res.message);
        if (isOnScreen() && !reportsRefusals() && isClosing()) keepQuietRefusal(attempt, refused, message);
        else if (isOnScreen()) {
          isNamedShown = takeOffScreen(refused);
          if (isNamedShown) showRefusal(attempt, message);
          if (!acceptedSheet || acceptedSheet.isUnsure || isAnswerChangedElsewhere(res.message)) owedReloads.current.add(attempt);
        }
        noteLate(named, isNamedShown && handIn.current?.attempt !== attempt);
        await dropRefused(target.recoverKey, refused);
        if (res.status === 0 && hasSavableAnswer(body.questions.filter(q => !ids.has(q.questionId)))) {
          await sendWithout(ids);
          // Saved now, maybe without the late ones.
          noteLate(pickRefused(body.questions, res), false);
        } else leaveOut(ids);
        sentSheet = fullBody.questions;
      } else if (res?.status === 1) {
        noteLate([], false);
      } else if (refusedSheet && res?.status === 0 && isInvalidAnswerRequest(res.message) && !isQuestionSetRefusal(!isFullSend, res)) {
        const older = new Map(refusedSheet.before.map(q => [q.id, q]));
        const refusedById = new Map(refusedSheet.sent.map(q => [q.questionId, contentOf(q)]));
        const isRefusedBefore = (q: SentAnswer) => {
          const before = older.get(q.questionId);
          return !!before && refusedById.get(q.questionId) === contentOf(q) && !isSentAsShown(q, before);
        };
        const isNewer = (q: SentAnswer) => refusedById.get(q.questionId) !== contentOf(q);
        if (sentSheet.some(isNewer) && body.questions.some(isRefusedBefore)) {
          earlierRefusal = res;
          await dropRefused(target.recoverKey, refusedSheet);
          if (isOnScreen()) {
            const shown = takeBack(questionListRef.current, refusedSheet);
            questionListRef.current = shown;
            updateQuestionList?.(shown);
          }
          await sendWithout(new Set(sentSheet.filter(isRefusedBefore).map(q => q.questionId)));
        }
      }
      const examResponse = isOnScreen() ? res?.data : undefined;
      if (examResponse) {
        if (!runningTimeRef.current || (examResponse.runningTime && examResponse.runningTime > runningTimeRef.current))
          runningTimeRef.current = examResponse.runningTime;
        if (!totalAnsweredTimeRef.current || (examResponse.totalAnsweredTime && examResponse.totalAnsweredTime > totalAnsweredTimeRef.current))
          totalAnsweredTimeRef.current = examResponse.totalAnsweredTime;
        updateExam?.((prev: any) => {
          // The screen was cleared meanwhile: no exam without an id.
          if (!prev) return prev;
          return ({ ...prev, questions: examResponse?.questions, rowVersion: examResponse?.rowVersion || prev?.rowVersion, runningTime: examResponse?.runningTime, startTime: examResponse?.startTime, totalAnsweredTime: examResponse?.totalAnsweredTime, totalPausedTime: examResponse?.totalPausedTime })
        })
      }
    } catch (err: any) {
      const { nowTime } = getServerTimeFormatted();
      logError(err, {
        action: 'ANSWER_API_FAIL',
        examCode: target.examCode,
        time: nowTime
      })
      error = err;
    } finally {
      // Left, or another exam on screen: the backup is still settled, but nothing on the screen changes.
      const onScreen = isOnScreen();
      // A newer answer that will report a refusal itself: a tap still in its debounce, or a queued send without a
      // callback. A quiet newer send (callback) does not count, so this refusal is still shown. Read before any await.
      // Only a newer send of this exam: another exam's send, or one made before a leave, does not report this one's refusal.
      const isSameExamCall = (c: ScheduledAnswerCall | null) => !!c && c.target.examCode === target.examCode && c.resetCount >= call.resetCount;
      // A tap whose backup is being written counts too: its send comes next.
      const isTapOnItsWay = onScreen && !!tappedSheet.current && tappedSheet.current.key === target.recoverKey;
      const hasReportingNewerAnswer = isTapOnItsWay || isSameExamCall(latestScheduledCall.current) || (isSameExamCall(pendingApiCall.current) && !pendingApiCall.current!.callback);
      if (onScreen && res && res?.status === 1) {
        updateExamLastTimeAnswer?.(body.lastAnswerTime === fullBody.lastAnswerTime ? lastAnswerTime : new Date(body.lastAnswerTime).toISOString());
      }
      const outcome = error ? classifyAnswerOutcome(undefined, error) : classifyAnswerOutcome(res ? { data: res } : undefined);
      const isSettled = outcome === 'delivered' || outcome === 'rejected';
      // Every answer of this send was named: they are dealt with already.
      const isNamedOnly = !!namedRefusal && !error && res === namedRefusal;
      if (isSettled && onScreen) endAutoResend();
      const hasNewerAnswer = hasReportingNewerAnswer || isSameExamCall(pendingApiCall.current);
      if (!target.isPopQuiz && !isRestarted()) {
        if (outcome === 'rejected' && hasNewerAnswer && !isNamedOnly) refusedSheets.current.set(attempt, { sent: sentSheet, isShown: isRefusalShown(true) });
        else if (isSettled && !(earlierRefusal && hasNewerAnswer)) refusedSheets.current.delete(attempt);
      }
      if (!isRestarted()) {
        const latest = acceptedSheets.current.get(attempt);
        // Refused quietly: the answers stay on the screen, and only this sheet tells that they are not saved.
        const isLeftOnScreen = outcome === 'rejected' && onScreen && !reportsRefusals();
        // A tap whose send waits for this one outside the queue (a flush): it is on the screen, not saved.
        const isSavedNow = (id: number) => {
          const sent = outcome === 'delivered' && body.questions.find(q => q.questionId === id);
          const question = getLatestSheet().find(q => q.id === id);
          return !question || (!!sent && isSentAsShown(sent, question));
        };
        const hasUnsentTap = target.recoverKey === recoverKeyRef.current && !target.isPopQuiz && Array.from(changed.keys()).some(id => !isSavedNow(id));
        if (isSettled && !hasNewerAnswer && !hasUnsentTap && !isLeftOnScreen) acceptedSheets.current.delete(attempt);
        else if (error && !isSettled && latest) latest.isUnsure = true;
        else if (outcome === 'delivered' && latest) acceptedSheets.current.set(attempt, { ...latest, questions: withAccepted(latest.questions, body.questions) });
      }
      if (outcome === 'delivered' && onScreen) forgetQuietRefusals(attempt, body.questions);
      // Refused while a newer answer waits: that send reports it, so it must carry these answers too.
      if (isFullSend && (outcome === 'delivered' || (outcome === 'rejected' && !hasNewerAnswer))) fullSendOwed.current.delete(attempt);
      // A temporary failure of an on-screen send that nothing newer replaces: send the full sheet again after a short
      // wait, so the answer is saved even when the student taps nothing more, until it works. Shown once, after the quick
      // resends, also for a quiet send. A network error (no answer from the server) is not shown. This differs from the web, whose app flusher covers the open
      // exam; here the flusher leaves the open exam's backup alone. A pop quiz keeps its own rules.
      const isNetworkError = !!error && (error.code === "ERR_NETWORK" || error.message === "Network Error" || (!target.isPopQuiz && !error.response));
      const isNetworkResend = isNetworkError && !target.isPopQuiz;
      const isThrottled = outcome === 'throttled' && !target.isPopQuiz;
      const canResend = (outcome === 'retry' || isThrottled) && onScreen && !hasReportingNewerAnswer && !(callback && target.isPopQuiz);
      const isWaitingForServer = isThrottled || isExamPausedOutcome(res ? { data: res } : undefined, error);
      const quickDelay = !canResend
        ? undefined
        : isNetworkResend
          ? networkResendDelay(autoResend.current.networkAttempt)
          : autoResendDelay(autoResend.current.attempt, isNetworkError, isWaitingForServer);
      const isAfterQuick = canResend && quickDelay === undefined && !target.isPopQuiz;
      // A 4xx that waiting does not change: no more resends, the backup stays and the next tap sends again.
      const isSlowResend = isAfterQuick && (isWaitingForServer || !isPermanentRefusal(getHttpStatus(error)));
      const resendDelay = isSlowResend ? slowResendDelay() : quickDelay;
      const reportsRefusal = reportsRefusals();
      const isLeftToNewer = target.isPopQuiz ? hasReportingNewerAnswer : hasNewerAnswer;
      const isQuietRefused = isQuiet && reportsRefusal && outcome === 'rejected';
      const showsFailure = isQuietRefused || (isAfterQuick ? !autoResend.current.isShown && (!isQuiet || !isWaitingForServer) : !isQuiet && resendDelay === undefined);
      if (isAfterQuick && showsFailure) autoResend.current.isShown = true;
      if (resendDelay !== undefined) {
        clearAutoResend();
        if (isNetworkResend) autoResend.current.networkAttempt += 1;
        else autoResend.current.attempt += 1;
        const resend: ScheduledAnswerCall = { ...call, body: fullBody, callback: undefined, replacedCallbacks: undefined, isQuiet, skipAutoNext: true, target: { ...target, isPartial: false } };
        const fire = () => {
          autoResend.current.timer = undefined;
          const current = examRef.current;
          const isPausedNow = isAttemptPaused(current);
          // Left, another exam, a pause (the resume sends again) or a newer tap waiting carries these answers instead.
          if (leftRef.current || examCodeRef.current !== target.examCode || recoverKeyRef.current !== target.recoverKey || isPausedNow || latestScheduledCall.current) return;
          // Another send (a quiet one) is running or queued: wait for it, so this sheet still goes out (or is shown).
          if (isCallingApi.current || pendingApiCall.current) {
            autoResend.current.timer = setTimeout(fire, 1000);
            return;
          }
          updateAnswersRef.current(resend);
        };
        autoResend.current.timer = setTimeout(fire, resendDelay);
      }
      // The full list was refused because the teacher changed the questions (an old server that requires the full
      // list): the answers are fine. Keep them, reload the questions and send the full list again, once per sheet.
      const isQuestionSetChanged =
        outcome === 'rejected' && onScreen && (!callback || reportsRefusal) && !hasReportingNewerAnswer && !!reloadKeepingAnswers &&
        isQuestionSetRefusal(!isFullSend, res) && questionSetResentAt.current !== fullBody.lastAnswerTime;
      // Not settled: the reloaded sheet goes out as a new send of the same answers.
      const settledOutcome = isQuestionSetChanged ? 'retry' : outcome;
      // A temporary failure: these questions were not saved, so the next send carries them again.
      // A refusal that a newer waiting send will report: that send carries these questions too, so it is refused and shown.
      const coveredTime = limitToCorrection(fullBody.lastAnswerTime);
      // By content, not by time: a tap made while this sheet was on its way can have an earlier time than the sheet.
      if (outcome === 'delivered' && isFullSend && onScreen)
        getLatestSheet().forEach(question => {
          const sent = fullBody.questions.find(q => q.questionId === question.id);
          if (sent && isSentAsShown(sent, question)) changed.delete(question.id);
        });
      if (!isRestarted() && (!isSettled || (outcome === 'rejected' && hasReportingNewerAnswer))) takenIds.forEach(([id, stamp]) => changed.set(id, Math.max(limitToCorrection(stamp), changed.get(id) ?? 0)));
      // That newer send also takes the screen back when it is refused: to the sheet before this one.
      if (outcome === 'rejected' && hasReportingNewerAnswer && call.rollback) {
        const older = call.rollback;
        const sameExam = (c: ScheduledAnswerCall | null) => !!c && !c.callback && c.target.examCode === target.examCode;
        if (sameExam(latestScheduledCall.current)) latestScheduledCall.current!.rollback = older;
        if (sameExam(pendingApiCall.current)) pendingApiCall.current!.rollback = older;
      }
      if (
        (error && !isNetworkError) ||
        (res && res?.status === 0) ||
        earlierRefusal
      ) {
        // Only a refusal takes the screen back: after a temporary error the next tap's sheet must still hold this
        // answer. A newer waiting send (it holds this answer and the newer taps) takes it back when it is refused.
        const isRefused = outcome === 'rejected' && !isQuestionSetChanged;
        // An exam send with a callback that waits decides too: it may save what was refused here only beside a wrong answer.
        const rollBack = isRefused && onScreen && !isLeftToNewer ? (target.isPopQuiz ? call.rollback : reportsRefusal ? accepted : undefined) : undefined;
        if (rollBack) {
          // A send with a callback may wait with newer answers: they stay.
          const shown = target.isPopQuiz ? rollBack.questions : takeBack(getLatestSheet(), { sent: sentSheet, before: rollBack.questions });
          // A tap can come before the next render.
          if (!target.isPopQuiz && updateQuestionList) questionListRef.current = shown;
          updateQuestionList?.(shown);
          if (ltAnswerTime.current && (diffFromNow(rollBack.lastAnswerTime, serverNow, ltAnswerTime.current) || 0) > 0)
            ltAnswerTime.current = rollBack.lastAnswerTime;
        }
        if (onScreen && isRefused && !skipAutoNext && isAutoNextQuestion) {
          handleNextQuestion(true);
        }

        // The screen shows its own message and ends the guest exam: no generic error toast on top.
        const attemptRemoved = isAttemptRemovedOutcome(res ? { data: res } : undefined, error);
        const isExamOver = error?.response?.data?.errorKey === "ExamHasFinished";
        const errorMessage = earlierRefusal?.message || res?.message || error?.response?.data?.title || error?.response?.data?.message;
        // The server only says that the exam has finished: not that this answer was lost.
        const refusalMessage = isExamOver && !earlierRefusal ? t("answer_after_exam_end") : getRefusalMessage(errorMessage);
        if (isRefused && onScreen && !reportsRefusal && !isLeftToNewer && !isNamedOnly && !attemptRemoved)
          keepQuietRefusal(attempt, { sent: sentSheet, before: acceptedSheet?.questions ?? [] }, refusalMessage, isExamOver);
        // A newer answer is waiting: it carries the same old answers, so it fails too and reports it then.
        const isToldAtEnd = isExamOver && isEndingRef.current && areLateAnswersTold(attempt);
        const isSuperseded = hasReportingNewerAnswer && (outcome === 'retry' || (res?.status === 0 && isInvalidAnswerRequest(res?.message)));
        // attemptRemoved: handled by onAttemptRemoved below.
        // The refusal of the questions left out is shown now: no later send holds them.
        if (onScreen && !attemptRemoved && (!!earlierRefusal || (showsFailure && !isSuperseded && !isToldAtEnd)) && !(outcome === 'rejected' && (isNamedOnly || isNamedShown)) && !isQuestionSetChanged && !isRefusalShown(outcome === 'rejected')) {
          const waiting = refusedSheets.current.get(attempt);
          if (waiting?.sent === sentSheet) waiting.isShown = true;
          if (isRefused || earlierRefusal) {
            showRefusal(attempt, refusalMessage, isExamOver);
            isExamOverTold = isExamOver && !earlierRefusal && handIn.current?.attempt !== attempt;
          }
          else toast.error(errorMessage && typeof errorMessage === "string" ? getRefusalMessage(errorMessage) : getErrorMessage(t, error));
        }
      }
      // Not for an answer refused because the exam is over, nor after a restart or for an attempt removed.
      const offScreenRefusal = onScreen || isRestarted() || isAttemptRemovedOutcome(res ? { data: res } : undefined, error) ? undefined : namedRefusal ?? earlierRefusal ?? (outcome === 'rejected' ? (res ?? error?.response?.data) : undefined);
      const isForSender = target.person !== undefined && isForThisPerson(target.person);
      // The guest result tells a late answer itself.
      const isToldByResult = !!target.guestSession && offScreenRefusal?.status === 1 && isLateAnswerKept;
      if (offScreenRefusal && !isToldByResult && offScreenRefusal.errorKey !== "ExamHasFinished" && isForSender && !isAllAccepted(namedAnswers ?? sentSheet, acceptedSheet?.questions))
        showRefusalAfterLeave(attempt, offScreenRefusal.status === 1 ? t("answer_after_exam_end") : getRefusalMessage(offScreenRefusal.message ?? offScreenRefusal.title));
      // The backup goes only after the server confirmed this same content (a newer write is kept); a final
      // refusal (status 0, 404/410/420) is marked rejected; anything temporary keeps it for the app flusher.
      if (target.recoverKey) {
        // The stored backup has the time the sheet was made with, also when it went out with a corrected one.
        const storedTime = fullBody.lastAnswerTime;
        const isThisAttempt = target.recoverKey === recoverKey;
        if (isThisAttempt && (settledOutcome === 'delivered' || settledOutcome === 'rejected')) settledTime.current = Math.max(settledTime.current, coveredTime);
        const unsent = isThisAttempt ? unsentBackup.current : null;
        const earlier = unsent?.lastAnswerTime === storedTime ? unsent.earlier : undefined;
        const hasInTimeSheet = await settleBackup(target.recoverKey, storedTime, settledOutcome, undefined, getExamEndTime(error), earlier, late => {
          const guest = getGuestSession();
          const isSameGuest = !!guest && guestBackupKeys(guest).recoverKey === attempt;
          if (!isRestarted() && (!target.guestSession || isSameGuest)) noteLateAnswers(attempt, late, isExamOverTold);
        });
        await endFlight?.(settledOutcome);
        // A rescued sheet may not be delivered yet: the next tap's history must still lead back to it.
        if (isThisAttempt && !hasInTimeSheet && (settledOutcome === 'delivered' || settledOutcome === 'rejected') && unsentBackup.current?.lastAnswerTime === storedTime)
          unsentBackup.current = null;
        // Refused because the exam is over: the answers made before its end are sent instead. Not through this screen's
        // own send, whose running time includes the late answers.
        if (hasInTimeSheet) {
          if (onScreen) runningTimeRef.current = undefined;
          await (target.guestSession ? deliverGuestBackup(target.recoverKey, target.guestSession) : deliverBackup(target.recoverKey));
        }
      }
      const stillOnScreen = onScreen && isOnScreen();
      if (stillOnScreen && isExamPausedOutcome(res ? { data: res } : undefined, error)) onExamPaused?.();
      if (stillOnScreen && isAttemptRemovedOutcome(res ? { data: res } : undefined, error)) {
        // The screen says so itself: an answer refused before it does not matter any more.
        handIn.current = undefined;
        onAttemptRemoved?.();
      }
      // A newer answer waiting means this response is stale: its own send reports the change.
      const isQuestionsChanged =
        stillOnScreen &&
        res?.status === 1 &&
        (shouldReloadQuestions(res?.data?.examQuestionIds, questionListRef.current.map(question => question.id), !!res?.data?.questionsChanged, !isFullSend) ||
          // The whole sheet, not only what this send carried: an earlier send's reload is skipped when a newer answer
          // waits. The server skips a question with no time or duration: that one was not dropped.
          isSelectionDropped(fullBody.questions.filter(q => q.answerTime && q.duration), res?.data?.questions)) &&
        !pendingApiCall.current;
      // Refused because the answers changed elsewhere: every later send is refused too until the screen takes the
      // server's answers again. Also when it may hold answers the screen just took back. The send that shows the refusal also asks for the reload.
      const isRefusedAsStale = stillOnScreen && ((outcome === 'rejected' && !isLeftToNewer) || earlierRefusal) && !isAttemptRemovedOutcome(undefined, error) && (accepted?.isUnsure || isAnswerChangedElsewhere((earlierRefusal ?? res)?.message)) && reportsRefusal && !isQuestionSetChanged;
      if (isRefusedAsStale) owedReloads.current.add(attempt);
      // A batch still waiting wrote its own rollback copy (only at its first tap): it stays for that batch.
      if (target.rollbackKey && !batchStart.current[target.rollbackKey]) await removeDataStorage(target.rollbackKey);
      callback?.();
      call.replacedCallbacks?.forEach(run => run());
      isCallingApi.current = false;
      inFlightTime.current = 0;
      // After the send is marked done: a fast reload must not see this very send as a pending answer.
      if (isQuestionsChanged) onQuestionsChanged?.();
      // Saved, but the screen shows something else that is not to be sent: this send was made before a leave, and the screen
      // opened again before the save; or it waited while an earlier refusal took that answer back.
      const isShowingAttempt = !leftRef.current && !isRestarted() && target.recoverKey === recoverKeyRef.current && target.examCode === examCodeRef.current;
      if (isShowingAttempt && !target.isPopQuiz && outcome === 'delivered') {
        const shown = getLatestSheet();
        const isOutdated = (q: SentAnswer) => !changed.has(q.questionId) && shown.some(question => question.id === q.questionId && !isSentAsShown(q, question));
        if (body.questions.some(isOutdated)) owedReloads.current.add(attempt);
      }
      if ((stillOnScreen || isShowingAttempt) && isSettled) reloadIfOwed(attempt);
      if (isQuestionSetChanged && stillOnScreen) {
        questionSetResentAt.current = fullBody.lastAnswerTime;
        let kept: Question[] | undefined;
        // A tap made meanwhile is newer: it has its own send (refused in turn, it reloads with its own sheet).
        const isSheetNewest = () =>
          !latestScheduledCall.current && !pendingApiCall.current && !isCallingApi.current && lastStamp.current <= fullBody.lastAnswerTime;
        reloadKeepingAnswers!(questions => {
          if (!isSheetNewest()) return undefined;
          acceptedSheets.current.set(attempt, { lastAnswerTime, runningTime: fullBody.runningTime, questions, resetCount: resetCount.current });
          return (kept = overlaySheetAnswers(questions, fullBody.questions));
        }).then(isApplied => {
          if (!isApplied || !kept || !isOnScreen() || !isSheetNewest()) return;
          toast.info(t("exam_questions_updated"));
          // Every question counts as changed, so the paced send carries the whole reloaded sheet (same answer time).
          const changedNow = changedFor(target.recoverKey);
          kept.forEach(q => changedNow.set(q.id, fullBody.lastAnswerTime));
          handleUpdateAnswerRef.current(kept, lastAnswerTime, fullBody.lastAnswerTime, fullBody.runningTime, undefined, true);
        });
      }
      processNextPendingCall();
    }
  };
  const updateAnswersRef = useRef(updateAnswers);
  updateAnswersRef.current = updateAnswers;

  const handleUpdateAnswer = async (
    questions: Question[],
    lastAnswerTime: string,
    lastAnswerTimeNum: number,
    runningTime: number,
    questionId?: number,
    skipAutoNext?: boolean
  ) => {
    if (!exam || !recoverKey || isRejoining.current) return;
    const sentKey = sentTimesKey(recoverKey, exam.studentExamSessionId);
    const sentAt = getSentTime(sentKey);
    // Nothing sent: a new attempt, or one that was restarted.
    if (sentAt === undefined) correctedClocks.delete(sentKey);
    else if (lastAnswerTimeNum < sentAt) correctedClocks.add(sentKey);
    const restarts = restartCount.current;
    // An earlier answer made by a clock that was ahead: the server refuses a question answered after its sheet.
    if (exam.examType !== ExamType.PopQuiz) questions = clampAnswerTimes({ lastAnswerTime: lastAnswerTimeNum, questions }, lastAnswerTimeNum).questions;
    if (questionId !== undefined) {
      tappedSheet.current = { key: recoverKey, questions };
      tappedSinceOpen.current.add(questionId);
    }
    // Before any await: a backup read meanwhile must know which questions are newer than it.
    if (questionId !== undefined && currentTarget(true).isPartial) changedFor(recoverKey).set(questionId, lastAnswerTimeNum);
    const backup: StoredStudentAnswer = keepEarlierSheets(unsentBackup.current, {
      lastAnswerTime: lastAnswerTimeNum,
      // As the send raises it: the app flusher may send this backup instead.
      runningTime: validRunningTime(Math.max(runningTime, runningTimeRef.current || 0), questions),
      questions,
      // Device time of this write: the 30-day sweep compares it with the device clock.
      writtenAt: Date.now(),
      // Its attempt: a guest backup can then be delivered without a token (late-answers), a student's is dropped after a restart.
      studentExamSessionId: exam.studentExamSessionId,
      ...(isGuest
        ? {
          code: examCode,
          domain: guestAcademy?.domain ?? '',
          isLearningSpace: !!guestAcademy?.isLearningSpace
        }
        : {})
    });
    unsentBackup.current = backup;
    // A full storage: the answers matter more than their history.
    await withBackupKeyLock(recoverKey, async () => {
      if (!(await setDataStorage(recoverKey, JSON.stringify(backup))))
        await setDataStorage(recoverKey, JSON.stringify({ ...backup, earlier: undefined }));
    });

    if (restarts !== restartCount.current) return;
    questionId && handleUpdateSlider?.(questionId);

    // The stored backup was read while this one was being written: its answers were put into this sheet.
    const merged = unsentBackup.current !== backup && unsentBackup.current?.lastAnswerTime === lastAnswerTimeNum ? unsentBackup.current : undefined;
    callApiUpdateAnswers(merged?.questions ?? questions, lastAnswerTime, lastAnswerTimeNum, runningTime, skipAutoNext, undefined, questionId);
  };

  const handleUpdateAnswerRef = useRef(handleUpdateAnswer);
  handleUpdateAnswerRef.current = handleUpdateAnswer;

  const callApiUpdateAnswers = async (
    arrQuestionNew: Question[],
    lastAnswerTime: string,
    lastAnswerTimeNum: number,
    runningTime: number,
    skipAutoNext?: boolean,
    callback?: Function,
    questionId?: number,
    yieldToNewerAnswer = false
  ) => {
    if ((!examId && !callback) || !rollbackKey) return;
    const serverNow = getServerNow();
    // Decided now: by the time the send goes out the screen may show another exam, or none.
    const target = currentTarget(!callback);
    const { isPopQuiz } = target;
    const attempt = target.recoverKey ?? examCode;
    if (acceptedSheets.current.get(attempt)?.resetCount !== resetCount.current)
      acceptedSheets.current.set(attempt, { lastAnswerTime, runningTime, questions: questionListRef.current, resetCount: resetCount.current });
    // Started now (before any await) so a second quick tap sees the batch.
    const startsBatch = target.isPartial && !batchStart.current[rollbackKey];
    if (startsBatch) batchStart.current[rollbackKey] = { firstChangeAt: Date.now(), jitterMs: pickJitter() };
    const rollback: RollbackSheet | undefined = isPopQuiz ? { lastAnswerTime, runningTime, questions: questionList } : undefined;

    // The screen goes back to the in-memory sheet of its send: nothing is stored (a stored copy left by an older
    // version is only removed).
    // The student answered while this resend was reading the (now older) backup: their scheduled send carries the
    // newer content, so this one neither replaces it on screen nor cancels it.
    if (yieldToNewerAnswer && latestScheduledCall.current) {
      callback?.();
      return;
    }
    if (ltAnswerTime.current && (diffFromNow(lastAnswerTime, serverNow, ltAnswerTime.current) || 0) > 0)
      ltAnswerTime.current = lastAnswerTime;
    updateQuestionList?.(arrQuestionNew);
    if (tappedSheet.current?.questions === arrQuestionNew) tappedSheet.current = undefined;
    // A tap can come before the next render.
    if (updateQuestionList) questionListRef.current = arrQuestionNew;
    if (callback && target.recoverKey && !isPopQuiz) fullSendOwed.current.add(target.recoverKey);

    (!skipAutoNext && isAutoNextQuestion) && handleNextQuestion()

    // A restored backup (no questionId) is not a new answer: only the tapped question counts as answered now.
    const mappedQuestions = arrQuestionNew.map(i => toAnswer(i, lastAnswerTimeNum, i.id === questionId));

    // The server clock's running time, never a stored/inflated exam value. Raised to the durations' sum only because each
    // question counts at least 1 s: the server refuses durations above the running time (InvalidRunningTime).
    const sumQuestionDuration = mappedQuestions.reduce((acc, q) => acc + (q.duration || 0), 0);
    const finalRunningTime = Math.max(runningTime || 0, runningTimeRef.current || 0, sumQuestionDuration);
    runningTimeRef.current = finalRunningTime;
    // The server may hold this running time after the send, also when its answer is lost: the backup must not go below it.
    const unsent = unsentBackup.current;
    if (target.recoverKey && unsent?.lastAnswerTime === lastAnswerTimeNum && unsent.runningTime < finalRunningTime) {
      const key = target.recoverKey;
      unsentBackup.current = { ...unsent, runningTime: finalRunningTime };
      void withBackupKeyLock(key, async () => {
        const stored = parseBackup(await getDataStorage(key));
        if (stored?.lastAnswerTime === lastAnswerTimeNum) await setDataStorage(key, JSON.stringify({ ...stored, runningTime: finalRunningTime }));
      });
    }

    const body: StudentAnswerRequest = {
      lastAnswerTime: lastAnswerTimeNum,
      timezoneOffset: new Date().getTimezoneOffset(),
      runningTime: finalRunningTime,
      questions: mappedQuestions,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    };
    // This send carries every answer of the sheet: a waiting automatic resend is not needed any more.
    endAutoResend();
    const prevApiCall = apiTimeouts.current[rollbackKey];
    if (prevApiCall) {
      clearTimeout(apiTimeouts.current[rollbackKey]);
      delete apiTimeouts.current[rollbackKey];
      delete scheduledCalls.current[rollbackKey];
      // A callback send carries the whole sheet, so the burst the timer paced is over.
      if (callback) {
        delete batchStart.current[rollbackKey];
        latestScheduledCall.current = null;
      }
    }
    const call: ScheduledAnswerCall = { body, lastAnswerTime, callback, skipAutoNext, target, resetCount: resetCount.current, restartCount: restartCount.current, rollback };
    if (!!callback) {
      if (isCallingApi.current) {
        queueCall(call);
      } else {
        await updateAnswers(call);
      }
    } else {
      latestScheduledCall.current = call;
      scheduledCalls.current[rollbackKey] = call;
      const now = Date.now();
      let delay = POP_QUIZ_DEBOUNCE_MS;
      if (!isPopQuiz) {
        if (!batchStart.current[rollbackKey]) batchStart.current[rollbackKey] = { firstChangeAt: now, jitterMs: pickJitter() };
        const { firstChangeAt, jitterMs } = batchStart.current[rollbackKey];
        delay = Math.max(0, Math.min(nextSendAt(now, firstChangeAt, jitterMs) - now, ANSWER_IDLE_MS + ANSWER_JITTER_MS));
      }
      const timerKey = rollbackKey;
      apiTimeouts.current[timerKey] = setTimeout(
        () => {
          if (latestScheduledCall.current === call) latestScheduledCall.current = null;
          delete apiTimeouts.current[timerKey];
          delete scheduledCalls.current[timerKey];
          if (!isPopQuiz) delete batchStart.current[timerKey];
          if (isCallingApi.current) {
            queueCall(call);
          } else {
            updateAnswersRef.current(call);
          }
        },
        delay
      );
    }
  };

  /** Resolves once the question list holds the tap; undefined when the tap is refused. */
  const updateQuestionAnswer = ({ questionId, textualAnswers = [], answer, confidence }: ExamQuestion) => {
    if (!exam) return;
    const examStatus = exam.isLate ? exam.lateStatus : exam.status
    if (examStatus !== ExamStatus.InProgress) return;
    if (isAnswerLocked()) return;
    // Only for a tap that counts: recovery takes a later stamp for a newer answer.
    const { now, nowTime } = getAnswerStamp();

    const totalRunningTime = getRealRunningTime(exam, now);

    let shouldAutoNext = false;
    const listQuestionNews = _.cloneDeep(getLatestSheet());
    const arrQuestionNew = listQuestionNews.map((item: Question) => {
      if (item.id === questionId) {
        switch (item.questionAnswerType) {
          case QuestionAnswerType.SingleChoice:
          case QuestionAnswerType.MultipleCorrectAnswers:
            if (answer === undefined) break;
            item.selectedAnswers = item.selectedAnswers?.includes(answer)
              ? item.selectedAnswers.filter((i: number) => i != answer)
              : [answer];
            break;
          case QuestionAnswerType.MultipleChoice:
            if (answer === undefined) break;
            if (item.selectedAnswers?.includes(answer)) {
              item.selectedAnswers = item.selectedAnswers.filter((i: number) => i != answer);
            } else {
              const maxAllowed = (item.answerCount || 0) > 0 ? (item.answerCount || 0) - 1 : 0;
              if (maxAllowed > 0 && (item.selectedAnswers?.length ?? 0) >= maxAllowed) {
                item.selectedAnswers = [...(item.selectedAnswers ?? []).slice(1), answer];
              } else {
                item.selectedAnswers = [...(item.selectedAnswers ?? []), answer];
              }
            }
            break;
          default:
            item.textualAnswers = textualAnswers
            break;
        }

        if (confidence !== undefined) {
          item.confidence = confidence;
        }

        const isAnswered =
          (item.selectedAnswers && item.selectedAnswers.length > 0) ||
          hasAnyTextualAnswer(item.textualAnswers);
        const hasConfidence = item.confidence !== undefined && item.confidence !== null;
        shouldAutoNext = Boolean(isAnswered && hasConfidence && isAutoNextQuestion);

        // The screen may show an answer from before the saved one: the server refuses a newer answer with less time than it holds.
        const sent = getSentDuration(sentTimesKey(recoverKey ?? examCode, exam.studentExamSessionId), questionId, getServerNow());
        // The time up to that send is in its durations already.
        if (sent.duration > (item.duration || 0)) countTimeFrom(sent.runningTime);
        const diff = getDiffTime(now, totalRunningTime);
        item.duration = Math.max(1000, Math.max(item.duration || 0, sent.duration) + diff);
        item.answerTime =
          item.answerTime && item.answerTime > 0
            ? item.answerTime
            : nowTime;
      }
      return item;
    });

    try {
      const answeredQuestion = arrQuestionNew.find(q => q.id === questionId);
      track({
        action: ActivityAction.Answer,
        resourceType: ActivityResource.Exam,
        resourceId: String(exam?.id),
        triggeredAt: now,
        metaData: {
          examId: exam?.examId,
          examSession: exam?.id,
          status: exam?.isLate ? exam?.lateStatus : exam?.status,
          examCode: exam?.code || '',
          studentExamSessionId: String(exam?.studentExamSessionId || ''),
          questionId,
          selectedAnswers: answeredQuestion?.selectedAnswers,
          textualAnswers: answeredQuestion?.textualAnswers,
          answerTime: nowTime,
        }
      })

      return handleUpdateAnswer(arrQuestionNew, now, nowTime, totalRunningTime, questionId, !shouldAutoNext);
    } catch (error) {
      logError(error, {
        action: 'ANSWER_QUESTION',
        questionId,
        examId: String(exam?.id),
        examCode: exam?.code || '',
        status: exam?.isLate ? exam?.lateStatus : exam?.status,
        studentExamSessionId: String(exam?.studentExamSessionId || ''),
      })
      const mappedQuestionsCatch = arrQuestionNew.map((i) => {
        let duration = Math.max(0, Math.round(i.duration || 0));
        let answerTime = i.answerTime && i.answerTime > 0 ? i.answerTime : 0;
        if (answerTime > 0 && duration === 0) {
          duration = 1000;
        } else if (duration > 0 && answerTime === 0) {
          answerTime = nowTime;
        }
        return {
          questionId: i.id,
          selectedAnswers: i.selectedAnswers,
          textualAnswers: i.textualAnswers,
          duration,
          isStar: !!i.isStar,
        confidence: i.confidence,
        answerTime,
          unit: i.unit,
          isActivelyAnswered: i.id === questionId
        };
      });

      const sumDurationCatch = mappedQuestionsCatch.reduce((acc, q) => acc + (q.duration || 0), 0);

      const body: StudentAnswerRequest = {
        lastAnswerTime: nowTime,
        timezoneOffset: new Date().getTimezoneOffset(),
        runningTime: Math.max(totalRunningTime || 0, runningTimeRef.current || 0, sumDurationCatch),
        questions: mappedQuestionsCatch,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
      };
      trackError(error, {
        resourceType: ActivityResource.Question,
        resourceId: String(questionId),
        triggeredAt: now,
        metaData: {
          action: Object.keys(ActivityAction.Answer),
          examId: String(exam?.id),
          body,
          examCode: exam?.code || '',
          status: exam?.isLate ? exam?.lateStatus : exam?.status,
          studentExamSessionId: String(exam?.studentExamSessionId || ''),
          questionId,
          selectedAnswers: answer !== undefined ? [answer] : undefined,
          textualAnswers,
          answerTime: nowTime,
        }
      })
    }
  };

  /** Resolves once the question list holds the tap; undefined when the tap is refused. */
  const updateQuestionConfidence = (questionId: number, confidence?: ConfidenceLevel) => {
    if (!exam) return;
    const examStatus = exam.isLate ? exam.lateStatus : exam.status;
    if (examStatus !== ExamStatus.InProgress) return;
    if (isAnswerLocked()) return;
    const { now, nowTime } = getAnswerStamp();

    const totalRunningTime = getRealRunningTime(exam, now);

    let shouldAutoNext = false;

    const listQuestionNews = _.cloneDeep(getLatestSheet());
    const arrQuestionNew = listQuestionNews.map((item: Question) => {
      if (item.id === questionId) {
        item.confidence = confidence;

        const isAnswered =
          (item.selectedAnswers && item.selectedAnswers.length > 0) ||
          hasAnyTextualAnswer(item.textualAnswers);
        const hasConfidence = item.confidence !== undefined && item.confidence !== null;
        shouldAutoNext = Boolean(isAnswered && hasConfidence && isAutoNextQuestion);

        const diff = getDiffTime(now, totalRunningTime);
        item.duration = (item.duration || 0) + diff;
        if (item.duration > 0 && (!item.answerTime || item.answerTime <= 0)) {
          item.answerTime = nowTime;
        } else if ((!item.duration || item.duration <= 0) && item.answerTime && item.answerTime > 0) {
          item.duration = 1000;
        }
      }
      return item;
    });

    return handleUpdateAnswer(arrQuestionNew, now, nowTime, totalRunningTime, questionId, !shouldAutoNext);
  };

  const updateQuestionStar = (questionId: number, isStar: boolean) => {
    if (!exam) return;

    const examStatus = exam.isLate ? exam.lateStatus : exam.status
    if (examStatus !== ExamStatus.InProgress) return
    if (isAnswerLocked()) return
    const { now, nowTime } = getAnswerStamp();

    const totalRunningTime = getRealRunningTime(exam, now)

    const listQuestionNews = _.cloneDeep(getLatestSheet());
    const arrQuestionNew = listQuestionNews.map((item: Question) => {
      if (item.id === questionId) {
        item.isStar = isStar;
        const diff = getDiffTime(now, totalRunningTime);
        item.duration = (item.duration || 0) + diff;
        if (item.duration > 0 && (!item.answerTime || item.answerTime <= 0)) {
          item.answerTime = nowTime;
        } else if ((!item.duration || item.duration <= 0) && item.answerTime && item.answerTime > 0) {
          item.duration = 1000;
        }
      }
      return item;
    });

    try {
      track({
        action: ActivityAction.StarAnswer,
        resourceType: ActivityResource.Question,
        resourceId: String(questionId),
        triggeredAt: now,
        metaData: {
          examId: exam?.examId,
          examSession: exam?.id,
          examCode: exam?.code || '',
          status: exam?.isLate ? exam?.lateStatus : exam?.status,
          studentExamSessionId: String(exam.studentExamSessionId || ''),
          questionId,
          isStar,
          answerTime: nowTime,
        }
      })

      handleUpdateAnswer(arrQuestionNew, now, nowTime, totalRunningTime, questionId, true);
    } catch (error) {
      logError(error, {
        action: 'ANSWER_STAR_QUESTION',
        questionId,
        examId: String(exam?.id),
        status: exam?.isLate ? exam?.lateStatus : exam?.status,
        examCode: exam?.code || '',
        studentExamSessionId: String(exam?.studentExamSessionId || ''),
      })
      const body: StudentAnswerRequest = {
        lastAnswerTime: nowTime,
        runningTime: totalRunningTime,
        questions: arrQuestionNew.map((i) => {
          let duration = Math.max(0, Math.round(i.duration || 0));
          let answerTime = i.answerTime && i.answerTime > 0 ? i.answerTime : 0;
          if (answerTime > 0 && duration === 0) {
            duration = 1000;
          } else if (duration > 0 && answerTime === 0) {
            answerTime = nowTime;
          }
          return {
            questionId: i.id,
            selectedAnswers: i.selectedAnswers,
            duration,
            isStar: i.isStar,
            answerTime,
            textualAnswers: i.textualAnswers,
            unit: i.unit
          };
        })
      };
      trackError(error, {
        resourceType: ActivityResource.Question,
        resourceId: String(questionId),
        triggeredAt: now,
        metaData: {
          action: Object.keys(ActivityAction.StarAnswer),
          examId: exam?.examId,
          body,
          examSession: exam?.id,
          status: exam?.isLate ? exam?.lateStatus : exam?.status,
          examCode: exam?.code || '',
          studentExamSessionId: String(exam?.studentExamSessionId || ''),
          questionId,
          isStar,
          answerTime: nowTime,
        }
      })
    }
  };

  /**
   * Whether the server holds a sheet of this time, or a newer one. After a clock that was ahead is corrected, an earlier
   * sheet is not on it when the server's time is one this app sent itself. With no correction that sheet is just old
   * (the phone's storage was full when the newer ones were made).
   */
  const isOnServer = (sheetTime: number, serverTime: number, key?: string) => {
    if (serverTime <= sheetTime || !key) return serverTime >= sheetTime;
    const attempt = sentTimesKey(key, examRef.current?.studentExamSessionId);
    return !(correctedClocks.has(attempt) && serverTime <= (getSentTime(attempt) ?? 0));
  };

  /**
   * Moves another attempt's backup to a key of its own, where this attempt's answers can't overwrite it and its live
   * token is never used for it, then sends it through late-answers without waiting (the app flusher retries).
   */
  const setAsideOtherAttempt = async (key: string, raw: string, studentExamSessionId: number) => {
    const asideKey = `${key}~${studentExamSessionId}`;
    await setDataStorage(asideKey, raw);
    // Remove only what was really copied.
    if ((await getDataStorage(asideKey)) !== raw) return;
    if ((await getDataStorage(key)) === raw) await removeDataStorage(key);
    deliverGuestBackup(asideKey);
  };

  /**
   * A tap made before the stored backup was read at screen open: its sheet lacks the backup's answers and has already
   * replaced them in storage. Puts them into it; only the questions tapped since then keep the tap's value. The first
   * of those taps was counted from the server's running time: what the backup's other answers took is taken off it.
   * Returns the newest sheet: a tap made during the write adds to the merged one.
   */
  const mergeIntoNewestSheet = async (key: string, older: StoredStudentAnswer, newest: StoredStudentAnswer) => {
    const tapped = tappedSinceOpen.current;
    const olderById = new Map(older.questions.map(question => [question.id, question]));
    const [firstTapped] = Array.from(tapped);
    const countedTwice = newest.questions.reduce(
      (sum, question) => (tapped.has(question.id) ? sum : sum + Math.max(0, (olderById.get(question.id)?.duration ?? 0) - (question.duration ?? 0))),
      0
    );
    const questions = newest.questions.map(question => {
      const stored = olderById.get(question.id);
      if (!tapped.has(question.id)) return stored ?? question;
      const duration = (question.duration ?? 0) - (question.id === firstTapped ? countedTwice : 0);
      return { ...question, duration: Math.max(1000, stored?.duration ?? 0, duration) };
    });
    // The backup's clock may have been ahead of the tap's.
    const merged: StoredStudentAnswer = keepEarlierSheets(older, clampAnswerTimes({ ...newest, questions }, newest.lastAnswerTime));
    unsentBackup.current = merged;
    tappedSheet.current = { key, questions: merged.questions };
    await withBackupKeyLock(key, () => setDataStorage(key, JSON.stringify(merged)));
    return unsentBackup.current ?? merged;
  };

  const handleRecoverExamAnswer = async (
    recoverKey: string,
    callback?: Function,
    skipAutoNext = false,
    yieldToNewerAnswer = false
  ) => {
    const currentExam = examRef.current;
    if (!currentExam) return
    const restarts = restartCount.current;
    const isFirstRead = readBackupKey.current !== recoverKey;
    readBackupKey.current = recoverKey;
    let data: StoredStudentAnswer | null = null;
    let recoverJsonQuestions: string | null = null;
    try {
      recoverJsonQuestions = await getDataStorage(recoverKey);
      data = JSON.parse(recoverJsonQuestions || "");
    } catch (error) {
      // Nothing stored: a first tap may be writing its backup right now.
      if (recoverJsonQuestions) await removeDataStorage(recoverKey);
    }
    // A guest backup of another attempt (e.g. the teacher deleted one and its number was reused): not this one's answers.
    if (
      isGuest &&
      recoverJsonQuestions &&
      data?.studentExamSessionId &&
      currentExam.studentExamSessionId &&
      data.studentExamSessionId !== currentExam.studentExamSessionId
    ) {
      await setAsideOtherAttempt(recoverKey, recoverJsonQuestions, data.studentExamSessionId);
      callback?.();
      return;
    }
    if (restarts !== restartCount.current) return;
    // A student's backup of the attempt before a restart whose event was missed: dropped, like at a restart.
    if (
      !isGuest &&
      data?.studentExamSessionId &&
      currentExam.studentExamSessionId &&
      data.studentExamSessionId !== currentExam.studentExamSessionId
    ) {
      await withBackupKeyLock(recoverKey, async () => {
        if ((await getDataStorage(recoverKey)) === recoverJsonQuestions) await removeDataStorage(recoverKey);
      });
      callback?.();
      return;
    }
    const newest = unsentBackup.current;
    if (data && !data.rejected && !newest) unsentBackup.current = data;
    const currentLastAnswerTime = currentExam.lastAnswerTime
      ? moment.utc(currentExam.lastAnswerTime).valueOf()
      : 0;

    const examRunningTime = currentExam.runningTime || 0;

    if (
      !!data &&
      !data.rejected &&
      data.questions?.length &&
      data.lastAnswerTime &&
      !isOnServer(data.lastAnswerTime, currentLastAnswerTime, recoverKey)
    ) {
      if (isFirstRead && newest && tappedSinceOpen.current.size && newest.lastAnswerTime !== data.lastAnswerTime) {
        data = await mergeIntoNewestSheet(recoverKey, data, newest);
        if (restarts !== restartCount.current) return;
        yieldToNewerAnswer = false;
      }
      // The student tapped after this backup was written (a later stamp, even if that send is already out):
      // their answer carries the newer content, so the old backup is not sent over it.
      if (yieldToNewerAnswer && data.lastAnswerTime < lastStamp.current) {
        callback?.();
        return;
      }
      // The next tap is newer than this sheet, also when its clock was ahead (then everything unsent is lowered).
      if (currentExam.examType !== ExamType.PopQuiz) lastStamp.current = Math.max(lastStamp.current, data.lastAnswerTime);
      countTimeFrom(data.runningTime);
      const lastAnswerTime = moment(data.lastAnswerTime)
        .toDate()
        .toISOString();
      await callApiUpdateAnswers(
        data.questions,
        lastAnswerTime,
        data.lastAnswerTime,
        data.runningTime || 0,
        skipAutoNext,
        callback,
        undefined,
        yieldToNewerAnswer
      );
    } else {
      // The server already holds this content or newer: the backup is delivered (removed only if unchanged).
      if (data && !data.rejected && data.lastAnswerTime && isOnServer(data.lastAnswerTime, currentLastAnswerTime, recoverKey)) {
        await settleBackup(recoverKey, data.lastAnswerTime, 'delivered');
        if (unsentBackup.current?.lastAnswerTime === data.lastAnswerTime) unsentBackup.current = null;
      }
      callback?.();
    }
  };

  /** The attempt on screen was restarted: nothing of the old one that waits here may go into the new one. */
  const dropWaitingAnswers = () => {
    tappedSheet.current = undefined;
    tappedSinceOpen.current.clear();
    resetCount.current += 1;
    restartCount.current += 1;
    endAutoResend();
    unsentBackup.current = null;
    changedFor(recoverKey).clear();
    fullSendOwed.current.delete(recoverKey ?? examCode);
    refusedSheets.current.delete(recoverKey ?? examCode);
    acceptedSheets.current.delete(recoverKey ?? examCode);
    owedReloads.current.delete(recoverKey ?? examCode);
    quietRefusals.current.delete(recoverKey ?? examCode);
    forgetLateAnswers(recoverKey ?? examCode);
    if (handIn.current?.attempt === (recoverKey ?? examCode)) handIn.current = undefined;
    handedIn.current = undefined;
    forgetSentTimes(sentTimesKey(recoverKey ?? examCode, examRef.current?.studentExamSessionId));
    if (pendingApiCall.current?.target.recoverKey === recoverKey) pendingApiCall.current = null;
    if (!rollbackKey) return;
    clearTimeout(apiTimeouts.current[rollbackKey]);
    if (latestScheduledCall.current === scheduledCalls.current[rollbackKey]) latestScheduledCall.current = null;
    delete apiTimeouts.current[rollbackKey];
    delete scheduledCalls.current[rollbackKey];
    delete batchStart.current[rollbackKey];
  };

  // Before the recovery below. A restart whose event was missed shows as another attempt under the same key (a guest's key
  // is its attempt's own).
  const attemptId = exam?.studentExamSessionId;
  useEffect(() => {
    if (!recoverKey || !attemptId || isGuest || exam?.examType === ExamType.PopQuiz) return;
    const previous = attemptIds.current.get(recoverKey);
    attemptIds.current.set(recoverKey, attemptId);
    if (previous && previous !== attemptId) dropWaitingAnswers();
  }, [recoverKey, attemptId]);

  /** Discards this attempt's backups on purpose: only for a restart, whose old answers must never be replayed. */
  const handleClearStorage = async () => {
    dropWaitingAnswers();
    recoverKey && await withBackupKeyLock(recoverKey, () => removeDataStorage(recoverKey));
    rollbackKey && await removeDataStorage(rollbackKey);
  };

  const recoverAnswers = async () => {
    setRecoveredExamCode(undefined);
    if (!recoverKey) {
      setRecoveredExamCode(recoverKey);
      return;
    }
    try {
      // The recover backup itself goes only after a confirmed save (updateAnswers / settleBackup).
      await handleRecoverExamAnswer(recoverKey, () => {
        rollbackKey && removeDataStorage(rollbackKey)
      }, true, true)
    } catch (e: any) {
      console.log({ error: e.message });
    }
    setRecoveredExamCode(recoverKey);
  }
  // The network and app listeners live across renders: they must not roll back to the sheet of an old render.
  const recoverAnswersRef = useRef(recoverAnswers);
  recoverAnswersRef.current = recoverAnswers;

  useEffect(() => {
    if (!recoverKey || !examId) return;
    // Time-up / end: the last backup was just re-sent (if newer than the server's); it is removed only when that
    // send was confirmed, otherwise it stays for the app flusher (late-answers for a guest).
    const endExam = async () => {
      if (isEnding) {
        handleExamEnded?.();
      }
    };
    // The send below takes them.
    if (isEnding) cancelWaitingSend();

    // Before the end, a tap made while the backup is read is newer. A pop quiz sends full sheets only: as before.
    handleRecoverExamAnswer(recoverKey, endExam, false, !isEnding && examRef.current?.examType !== ExamType.PopQuiz);
  }, [recoverKey, examId, isEnding, handleExamEnded]);

  useEffect(() => {
    !isProgressing && recoverAnswers()
  }, [recoverKey, isProgressing])

  useEffect(() => {
    const unsubscribe = isProgressing ? NetInfo.addEventListener(createReconnectDetector(() => sendWaitingAnswersIn(reconnectDelay()))) : undefined;
    return () => {
      unsubscribe?.();
      cancelWaitingSend();
    };
  }, [isProgressing, recoverKey]);

  // A 423 (paused) leaves the backup waiting: resend it when the teacher resumes.
  // Same edge as the web exam screen (touchstudyfe TouchStudy.Student useExamSolving): change both together.
  // A late attempt's own pause, not the live part's status read at load (that one never changes for it)
  const isPaused = isAttemptPaused(exam);
  const wasPausedRef = useRef(isPaused);
  useEffect(() => {
    const resumed = wasPausedRef.current && !isPaused;
    wasPausedRef.current = isPaused;
    if (isPaused) cancelWaitingSend();
    // No error toast; skipAutoNext keeps the student's question; a newer answer tapped meanwhile goes with it.
    if (!resumed || !isProgressing || isEnding || !recoverKey) return;
    if ((getExamEnd(exam) ?? Infinity) - getServerNow() < RESUME_AT_ONCE_MS) sendWaitingAnswers();
    else sendWaitingAnswersIn(reconnectDelay());
    // Deliberately only on the paused edge: a render must not trigger a send on its own.
  }, [isPaused]);

  // Leaving the screen: the changed sets stay for a send still queued (the screen flushes the waiting ones first); a
  // restart clears its attempt's set (handleClearStorage).
  const handleResetExamSolving = useCallback(() => {
    // A send in flight still settles the backup (and may need it to retry): it clears it itself.
    if (!isCallingApi.current) unsentBackup.current = null;
    // The old sheet is gone, or another exam opens.
    isRejoining.current = false;
    owedReloads.current.clear();
    // Finish still runs: its end shows this, wherever the student is by then.
    const quiet = handIn.current && quietRefusals.current.get(handIn.current.attempt);
    if (quiet?.refused.some(sheet => isRefusedShown(getLatestSheet(), sheet))) handIn.current!.refusal ??= quiet;
    quietRefusals.current.clear();
    tappedSheet.current = undefined;
    tappedSinceOpen.current.clear();
    resetCount.current += 1;
    endAutoResend();
    readBackupKey.current = undefined;
    lastStamp.current = 0;
    Object.values(apiTimeouts.current).forEach((timeout: any) => clearTimeout(timeout));
    apiTimeouts.current = {};
    scheduledCalls.current = {};
    batchStart.current = {};
    ltAnswerTime.current = undefined;
    runningTimeRef.current = undefined;
    lastRealTotalRef.current = undefined;
    totalAnsweredTimeRef.current = undefined;
    setRecoveredExamCode(undefined);
  }, []);

  // The changed set and the full-send latch are per attempt (recoverKey): nothing of them to reset here.
  useEffect(() => {
    ltAnswerTime.current = undefined
    batchStart.current = {}
    lastStamp.current = 0
    runningTimeRef.current = undefined
    lastRealTotalRef.current = undefined
    totalAnsweredTimeRef.current = undefined
  }, [exam?.id])

  const sendPendingAnswers = async () => {
    /** Whether the queue went idle within the bound. */
    const waitIdle = async () => {
      const startTime = Date.now();
      while ((isCallingApi.current || pendingApiCall.current) && Date.now() - startTime < FLUSH_BOUND_MS) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return !isCallingApi.current && !pendingApiCall.current;
    };
    const calls = Object.keys(apiTimeouts.current).map(key => {
      clearTimeout(apiTimeouts.current[key]);
      delete apiTimeouts.current[key];
      const call = scheduledCalls.current[key];
      delete scheduledCalls.current[key];
      return call;
    }).filter(Boolean);
    if (calls.length) {
      batchStart.current = {};
      latestScheduledCall.current = null;
    }
    for (const call of calls) {
      if (isCallingApi.current && !pendingApiCall.current) {
        queueCall(call);
      } else {
        if (isCallingApi.current && !(await waitIdle())) {
          // Still busy after the bound: never two sends at once. The queue keeps the newer call (the next send is full of the changed set anyway).
          const queued = pendingApiCall.current;
          if (!queued || call.lastAnswerTime > queued.lastAnswerTime) queueCall(call);
          continue;
        }
        await updateAnswersRef.current(call);
      }
    }
    await waitIdle();
  };

  /** Sends every paced send now, also one of an exam the screen no longer shows, then waits (bounded) for them. */
  const flushPendingAnswers = useCallback(async () => {
    await within(sendPendingAnswers(), FLUSH_BOUND_MS);
  }, []);

  // Leaving the app may end it (the OS can kill a background app): send the waiting answers now. Back in it, send what
  // failed meanwhile: the network may have returned with no NetInfo change.
  useEffect(() => {
    if (!isProgressing) return;
    const sub = AppState.addEventListener('change', next => {
      if (next === 'background' || next === 'inactive') {
        const isWaiting = waitingSendTimer.current !== undefined;
        cancelWaitingSend();
        if (isWaiting) sendWaitingAnswers();
        else flushPendingAnswers();
      }
      if (next === 'active' && unsentBackup.current && examRef.current?.examType !== ExamType.PopQuiz) sendWaitingAnswers();
    });
    return () => sub.remove();
  }, [isProgressing, flushPendingAnswers]);

  /** The answers still waiting to be saved: in the backup, or (a full storage) only here. */
  const getWaitingAnswers = async () => {
    const savedAt = examRef.current?.lastAnswerTime ? moment.utc(examRef.current.lastAnswerTime).valueOf() : 0;
    const isWaiting = (sheet: StoredStudentAnswer | null) =>
      !!sheet && !sheet.rejected && !!sheet.questions?.length && sheet.lastAnswerTime > savedAt;
    const stored = recoverKey ? (parseBackup(await getDataStorage(recoverKey)) as StoredStudentAnswer | null) : null;
    const unsent = unsentBackup.current;
    const isUnwritten = isWaiting(unsent) && unsent!.lastAnswerTime > settledTime.current && unsent!.lastAnswerTime !== stored?.lastAnswerTime;
    return { hasWaiting: isUnwritten || isWaiting(stored), unwritten: isUnwritten ? unsent : null };
  };

  /**
   * Before a manual finish: sends what is scheduled, then re-sends the backup if the server is behind it (e.g. answers
   * made offline). Bounded (popQuizWaitMs: the whole wait); offline the backup simply stays for the app flusher.
   * Resolves true when no answer is left waiting (saved, or refused for good). Never throws.
   */
  const flushAllAnswers = async (popQuizWaitMs?: number): Promise<boolean> => {
    const sendAll = async () => {
      await flushPendingAnswers();
      if (!recoverKey) return;
      // Newer than any backup left under the key: sent instead of that one.
      const unwritten = popQuizWaitMs ? (await getWaitingAnswers()).unwritten : null;
      const resend = new Promise<void>(resolve => {
        (unwritten
          ? callApiUpdateAnswers(unwritten.questions, new Date(unwritten.lastAnswerTime).toISOString(), unwritten.lastAnswerTime, unwritten.runningTime || 0, true, resolve)
          : handleRecoverExamAnswer(recoverKey, resolve, true)
        ).catch(() => resolve());
      });
      await within(resend, popQuizWaitMs ?? FINISH_FLUSH_TIMEOUT_MS);
    };
    isFinishing.current = true;
    const attempt = recoverKey ?? examCode;
    if (handIn.current?.attempt !== attempt) handIn.current = { attempt, person: getPerson(!!guestSession) };
    handedIn.current = undefined;
    try {
      await (popQuizWaitMs ? within(sendAll(), popQuizWaitMs) : sendAll());
    } catch {
      // The backup stays.
    } finally {
      isFinishing.current = false;
      // A Finish that hangs must not hide it.
      const current = handIn.current;
      setTimeout(() => showHeldRefusal(current), HAND_IN_REFUSAL_WAIT_MS);
    }
    return !(await getWaitingAnswers()).hasWaiting;
  };

  /**
   * True while an answer of this screen is not yet confirmed by the server: being sent, queued, waiting out the
   * debounce, or an unsent backup newer than what the server holds (serverLastAnswerTime).
   */
  const hasPendingAnswers = (serverLastAnswerTime?: string) => {
    if (isCallingApi.current || pendingApiCall.current || latestScheduledCall.current) return true;
    const unsent = unsentBackup.current?.lastAnswerTime;
    if (!unsent) return false;
    const serverTime = serverLastAnswerTime ? moment.utc(serverLastAnswerTime).valueOf() : 0;
    return !isOnServer(unsent, serverTime, recoverKeyRef.current);
  };

  return {
    flushAllAnswers,
    settleQuietRefusal,
    showFinishRefusal: (isExamOver: boolean) => {
      showFinishRefusal(isExamOver);
      tellLateAnswers();
    },
    hasPendingAnswers,
    recoverExamCode,
    recoverKey,
    updateQuestionAnswer,
    updateQuestionStar,
    updateQuestionConfidence,
    handleClearStorage,
    handleRecoverExamAnswer,
    handleResetExamSolving,
    flushPendingAnswers,
    setScreenLeft,
    setRejoining,
    isRejoining: getRejoining,
    isScreenLeft,
    serverTimeLock
  };
};

export default useExamSolving;
