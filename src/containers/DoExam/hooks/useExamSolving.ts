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
import { diffFromNow, getErrorMessage, toast, toISOString, hasAnyTextualAnswer } from "@/utils/helpers";
import { ActivityAction, ActivityResource, AppScreen, ExamStatus, QuestionAnswerType, ConfidenceLevel } from "@/utils/enums";
import moment from "moment";
import { ExamSessionResponse } from "@/utils/types";
import NetInfo from '@react-native-community/netinfo';
import { getDataStorage, removeDataStorage, setDataStorage } from "@/utils/storage";
import useServerTime from "@/hooks/useServerTime";
import { logError } from "@/utils/helpers/crashlyticsLogger";
import { useActivityTracking } from "@/hooks/useActivityTracking";
import { examBackupKeys } from "../config/backupKeys";
import { deliverGuestBackup } from "@/containers/GuestExam/utils/guestBackup";
import type { GuestSession } from "@/containers/GuestExam/utils/guestSession";
import { classifyAnswerOutcome, isAttemptRemovedOutcome, isExamPausedOutcome, markBackupKeyActive, settleBackup, waitForBackupFlight } from "@/utils/helpers/answerBackup";
import { isAttemptPaused } from "../config/liveEvents";

/** Bounds the backup re-send before a manual finish: offline, the backup simply stays for the app flusher. */
const FINISH_FLUSH_TIMEOUT_MS = 5000;
/** An answer tap is sent after this pause, so quick changes go out as one request. */
export const ANSWER_SEND_DEBOUNCE_MS = 500;
const DATE_TIME_FORMAT = "YYYY-MM-DDTHH:mm:ss.SSSZ"

