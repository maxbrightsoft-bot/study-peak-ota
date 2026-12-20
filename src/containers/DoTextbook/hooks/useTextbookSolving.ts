import NetInfo from '@react-native-community/netinfo';
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { PreparedQuestionResponse, SimplePreparedTextbookResponse, StoredStudentTextbookAnswer, StudentTextbookAnswerRequest, TextbookQuestion } from "../config/types";
import { answerQuestionTextbook } from "../apiClients";
import _ from "lodash";
import { useTranslation } from "react-i18next";
import useAuthStore from "@/store/useAuthStore";
import useAppStore from "@/store/useAppStore";
import moment from "moment";
import { answerRefusedMessage, diffFromNow, getErrorMessage, toast, toISOString, hasAnyTextualAnswer } from "@/utils/helpers";
import { DATE_TIME_MIN_VALUE } from "@/utils/constants";
import { ActivityAction, ActivityResource, AppScreen, QuestionAnswerType, ConfidenceLevel, ExamStatus } from "@/utils/enums";
import { getDataStorage, removeDataStorage, setDataStorage } from "@/utils/storage";
import useServerTime from '@/hooks/useServerTime';
import { logError } from '@/utils/helpers/crashlyticsLogger';
import { useActivityTracking } from '@/hooks/useActivityTracking';
import { deliverTextbookBackup, settleTextbookBackup, triggerOfflineSync } from '@/services/offlineSync';
import { autoResendDelay, isPermanentRefusal, isSelectionDropped, reconnectDelay } from '@/utils/helpers/answerSendPolicy';
import { createReconnectDetector } from '@/utils/helpers/reconnectDetector';
import { addActiveQuestion, classifyAnswerOutcome, dropDeliveredActiveQuestions, getHttpStatus, isExamPausedOutcome, markBackupKeyActive, settleBackup, waitForBackupFlight, withBackupKeyLock } from '@/utils/helpers/answerBackup';
import { getExamEndTime, keepEarlierSheets } from '@/utils/helpers/answerBackupHistory';

const DATE_TIME_FORMAT = "YYYY-MM-DDTHH:mm:ss.SSSZ"
const rollBackQuestionList = "trb";
const recoverQuestionList = "trc";

interface ScheduledTextbookAnswerCall {
  body: StudentTextbookAnswerRequest;
  callback?: Function;
  skipAutoNext?: boolean;
  /** The sender of the textbook it was made in: another one may be open by the time it goes out. */
  send: (body: StudentTextbookAnswerRequest, callback?: Function, skipAutoNext?: boolean) => Promise<void>;
}

/** A mock Finish, and a resend, wait at most this long for answer requests; past it the server judges any late answer. */
const ANSWER_FLUSH_MAX_MS = 5000;

interface Props {
  startTime?: moment.Moment
  textbook?: SimplePreparedTextbookResponse;
  textbookId: number;
  updateTextbook: React.Dispatch<React.SetStateAction<SimplePreparedTextbookResponse | undefined>>
  questionList?: PreparedQuestionResponse[];
  updateQuestionList?: (questions: PreparedQuestionResponse[]) => void;
  handleUpdateSlider?: (questionId: number) => void;
  handleNextQuestion: (isError?: boolean) => void;
  totalLocalPausedMs?: number;
  isMockTimeOut?: boolean
  isPaused?: boolean
  /** Loads the textbook and its questions again from the server (it refused a sheet, or dropped a choice). False when that failed. */
  reloadQuestions?: () => Promise<boolean | void>
}
const useTextbookSolving = (props: Props) => {
  const {
    startTime,
    textbook,
    textbookId,
    updateTextbook,
    questionList = [],
    updateQuestionList,
    handleUpdateSlider,
    handleNextQuestion,
    totalLocalPausedMs = 0,
    isMockTimeOut,
    isPaused,
    reloadQuestions
  } = props;
  const user = useAuthStore(state => state.user)
  const selectedAcademy = useAuthStore(state => state.selectedAcademy)
  const academyId = selectedAcademy?.id
  const academyDomain: string | undefined = user?.academyDomain;
  const userId: number | undefined = user?.id;
  const { t } = useTranslation();
  const isAutoNextQuestion = useAppStore(state => state.isAutoNextQuestion);
  const { getServerNow, synced, syncAttempted, syncing, retryNow } = useServerTime();
  const { track, trackError } = useActivityTracking({ screen: AppScreen.DoTextbook })

  const getServerTimeFormatted = useCallback(() => {
    const serverNow = getServerNow();
    const time = moment(serverNow).format(DATE_TIME_FORMAT);
    const now = toISOString(time);
    const nowTime = moment(now).utc().valueOf();
    return { time, now, nowTime };
  }, [getServerNow]);


  const apiTimeouts = useRef<any>({});

  const ltAnswerTime = useRef<string | undefined>(undefined);
  const totalAnsweredTimeRef = useRef<number | undefined>(undefined);
  const pausedMsConsumedRef = useRef<number>(0);
  const isCallingApi = useRef<boolean>(false);
  const pendingApiCall = useRef<ScheduledTextbookAnswerCall | null>(null);
  // Resolved once no answer request is in flight or queued (a mock Finish waits for them).
  const idleWaiters = useRef<(() => void)[]>([]);
  const pendingActiveQuestionIds = useRef<Set<number>>(new Set());
  // Mock textbook: the newest unsent backup with its history (storage is async: reading it back could miss a tap).
  const unsentBackup = useRef<StoredStudentTextbookAnswer | null>(null);
  // Set while the sheet is reloaded from the server after a refusal: taps are ignored until it is back, or the textbook is left.
  const reloadRun = useRef<object | undefined>(undefined);
  // The student hands in: no reload of a screen that closes.
  const isFinishing = useRef<boolean>(false);
  /** Sends the waiting backup; only while the textbook is open (after that the app flusher does). */
  const sendWaitingRef = useRef<(() => Promise<void>) | undefined>(undefined);
  /** A send that failed for now goes out again by itself, a few times: nothing else may send it before the time is up. */
  const autoResend = useRef<{ attempt: number; timer?: ReturnType<typeof setTimeout> }>({ attempt: 0 });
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

  const studentTextbookId = textbook?.studentTextbookId;

  const recoverKey = useMemo(() => {
    if (!userId || !textbookId || !studentTextbookId) return undefined;
    const scope = academyId ? `${academyId}` : 'local';
    return `${recoverQuestionList}.${scope}.${textbookId}.${studentTextbookId}.${userId}`;
  }, [academyId, textbookId, userId, studentTextbookId]);

  const recoverKeyRef = useRef(recoverKey);
  recoverKeyRef.current = recoverKey;

  const rollbackKey = useMemo(() => {
    if (!userId || !textbookId || !studentTextbookId) return undefined;
    const scope = academyId ? `${academyId}` : 'local';
    return `${rollBackQuestionList}.${scope}.${textbookId}.${studentTextbookId}.${userId}`;
  }, [academyId, textbookId, userId, studentTextbookId]);

  const getDiffTime = (now: string, nowTime: number) => {
    if (!textbook) return 0;

    let lastAnswerTime = textbook.isMock
      ? (ltAnswerTime.current || (textbook.lastAnswerTime === DATE_TIME_MIN_VALUE
        ? textbook.startTime
        : textbook.lastAnswerTime))
      : ltAnswerTime.current && moment(ltAnswerTime.current).isAfter(startTime)
        ? ltAnswerTime.current
        : startTime;
    let diff = 0

    const totalRunningTime = +diffFromNow(textbook?.startTime || "", nowTime, now)
    if (!textbook?.isMock) {
      diff = +diffFromNow(moment(lastAnswerTime).format(DATE_TIME_FORMAT), nowTime, now)
      if (totalLocalPausedMs > 0) {
        const pausedSinceLastDiff = totalLocalPausedMs - pausedMsConsumedRef.current;
        if (pausedSinceLastDiff > 0) {
          diff -= pausedSinceLastDiff;
          pausedMsConsumedRef.current = totalLocalPausedMs;
        }
      }
    } else {
      diff = totalRunningTime - (totalAnsweredTimeRef.current ?? textbook.totalAnswerTime) - textbook.totalPausedTime;
    }
    diff = Math.max(0, diff)
    ltAnswerTime.current = now;
    if (!totalAnsweredTimeRef.current) totalAnsweredTimeRef.current = textbook.totalAnswerTime
    totalAnsweredTimeRef.current += diff

    return diff;
  };

  /** Before the first server time sync the device clock may be wrong: the tap is refused, the lock banner shows and a sync starts now. */
  const isAnswerLocked = () => {
    // A refused sheet is being replaced by the server's: a tap now would be built on the stale list.
    if (reloadRun.current) return true;
    if (synced) return false;
    setLockTapped(true);
    retryNow().catch(() => undefined);
    return true;
  };

  const processNextPendingCall = () => {
    const pending = pendingApiCall.current;
    if (pending) {
      pendingApiCall.current = null;
      pending.send(pending.body, pending.callback, pending.skipAutoNext);
    }
  };

  const updateAnswers = async (
    body: StudentTextbookAnswerRequest,
    callback?: Function,
    skipAutoNext?: boolean
  ) => {
    isCallingApi.current = true;
    let resData: any = null;
    let error: any = null;
    let canResend = false;
    /** Left, or another textbook is open: this response must not change its sheet. */
    const isOpen = () => recoverKey === recoverKeyRef.current;
    try {
      const axiosRes = await answerQuestionTextbook(textbookId, body);
      resData = axiosRes.data;
      const responseData = resData?.data;
      if (resData && resData.status === 1 && responseData && isOpen()) {
        if (!totalAnsweredTimeRef.current || (responseData.totalAnswerTime && responseData.totalAnswerTime > totalAnsweredTimeRef.current))
          totalAnsweredTimeRef.current = responseData.totalAnswerTime;
        updateTextbook?.((prev: any) => ({
          ...prev,
          rowVersion: responseData?.rowVersion,
          questions: responseData.questions,
          lastAnswerTime: responseData.lastAnswerTime,
          totalPausedTime: responseData.totalPausedTime,
          ...(textbook?.isMock && { totalAnswerTime: responseData.totalAnswerTime })
        }));
      }
    } catch (err: any) {
      error = err;
    } finally {
      // The cleanup may throw (storage, reload): the queue and its waiters are released in any case.
      try {
      const outcome = error ? classifyAnswerOutcome(undefined, error) : classifyAnswerOutcome(resData ? { data: resData } : undefined);
      // After a temporary error (423 paused, 5xx) a mock textbook keeps the tapped answer on the sheet, so the next
      // tap's sheet still holds it.
      const keepsAnswer = !!textbook?.isMock && outcome !== 'rejected';
      // A request that hung is like a lost network: the answer stays on the screen and in the backup. The server may have
      // saved it; it takes the same sheet again.
      const isNetworkError = !!error && (error.code === "ERR_NETWORK" || error.code === "ECONNABORTED" || error.message === "Network Error");
      if (
        (error && !isNetworkError) ||
        (resData && resData?.status === 0)
      ) {
        const rollBackQuestions = keepsAnswer || !isOpen() ? null : await getRollBackQuestionList();
        if (rollBackQuestions) {
          updateQuestionList?.(rollBackQuestions.questions);
          const rollBackLastAnswerTime = rollBackQuestions.lastAnswerTime;
          const isValid = moment(rollBackLastAnswerTime).isValid();

          if (ltAnswerTime.current && isValid && moment(rollBackLastAnswerTime).isAfter(startTime) && moment(rollBackLastAnswerTime).isAfter(ltAnswerTime.current))
            ltAnswerTime.current = rollBackLastAnswerTime;
        }
        if (!keepsAnswer && !skipAutoNext && isAutoNextQuestion) {
          handleNextQuestion(true);
        }

        const errorMessage = resData?.message || error?.response?.data?.title || error?.response?.data?.message;
        if (errorMessage && typeof errorMessage === "string" && !callback) {
          toast.error(answerRefusedMessage(t, errorMessage));
        } else if (!callback) {
          toast.error(getErrorMessage(t, error));
        }
      }
      if (outcome === 'delivered' || outcome === 'rejected') autoResend.current.attempt = 0;
      // Not after a pause (the resume sends), nor for an answer taken off the screen.
      else canResend = (isNetworkError || !!textbook?.isMock) && !isPermanentRefusal(getHttpStatus(error)) && !isExamPausedOutcome(resData ? { data: resData } : undefined, error);
      // The backup goes only after the server confirmed this same content (a newer tap is kept) or refused it for good;
      // anything temporary keeps it for the offline sync.
      let hasInTimeSheet = false;
      if (recoverKey) {
        const unsent = unsentBackup.current;
        const earlier = unsent?.lastAnswerTime === body.lastAnswerTime ? unsent.earlier : undefined;
        hasInTimeSheet = await settleTextbookBackup(recoverKey, body.lastAnswerTime, outcome, getExamEndTime(error), earlier);
        if (!hasInTimeSheet && (outcome === 'delivered' || outcome === 'rejected') && unsentBackup.current?.lastAnswerTime === body.lastAnswerTime)
          unsentBackup.current = null;
        // A late tap refused the whole sheet: the answers made before the end are sent instead.
        if (hasInTimeSheet) await deliverTextbookBackup(recoverKey);
        // A newer backup written meanwhile must not keep the ids this send delivered (taps since the send began stay).
        if (outcome === 'delivered' && !hasInTimeSheet)
          await dropDeliveredActiveQuestions(
            recoverKey,
            body.lastAnswerTime,
            body.questions.filter(q => q.isActivelyAnswered).map(q => q.questionId),
            [...pendingActiveQuestionIds.current]
          );
      }
      await removeDataStorage(`${rollbackKey}`);
      // Refused for good (e.g. AnswerTimeIsInvalid), every textbook: the sheet and the timing refs are stale. Start
      // again from the server's sheet; the refused sheet (and anything built on it) is not sent again.
      if (outcome === 'rejected' && !hasInTimeSheet) {
        // Left meanwhile: the answers that wait now are another textbook's.
        const isStillOpen = isOpen();
        const run = {};
        if (isStillOpen) {
          reloadRun.current = run;
          handleResetTextbookSolving();
        }
        try {
          recoverKey && await removeDataStorage(recoverKey);
          if (isStillOpen) await reloadQuestions?.();
        } catch (reloadError) {
          logError(reloadError, { action: 'RELOAD_TEXTBOOK_AFTER_REFUSAL', textbookId: String(textbookId) });
        } finally {
          if (reloadRun.current === run) reloadRun.current = undefined;
        }
      }
      // The teacher deleted an option the student chose: the answer was saved without it, so the sheet is loaded again. The
      // server skips a question with no time or duration: that one was not dropped. A newer tap waiting asks again itself.
      const hasNewerTap = !!pendingApiCall.current || !!tappedSheet.current || Object.keys(apiTimeouts.current).length > 0;
      const saved = outcome === 'delivered' ? (resData?.data?.questions as { questionId: number; selectedAnswers?: number[] }[] | undefined) : undefined;
      if (
        !hasNewerTap && !isFinishing.current && isOpen() &&
        isSelectionDropped(body.questions.filter(q => q.answerTime && q.duration), saved?.map(q => ({ questionId: q.questionId, answers: q.selectedAnswers?.map(String) })))
      ) {
        const run = {};
        reloadRun.current = run;
        try {
          if ((await reloadQuestions?.()) !== false) toast.info(t("exam_questions_updated"));
        } finally {
          if (reloadRun.current === run) reloadRun.current = undefined;
        }
      }
      callback?.();
      } finally {
        isCallingApi.current = false;
        processNextPendingCall();
        if (!isCallingApi.current) idleWaiters.current.splice(0).forEach(resolve => resolve());
        if (canResend && isOpen()) resendLater();
      }
    }
  };

  const resendLater = () => {
    const isNewerComing = isCallingApi.current || !!tappedSheet.current || Object.keys(apiTimeouts.current).length > 0;
    const delay = autoResendDelay(autoResend.current.attempt, false, false);
    if (isNewerComing || isFinishing.current || !sendWaitingRef.current || delay === undefined) return;
    autoResend.current.attempt += 1;
    clearTimeout(autoResend.current.timer);
    autoResend.current.timer = setTimeout(() => sendWaitingRef.current?.(), delay);
  };

  /** Resolves when the work ends, or after ANSWER_FLUSH_MAX_MS. */
  const withinFlushBound = (work: Promise<void>) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      work,
      new Promise<void>(resolve => (timer = setTimeout(resolve, ANSWER_FLUSH_MAX_MS)))
    ]).finally(() => clearTimeout(timer));
  };

  /** Resolves once no answer request is in flight or queued, or after ANSWER_FLUSH_MAX_MS at the latest. */
  const waitForAnswerRequests = () => {
    if (!isCallingApi.current && !pendingApiCall.current) return Promise.resolve();
    return withinFlushBound(new Promise<void>(resolve => idleWaiters.current.push(resolve)));
  };

  const questionListRef = useRef(questionList);
  questionListRef.current = questionList;
  /** The sheet of the latest tap while its backup is written: not on the screen yet, and the next tap adds to it. */
  const tappedSheet = useRef<{ key?: string; questions: PreparedQuestionResponse[] } | undefined>(undefined);

  const handleUpdateAnswer = async (
    questions: PreparedQuestionResponse[],
    lastAnswerTime: string,
    lastAnswerTimeNum: number,
    questionId?: number,
    skipAutoNext?: boolean
  ) => {
    if (!textbook || !recoverKey) return;
    if (questionId !== undefined) {
      tappedSheet.current = { key: recoverKey, questions };
      clearTimeout(autoResend.current.timer);
      autoResend.current.attempt = 0;
    }
    if (textbook.isMock) {
      // Keeps what the unsent taps changed, so one tap after the end can't take the in-time answers with it.
      // writtenAt: device time of this write, which the 30-day sweep ages by.
      const backup = keepEarlierSheets(unsentBackup.current, { lastAnswerTime: lastAnswerTimeNum, questions, writtenAt: Date.now() });
      unsentBackup.current = backup;
      // A full storage: the answers matter more than their history.
      await withBackupKeyLock(recoverKey, async () => {
        if (!(await setDataStorage(recoverKey, JSON.stringify(backup))))
          await setDataStorage(recoverKey, JSON.stringify({ ...backup, earlier: undefined }));
      });
    } else {
      // The questions the student answered themselves stay in the unsent backup, so a later send (screen reopen or
      // offline sync) still counts their study time. Only an UNSENT backup is unioned: a sent one is gone or cleaned.
      // The read-union-write runs under the backup's key lock, so a drop of delivered ids cannot interleave.
      await withBackupKeyLock(recoverKey, async () => {
        let previousActiveIds: number[] | undefined;
        try {
          previousActiveIds = (JSON.parse((await getDataStorage(recoverKey)) || "null") as StoredStudentTextbookAnswer | null)?.activeQuestionIds;
        } catch {
          previousActiveIds = undefined;
        }
        await setDataStorage(
          recoverKey,
          JSON.stringify({
            lastAnswerTime: lastAnswerTimeNum,
            questions,
            activeQuestionIds: addActiveQuestion(previousActiveIds, questionId)
          })
        );
      });
    }

    questionId && handleUpdateSlider?.(questionId);

    await callApiUpdateAnswers(questions, lastAnswerTime, lastAnswerTimeNum, skipAutoNext, undefined, questionId);
    if (tappedSheet.current?.questions === questions) tappedSheet.current = undefined;
  };

  const callApiUpdateAnswers = async (
    arrQuestionNew: PreparedQuestionResponse[],
    lastAnswerTime: string,
    lastAnswerTimeNum: number,
    skipAutoNext?: boolean,
    callback?: Function,
    questionId?: number,
    restoredActiveIds?: number[]
  ) => {
    if ((!textbookId && !callback) || !rollbackKey) return;

    await setDataStorage(
      rollbackKey,
      JSON.stringify({
        lastAnswerTime: lastAnswerTime,
        questions: questionList
      })
    );
    updateQuestionList?.(arrQuestionNew);
    // A tap can come before the next render.
    if (updateQuestionList) questionListRef.current = arrQuestionNew;

    (!skipAutoNext && isAutoNextQuestion) && handleNextQuestion()

    if (questionId !== undefined) {
      pendingActiveQuestionIds.current.add(questionId);
    }
    const currentActiveIds = new Set(pendingActiveQuestionIds.current);

    const body: StudentTextbookAnswerRequest = {
      lastAnswerTime: lastAnswerTimeNum,
      timezoneOffset: new Date().getTimezoneOffset(),
      questions: arrQuestionNew.map((i) => ({
        questionId: i.id,
        selectedAnswers: i.selectedAnswers,
        textualAnswers: i.textualAnswers,
        duration: i.duration,
        isStar: !!i.isStar,
        confidence: i.confidence,
        answerTime: i.answerTime,
        unit: i.unit,
        // A restored backup marks only the questions the student answered themselves before it was saved.
        isActivelyAnswered: questionId === undefined ? restoredActiveIds?.includes(i.id) ?? false : currentActiveIds.has(i.id)
      })),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    };
    const prevApiCall = apiTimeouts.current[rollbackKey];
    if (prevApiCall) {
      clearTimeout(apiTimeouts.current[rollbackKey]);
      delete apiTimeouts.current[rollbackKey];
    }
    if (!!callback) {
      pendingActiveQuestionIds.current.clear();
      if (isCallingApi.current) {
        pendingApiCall.current = { body, callback, skipAutoNext, send: updateAnswers };
      } else {
        await updateAnswers(body, callback, skipAutoNext);
      }
    } else {
      apiTimeouts.current[rollbackKey] = setTimeout(
        () => {
          delete apiTimeouts.current[rollbackKey];
          pendingActiveQuestionIds.current.clear();
          if (isCallingApi.current) {
            pendingApiCall.current = { body, skipAutoNext, send: updateAnswers };
          } else {
            updateAnswers(body, undefined, skipAutoNext);
          }
        },
        500
      );
    }
  };

  const getRollBackQuestionList = async () => {
    if (!rollbackKey) return null;
    const rollBackQuestionsStr = await getDataStorage(rollbackKey);
    if (!rollBackQuestionsStr) return null;
    try {
      const rollBackQuestions = JSON.parse(rollBackQuestionsStr);
      if (
        !rollBackQuestions.lastAnswerTime ||
        !rollBackQuestions.questions?.length
      ) {
        await removeDataStorage(rollbackKey);
        return null;
      }
      return rollBackQuestions;
    } catch (error) {
      return null;
    }
  };

  const getLatestSheet = () => (tappedSheet.current?.key === recoverKey ? tappedSheet.current!.questions : questionListRef.current);

  /** Resolves once the question list holds the tap; undefined when the tap is refused. */
  const updateQuestionAnswer = ({ questionId, textualAnswers = [], answer, confidence }: TextbookQuestion) => {
    if (!textbook || isPaused || isMockTimeOut || textbook.status === ExamStatus.Paused || textbook.status === ExamStatus.Completed) return;
    if (isAnswerLocked()) return;
    const { now, nowTime } = getServerTimeFormatted();

    let shouldAutoNext = false;
    const listQuestionNews = _.cloneDeep(getLatestSheet());
    const arrQuestionNew = listQuestionNews.map((item: PreparedQuestionResponse) => {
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

        const diff = getDiffTime(now, nowTime);
        item.duration = (item.duration || 0) + +diff;
        item.answerTime =
          item.answerTime && item.answerTime !== 0
            ? item.answerTime
            : nowTime;
        if (item.answerTime && item.answerTime > 0 && (!item.duration || item.duration <= 0)) {
          item.duration = 1000;
        }
      }
      return item;
    });
    try {
      const answeredQuestion = arrQuestionNew.find(q => q.id === questionId);
      track({
        action: ActivityAction.Answer,
        resourceId: String(questionId),
        resourceType: ActivityResource.Question,
        triggeredAt: now,
        metaData: {
          textbookId: String(textbook?.id),
          status: textbook?.status,
          studentTextbookId: textbook?.studentTextbookId,
          questionId,
          selectedAnswers: answeredQuestion?.selectedAnswers,
          textualAnswers: answeredQuestion?.textualAnswers,
          answerTime: nowTime,
        }
      })

      return handleUpdateAnswer(arrQuestionNew, now, nowTime, questionId, !shouldAutoNext);
    } catch (error) {
      logError(error, {
        action: 'ANSWER_QUESTION',
        questionId,
        textbookId: String(textbook?.id),
        status: textbook?.status,
        studentTextbookId: textbook?.studentTextbookId
      })
      const body: StudentTextbookAnswerRequest = {
        lastAnswerTime: nowTime,
        timezoneOffset: new Date().getTimezoneOffset(),
        questions: arrQuestionNew.map((i) => ({
          questionId: i.id,
          selectedAnswers: i.selectedAnswers,
          textualAnswers: i.textualAnswers,
          duration: i.duration,
          isStar: !!i.isStar,
        confidence: i.confidence,
        answerTime: i.answerTime,
          unit: i.unit,
          isActivelyAnswered: questionId === undefined ? false : i.id === questionId
        })),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
      };
      trackError(error, {
        resourceId: String(questionId),
        resourceType: ActivityResource.Question,
        triggeredAt: now,
        metaData: {
          action: Object.keys(ActivityAction.Answer),
          body,
          textbookId: String(textbook?.id),
          status: textbook?.status,
          studentTextbookId: textbook?.studentTextbookId,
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
    if (!textbook || isPaused || isMockTimeOut || textbook.status === ExamStatus.Paused || textbook.status === ExamStatus.Completed) return;
    if (isAnswerLocked()) return;
    const { now, nowTime } = getServerTimeFormatted();
    let shouldAutoNext = false;
    const listQuestionNews = _.cloneDeep(getLatestSheet());
    const arrQuestionNew = listQuestionNews.map((item: PreparedQuestionResponse) => {
      if (item.id === questionId) {
        item.confidence = confidence;

        const isAnswered =
          (item.selectedAnswers && item.selectedAnswers.length > 0) ||
          hasAnyTextualAnswer(item.textualAnswers);
        const hasConfidence = item.confidence !== undefined && item.confidence !== null;
        shouldAutoNext = Boolean(isAnswered && hasConfidence && isAutoNextQuestion);

        const diff = getDiffTime(now, nowTime);
        item.duration = (item.duration || 0) + +diff;
        item.answerTime = item.answerTime && item.answerTime !== 0 ? item.answerTime : nowTime;
        if (item.answerTime && item.answerTime > 0 && (!item.duration || item.duration <= 0)) {
          item.duration = 1000;
        }
      }
      return item;
    });

    return handleUpdateAnswer(arrQuestionNew, now, nowTime, questionId, !shouldAutoNext);
  };

  const updateQuestionStar = (questionId: number, isStar: boolean) => {
    if (!textbook || isPaused || isMockTimeOut || textbook.status === ExamStatus.Paused || textbook.status === ExamStatus.Completed) return;
    if (isAnswerLocked()) return;
    const { now, nowTime } = getServerTimeFormatted();
    const listQuestionNews = _.cloneDeep(getLatestSheet());
    const arrQuestionNew = listQuestionNews.map((item: PreparedQuestionResponse) => {
      if (item.id === questionId) {
        item.isStar = isStar;
        const diff = getDiffTime(now, nowTime);
        item.duration = (item.duration || 0) + +diff;
        item.answerTime =
          item.answerTime && item.answerTime !== 0
            ? item.answerTime
            : nowTime;
        if (item.answerTime && item.answerTime > 0 && (!item.duration || item.duration <= 0)) {
          item.duration = 1000;
        }
      }
      return item;
    });
    try {
      track({
        action: ActivityAction.StarAnswer,
        resourceId: String(questionId),
        resourceType: ActivityResource.Question,
        triggeredAt: now,
        metaData: {
          textbookId: String(textbook?.id),
          status: textbook?.status,
          studentTextbookId: textbook?.studentTextbookId,
          questionId,
          isStar,
          answerTime: nowTime,
        }
      })

      handleUpdateAnswer(arrQuestionNew, now, nowTime, questionId, true);
    } catch (error) {
      console.log({ error });
      logError(error, {
        action: 'ANSWER_STAR_QUESTION',
        questionId,
        textbookId: String(textbook?.id),
        status: textbook?.status,
        studentTextbookId: textbook?.studentTextbookId
      })
      const body: StudentTextbookAnswerRequest = {
        lastAnswerTime: nowTime,
        questions: arrQuestionNew.map((i) => ({
          questionId: i.id,
          selectedAnswers: i.selectedAnswers,
          textualAnswers: i.textualAnswers,
          duration: i.duration,
          isStar: i.isStar,
          answerTime: i.answerTime,
          unit: i.unit
        }))
      };
      trackError(error, {
        resourceId: String(questionId),
        resourceType: ActivityResource.Question,
        triggeredAt: now,
        metaData: {
          action: Object.keys(ActivityAction.StarAnswer),
          textbookId: String(textbook?.id),
          body,
          status: textbook?.status,
          studentTextbookId: textbook?.studentTextbookId,
          questionId,
          isStar,
          answerTime: nowTime,
        }
      })
    }
  };

  const handleRecoverExamAnswer = async (
    recoverKey: string,
    callback?: Function
  ) => {
    let data: StoredStudentTextbookAnswer | null = null;
    let recoverJsonQuestions: string | null = null;
    try {
      recoverJsonQuestions = await getDataStorage(recoverKey);
      data = JSON.parse(recoverJsonQuestions || "");
    } catch (error) {
      // Nothing stored: a first tap may be writing its backup right now.
      if (recoverJsonQuestions) await removeDataStorage(recoverKey);
    }
    // A tap made during the read is newer, and its own send carries the whole sheet.
    if (data?.lastAnswerTime && ltAnswerTime.current && moment(ltAnswerTime.current).valueOf() > data.lastAnswerTime) {
      callback?.();
      return;
    }
    if (textbook?.isMock && data && !unsentBackup.current) unsentBackup.current = data;
    const currentLastAnswerTime = textbook?.lastAnswerTime
      ? moment.utc(textbook?.lastAnswerTime).valueOf()
      : 0;

    if (
      !!data &&
      data.questions.length &&
      data.lastAnswerTime &&
      currentLastAnswerTime < data.lastAnswerTime
    ) {
      const lastAnswerTime = moment(data.lastAnswerTime)
        .toDate()
        .toISOString();
      await callApiUpdateAnswers(
        data.questions,
        lastAnswerTime,
        data.lastAnswerTime,
        true,
        callback,
        undefined,
        data.activeQuestionIds
      );
    } else {
      // The server already holds this content or newer: the backup is delivered (removed only if unchanged).
      if (data?.lastAnswerTime && currentLastAnswerTime >= data.lastAnswerTime) {
        await settleBackup(recoverKey, data.lastAnswerTime, 'delivered');
        if (unsentBackup.current?.lastAnswerTime === data.lastAnswerTime) unsentBackup.current = null;
      }
      callback?.();
    }
  };

  const handleClearStorage = async () => {
    unsentBackup.current = null;
    recoverKey && await withBackupKeyLock(recoverKey, () => removeDataStorage(recoverKey));
    rollbackKey && await removeDataStorage(rollbackKey);
  };

  const recoverAnswers = async () => {
    if (!recoverKey)
      return;
    try {
      // The recover backup itself goes only after a confirmed save (updateAnswers / settleBackup).
      await handleRecoverExamAnswer(recoverKey, () => {
        rollbackKey && removeDataStorage(rollbackKey)
      })
      // Mock: an answer still in flight or queued would reach the server after Finish and be refused.
      if (textbook?.isMock) await waitForAnswerRequests();
    } catch (e: any) {
      console.log({ error: e.message });
    }
  }

  /** Finish: sends what waits before the textbook is handed in. */
  const recoverAnswersToFinish = async () => {
    isFinishing.current = true;
    clearTimeout(autoResend.current.timer);
    try {
      await recoverAnswers();
    } finally {
      isFinishing.current = false;
    }
  };

  // The listeners live across renders: they must not go by the sheet of an old render.
  const recoverAnswersRef = useRef(recoverAnswers);
  recoverAnswersRef.current = recoverAnswers;

  // While the textbook is open its screen sends the backup: the app flusher leaves the key alone.
  useEffect(() => {
    if (!recoverKey) return;
    const release = markBackupKeyActive(recoverKey);
    let isLeft = false;
    let isOpeningSent = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sendWaiting = async () => {
      clearTimeout(autoResend.current.timer);
      // A send on its way may carry this very sheet: the tap's own, or one of the app flusher from before the opening.
      await waitForAnswerRequests();
      await withinFlushBound(waitForBackupFlight(recoverKey));
      if (!isLeft) await recoverAnswersRef.current();
    };
    sendWaitingRef.current = sendWaiting;
    const detectReconnect = createReconnectDetector(() => {
      isOpeningSent = true;
      autoResend.current.attempt = 0;
      clearTimeout(timer);
      timer = setTimeout(sendWaiting, reconnectDelay());
    });
    const unsubscribe = NetInfo.addEventListener(state => {
      detectReconnect(state);
      // What an earlier visit left goes out when the textbook opens.
      if (isOpeningSent || !state.isConnected || !state.isInternetReachable) return;
      isOpeningSent = true;
      sendWaiting();
    });
    // The network may have returned with no NetInfo change while the app was away.
    const appStateSub = AppState.addEventListener("change", next => {
      if (next === "active") sendWaiting();
    });

    return () => {
      isLeft = true;
      sendWaitingRef.current = undefined;
      reloadRun.current = undefined;
      autoResend.current.attempt = 0;
      clearTimeout(autoResend.current.timer);
      clearTimeout(timer);
      unsubscribe();
      appStateSub.remove();
      // The backup is the app flusher's now, once the send on its way ended.
      waitForAnswerRequests().then(() => {
        release();
        triggerOfflineSync();
      });
    };
  }, [recoverKey]);

  // A 423 (paused) leaves the backup waiting: send it as soon as the textbook is resumed.
  const isTextbookPaused = textbook?.status === ExamStatus.Paused;
  const wasPausedRef = useRef(isTextbookPaused);
  useEffect(() => {
    const resumed = wasPausedRef.current && !isTextbookPaused;
    wasPausedRef.current = isTextbookPaused;
    if (resumed && textbook?.isMock) recoverAnswers();
  }, [isTextbookPaused]);

  // The time is up: the server takes an answer for about 2 s more, so one that waits for a resend goes now. A tap still in
  // its debounce goes out by itself within that time.
  useEffect(() => {
    if (isMockTimeOut && unsentBackup.current && !Object.keys(apiTimeouts.current).length) sendWaitingRef.current?.();
  }, [isMockTimeOut]);

  const handleResetTextbookSolving = useCallback(() => {
    Object.values(apiTimeouts.current).forEach((timeout: any) => clearTimeout(timeout));
    apiTimeouts.current = {};
    pendingApiCall.current = null;
    pendingActiveQuestionIds.current.clear();
    unsentBackup.current = null;
    ltAnswerTime.current = undefined;
    totalAnsweredTimeRef.current = undefined;
    pausedMsConsumedRef.current = 0;
    tappedSheet.current = undefined;
  }, []);

  useEffect(() => {
    pendingActiveQuestionIds.current.clear();
    unsentBackup.current = null;
    ltAnswerTime.current = undefined
    totalAnsweredTimeRef.current = undefined
    pausedMsConsumedRef.current = 0;
  }, [textbook?.id])

  return {
    recoverKey,
    updateQuestionAnswer,
    updateQuestionStar,
    updateQuestionConfidence,
    recoverAnswers: recoverAnswersToFinish,
    handleClearStorage,
    handleResetTextbookSolving,
    serverTimeLock
  };
};

export default useTextbookSolving;