interface ScheduledAnswerCall {
  body: StudentAnswerRequest;
  lastAnswerTime: string;
  callback?: Function;
  skipAutoNext?: boolean;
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
    onAttemptRemoved
  } = props;
  const isAutoNextQuestion = useAppStore(state => state.isAutoNextQuestion);
  const { getServerNow } = useServerTime();
  const { track, trackError } = useActivityTracking({ screen: AppScreen.DoExam })

  const getServerTimeFormatted = useCallback(() => {
    const serverNow = getServerNow();
    const time = moment(serverNow).format(DATE_TIME_FORMAT);
    const now = toISOString(time);
    const nowTime = moment(now).utc().valueOf();
    return { time, now, nowTime };
  }, [getServerNow]);

  const user = useAuthStore(state => state.user)
  const selectedAcademy = useAuthStore(state => state.selectedAcademy)
  const academyId = selectedAcademy?.id
  const academyDomain: string | undefined = user?.academyDomain;
  const userId: number | undefined = user?.id;

  const { t } = useTranslation();
  const apiTimeouts = useRef<{ [key: string]: NodeJS.Timeout }>({});

  const ltAnswerTime = useRef<string | undefined>(undefined);
  const runningTimeRef = useRef<number | undefined>(undefined);
  const totalAnsweredTimeRef = useRef<number | undefined>(undefined);
  const isCallingApi = useRef<boolean>(false);
  const pendingApiCall = useRef<ScheduledAnswerCall | null>(null);
  const [recoverExamCode, setRecoveredExamCode] = useState<string>();
  const examRef = useRef(exam);
  useEffect(() => {
    examRef.current = exam;
  }, [exam]);

  // Guest keys use their own prefixes and the guest session's scope (see examBackupKeys).
  const { recoverKey, rollbackKey } = useMemo(
    () => examBackupKeys({ examCode, isGuest, guestBackupScope, academyDomain, academyId, userId }),
    [academyDomain, academyId, examCode, userId, isGuest, guestBackupScope]
  );

  const latestScheduledCall = useRef<ScheduledAnswerCall | null>(null);

  // While this screen is open it sends its own backup: the app flusher leaves the key alone.
  useEffect(() => (recoverKey ? markBackupKeyActive(recoverKey) : undefined), [recoverKey]);

  const getDiffTime = (exam: ExamSessionResponse, now: string, totalRunningTime: number) => {
    const prevRunningTime = runningTimeRef.current ?? exam.runningTime ?? 0;
    const diff = Math.max(1000, totalRunningTime - prevRunningTime);
    runningTimeRef.current = Math.max(totalRunningTime, prevRunningTime + diff);
    ltAnswerTime.current = now;
    return diff;
  };

  const processNextPendingCall = () => {
    const pending = pendingApiCall.current;
    if (pending) {
      pendingApiCall.current = null;
      updateAnswers(pending.body, pending.lastAnswerTime, pending.callback, pending.skipAutoNext);
    }
  };

  const updateAnswers = async (
    body: StudentAnswerRequest,
    lastAnswerTime: string,
    callback?: Function,
    skipAutoNext?: boolean
  ) => {
    isCallingApi.current = true;
    let res: any = null;
    let error: any = null;
    const serverNow = getServerNow();
    try {
      // A background send of this backup (started before the screen opened) finishes first: no double send.
      if (recoverKey) await waitForBackupFlight(recoverKey);
      res = await (guestSession ? answerQuestionExam(examCode, body, guestSession, exam?.studentExamSessionId) : answerQuestionExam(examCode, body));
      res = res.data;
      const examResponse = res?.data;
      if (examResponse) {
        if (!runningTimeRef.current || (examResponse.runningTime && examResponse.runningTime > runningTimeRef.current))
          runningTimeRef.current = examResponse.runningTime;
        if (!totalAnsweredTimeRef.current || (examResponse.totalAnsweredTime && examResponse.totalAnsweredTime > totalAnsweredTimeRef.current))
          totalAnsweredTimeRef.current = examResponse.totalAnsweredTime;
        updateExam?.((prev: any) => {
          return ({ ...prev, questions: examResponse?.questions, rowVersion: examResponse?.rowVersion || prev?.rowVersion, runningTime: examResponse?.runningTime, startTime: examResponse?.startTime, totalAnsweredTime: examResponse?.totalAnsweredTime, totalPausedTime: examResponse?.totalPausedTime })
        })
      }
    } catch (err: any) {
      const { nowTime } = getServerTimeFormatted();
      logError(err, {
        action: 'ANSWER_API_FAIL',
        examCode,
        time: nowTime
      })
      error = err;
    } finally {
      if (res && res?.status === 1) {
        updateExamLastTimeAnswer?.(lastAnswerTime);
      }
      if (
        (error && error.code !== "ERR_NETWORK" && error.message !== "Network Error") ||
        (res && res?.status === 0)
      ) {
        const rollBackQuestions = await getRollBackQuestionList();
        if (rollBackQuestions) {
          updateQuestionList?.(rollBackQuestions.questions);
          if (ltAnswerTime.current && (diffFromNow(rollBackQuestions.lastAnswerTime, serverNow, ltAnswerTime.current) || 0) > 0)
            ltAnswerTime.current = rollBackQuestions.lastAnswerTime;
        }
        if (!skipAutoNext && isAutoNextQuestion) {
          handleNextQuestion(true);
        }

        // The screen shows its own message and ends the guest exam: no generic error toast on top.
        const attemptRemoved = isAttemptRemovedOutcome(res ? { data: res } : undefined, error);
        const errorMessage = res?.message || error?.response?.data?.title || error?.response?.data?.message;
        if (attemptRemoved) {
          // handled by onAttemptRemoved below
        } else if (errorMessage && typeof errorMessage === "string" && !callback) {
          toast.error(errorMessage);
        } else if (!callback) {
          toast.error(getErrorMessage(t, error));
        }
      }
      // The backup goes only after the server confirmed this same content (a newer write is kept); a final
      // refusal (status 0, 404/410/420) is marked rejected; anything temporary keeps it for the app flusher.
      if (recoverKey) {
        const outcome = error ? classifyAnswerOutcome(undefined, error) : classifyAnswerOutcome(res ? { data: res } : undefined);
        await settleBackup(recoverKey, body.lastAnswerTime, outcome);
      }
      if (isExamPausedOutcome(res ? { data: res } : undefined, error)) onExamPaused?.();
      if (isAttemptRemovedOutcome(res ? { data: res } : undefined, error)) onAttemptRemoved?.();
      await removeDataStorage(`${rollbackKey}`);
      callback?.();
      isCallingApi.current = false;
      processNextPendingCall();
    }
  };

  const handleUpdateAnswer = async (
    questions: Question[],
    lastAnswerTime: string,
    lastAnswerTimeNum: number,
    runningTime: number,
    questionId?: number,
    skipAutoNext?: boolean
  ) => {
    if (!exam || !recoverKey) return;
    await setDataStorage(
      recoverKey,
      JSON.stringify({
        lastAnswerTime: lastAnswerTimeNum,
        runningTime,
        questions,
        // Device time of this write: the 30-day sweep compares it with the device clock.
        writtenAt: Date.now(),
        // A guest backup carries its attempt, so it can be delivered without a token (late-answers).
        ...(isGuest
          ? {
            studentExamSessionId: exam.studentExamSessionId,
            code: examCode,
            domain: guestAcademy?.domain ?? '',
            isLearningSpace: !!guestAcademy?.isLearningSpace
          }
          : {})
      })
    );

    questionId && handleUpdateSlider?.(questionId);

    callApiUpdateAnswers(questions, lastAnswerTime, lastAnswerTimeNum, runningTime, skipAutoNext, undefined, questionId);
  };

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

    await setDataStorage(
      rollbackKey,
      JSON.stringify({
        lastAnswerTime: lastAnswerTime,
        runningTime,
        questions: questionList
      })
    );
    // The student answered while this resend was reading the (now older) backup: their scheduled send carries the
    // newer content, so this one neither replaces it on screen nor cancels it.
    if (yieldToNewerAnswer && latestScheduledCall.current) {
      callback?.();
      return;
    }
    if (ltAnswerTime.current && (diffFromNow(lastAnswerTime, serverNow, ltAnswerTime.current) || 0) > 0)
      ltAnswerTime.current = lastAnswerTime;
    updateQuestionList?.(arrQuestionNew);

    (!skipAutoNext && isAutoNextQuestion) && handleNextQuestion()

    const mappedQuestions = arrQuestionNew.map((i) => {
      let duration = Math.max(0, Math.round(i.duration || 0));
      let answerTime = i.answerTime && i.answerTime > 0 ? i.answerTime : 0;

      if (answerTime > 0 && duration === 0) {
        duration = 1000;
      } else if (duration > 0 && answerTime === 0) {
        answerTime = lastAnswerTimeNum;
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
        isActivelyAnswered: questionId === undefined ? true : i.id === questionId
      };
    });

    const sumQuestionDuration = mappedQuestions.reduce((acc, q) => acc + (q.duration || 0), 0);
    const finalRunningTime = Math.max(
      runningTime || 0,
      runningTimeRef.current || 0,
      exam?.runningTime || 0,
      sumQuestionDuration
    );
    runningTimeRef.current = finalRunningTime;

    const body: StudentAnswerRequest = {
      lastAnswerTime: lastAnswerTimeNum,
      timezoneOffset: new Date().getTimezoneOffset(),
      runningTime: finalRunningTime,
      questions: mappedQuestions,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    };
    const prevApiCall = apiTimeouts.current[rollbackKey];
    if (prevApiCall) {
      clearTimeout(apiTimeouts.current[rollbackKey]);
      delete apiTimeouts.current[rollbackKey];
    }
    if (!!callback) {
      if (isCallingApi.current) {
        pendingApiCall.current = { body, lastAnswerTime, callback, skipAutoNext };
      } else {
        await updateAnswers(body, lastAnswerTime, callback, skipAutoNext);
      }
    } else {
      latestScheduledCall.current = { body, lastAnswerTime, skipAutoNext };
      apiTimeouts.current[rollbackKey] = setTimeout(
        () => {
          latestScheduledCall.current = null;
          if (isCallingApi.current) {
            pendingApiCall.current = { body, lastAnswerTime, skipAutoNext };
          } else {
            updateAnswers(body, lastAnswerTime, undefined, skipAutoNext);
          }
        },
        ANSWER_SEND_DEBOUNCE_MS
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
  const updateQuestionAnswer = ({ questionId, textualAnswers = [], answer, confidence }: ExamQuestion) => {
    const { now, nowTime } = getServerTimeFormatted();

    if (!exam) return;
    const examStatus = exam.isLate ? exam.lateStatus : exam.status
    if (examStatus !== ExamStatus.InProgress) return;

    const calculatedRunningTime = moment(now).diff(
      moment.utc(!exam.isLate ? exam.startTime : exam.startTimeSession).local(),
      "milliseconds"
    ) - (exam.totalPausedTime || 0);

    const totalRunningTime = Math.max(
      exam.runningTime || 0,
      runningTimeRef.current || 0,
      calculatedRunningTime || 0
    );

    let shouldAutoNext = false;
    const listQuestionNews = _.cloneDeep(questionList);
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

        const diff = Math.max(0, getDiffTime(exam, now, totalRunningTime));
        item.duration = Math.max(1000, (item.duration || 0) + diff);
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

      handleUpdateAnswer(arrQuestionNew, now, nowTime, totalRunningTime, questionId, !shouldAutoNext);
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
          isActivelyAnswered: questionId === undefined ? true : i.id === questionId
        };
      });

      const sumDurationCatch = mappedQuestionsCatch.reduce((acc, q) => acc + (q.duration || 0), 0);

      const body: StudentAnswerRequest = {
        lastAnswerTime: nowTime,
        timezoneOffset: new Date().getTimezoneOffset(),
        runningTime: Math.max(totalRunningTime || 0, sumDurationCatch),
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

  const updateQuestionConfidence = (questionId: number, confidence?: ConfidenceLevel) => {
    if (!exam) return;
    const { now, nowTime } = getServerTimeFormatted();
    const examStatus = exam.isLate ? exam.lateStatus : exam.status;
    if (examStatus !== ExamStatus.InProgress) return;

    const totalRunningTime = moment(now).diff(moment.utc(!exam.isLate ? exam.startTime : exam.startTimeSession).local(), "milliseconds") - exam.totalPausedTime;

    let shouldAutoNext = false;

    const listQuestionNews = _.cloneDeep(questionList);
    const arrQuestionNew = listQuestionNews.map((item: Question) => {
      if (item.id === questionId) {
        item.confidence = confidence;

        const isAnswered =
          (item.selectedAnswers && item.selectedAnswers.length > 0) ||
          hasAnyTextualAnswer(item.textualAnswers);
        const hasConfidence = item.confidence !== undefined && item.confidence !== null;
        shouldAutoNext = Boolean(isAnswered && hasConfidence && isAutoNextQuestion);

        const diff = Math.max(0, getDiffTime(exam, now, totalRunningTime));
        item.duration = (item.duration || 0) + diff;
        if (item.duration > 0 && (!item.answerTime || item.answerTime <= 0)) {
          item.answerTime = nowTime;
        } else if ((!item.duration || item.duration <= 0) && item.answerTime && item.answerTime > 0) {
          item.duration = 1000;
        }
      }
      return item;
    });

    handleUpdateAnswer(arrQuestionNew, now, nowTime, totalRunningTime, questionId, !shouldAutoNext);
  };

  const updateQuestionStar = (questionId: number, isStar: boolean) => {
    if (!exam) return;

    const { now, nowTime } = getServerTimeFormatted();

    const examStatus = exam.isLate ? exam.lateStatus : exam.status
    if (examStatus !== ExamStatus.InProgress) return

    const totalRunningTime = moment(now).diff(moment.utc(!exam.isLate ? exam.startTime : exam.startTimeSession).local(), "milliseconds") - exam.totalPausedTime

    const listQuestionNews = _.cloneDeep(questionList);
    const arrQuestionNew = listQuestionNews.map((item: Question) => {
      if (item.id === questionId) {
        item.isStar = isStar;
        const diff = Math.max(0, getDiffTime(exam, now, totalRunningTime));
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

  const handleRecoverExamAnswer = async (
    recoverKey: string,
    callback?: Function,
    skipAutoNext = false,
    yieldToNewerAnswer = false
  ) => {
    const currentExam = examRef.current;
    if (!currentExam) return
    let data: StoredStudentAnswer | null = null;
    let recoverJsonQuestions: string | null = null;
    try {
      recoverJsonQuestions = await getDataStorage(recoverKey);
      data = JSON.parse(recoverJsonQuestions || "");
    } catch (error) {
      await removeDataStorage(recoverKey);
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
    const currentLastAnswerTime = currentExam.lastAnswerTime
      ? moment.utc(currentExam.lastAnswerTime).valueOf()
      : 0;

    const examRunningTime = currentExam.runningTime || 0;

    if (
      !!data &&
      !data.rejected &&
      data.questions?.length &&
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
        data.runningTime || 0,
        skipAutoNext,
        callback,
        undefined,
        yieldToNewerAnswer
      );
    } else {
      // The server already holds this content or newer: the backup is delivered (removed only if unchanged).
      if (data && !data.rejected && data.lastAnswerTime && currentLastAnswerTime >= data.lastAnswerTime)
        await settleBackup(recoverKey, data.lastAnswerTime, 'delivered');
      callback?.();
    }
  };

  /** Discards this attempt's backups on purpose: only for a restart, whose old answers must never be replayed. */
  const handleClearStorage = async () => {
    recoverKey && await removeDataStorage(recoverKey);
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
      })
    } catch (e: any) {
      console.log({ error: e.message });
    }
    setRecoveredExamCode(recoverKey);
  }

  useEffect(() => {
    if (!recoverKey || !examId) return;
    // Time-up / end: the last backup was just re-sent (if newer than the server's); it is removed only when that
    // send was confirmed, otherwise it stays for the app flusher (late-answers for a guest).
    const endExam = async () => {
      if (isEnding) {
        handleExamEnded?.();
      }
    };

    handleRecoverExamAnswer(recoverKey, endExam);
  }, [recoverKey, examId, isEnding, handleExamEnded]);

  useEffect(() => {
    !isProgressing && recoverAnswers()
  }, [recoverKey, isProgressing])

  useEffect(() => {
    let unsubscribe: any;

    if (isProgressing) {
      unsubscribe = NetInfo.addEventListener(state => {
        if (state.isConnected && state.isInternetReachable) {
          recoverAnswers();
        }
      });
    }

    return () => {
      unsubscribe?.();
    };
  }, [isProgressing, recoverKey]);

  // A 423 (paused) leaves the backup waiting: resend it as soon as the teacher resumes.
  // Same edge as the web exam screen (touchstudyfe TouchStudy.Student useExamSolving): change both together.
  // A late attempt's own pause, not the live part's status read at load (that one never changes for it)
  const isPaused = isAttemptPaused(exam);
  const wasPausedRef = useRef(isPaused);
  useEffect(() => {
    const resumed = wasPausedRef.current && !isPaused;
    wasPausedRef.current = isPaused;
    // A callback sends at once (no debounce, no error toast); skipAutoNext keeps the student's question; a newer
    // answer tapped meanwhile wins. The values read here are this render's.
    if (resumed && isProgressing && !isEnding && recoverKey) handleRecoverExamAnswer(recoverKey, () => {}, true, true);
    // Deliberately only on the paused edge: handleRecoverExamAnswer is recreated every render and must not
    // trigger a send on its own.
  }, [isPaused]);

  const handleResetExamSolving = useCallback(() => {
    Object.values(apiTimeouts.current).forEach((timeout: any) => clearTimeout(timeout));
    apiTimeouts.current = {};
    ltAnswerTime.current = undefined;
    runningTimeRef.current = undefined;
    totalAnsweredTimeRef.current = undefined;
    setRecoveredExamCode(undefined);
  }, []);

  useEffect(() => {
    ltAnswerTime.current = undefined
    runningTimeRef.current = undefined
    totalAnsweredTimeRef.current = undefined
  }, [exam?.id])

  const flushPendingAnswers = useCallback(async () => {
    if (rollbackKey && apiTimeouts.current[rollbackKey]) {
      clearTimeout(apiTimeouts.current[rollbackKey]);
      delete apiTimeouts.current[rollbackKey];
      const call = latestScheduledCall.current;
      latestScheduledCall.current = null;
      if (call) {
        if (isCallingApi.current) {
          pendingApiCall.current = call;
        } else {
          await updateAnswers(call.body, call.lastAnswerTime, undefined, call.skipAutoNext);
        }
      }
    }

    const startTime = Date.now();
    while ((isCallingApi.current || pendingApiCall.current) && Date.now() - startTime < 3000) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }, [rollbackKey]);

  /**
   * Before a manual finish: sends what is scheduled, then re-sends the backup if the server is behind it (e.g. answers
   * made offline). Bounded; offline the backup simply stays for the app flusher. Never throws.
   */
  const flushAllAnswers = async () => {
    try {
      await flushPendingAnswers();
      if (!recoverKey) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const resend = new Promise<void>(resolve => {
        handleRecoverExamAnswer(recoverKey, resolve, true).catch(() => resolve());
      });
      const timeout = new Promise<void>(resolve => {
        timer = setTimeout(resolve, FINISH_FLUSH_TIMEOUT_MS);
      });
      await Promise.race([resend, timeout]);
      clearTimeout(timer);
    } catch {
      // The backup stays.
    }
  };

  return {
    flushAllAnswers,
    recoverExamCode,
    recoverKey,
    updateQuestionAnswer,
    updateQuestionStar,
    updateQuestionConfidence,
    handleClearStorage,
    handleRecoverExamAnswer,
    handleResetExamSolving,
    flushPendingAnswers
  };
};

export default useExamSolving;
