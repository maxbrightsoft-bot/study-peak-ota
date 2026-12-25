import { ScrollType } from './../config/types';
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getQuestionExam,
  finishExam,
  restartExamApi,
  pauseAndResumeExamApi,
  apiJoinExam,
} from "../apiClients/index";
import {
  Question,
  QuestionGroupResponse,
  QuestionResponse,
} from "../config/types";
import _ from "lodash";
import useExamSolving, { POP_QUIZ_WAIT_MS } from "./useExamSolving";
import { useTranslation } from "react-i18next";
import moment from "moment";
import { ActivityAction, ActivityResource, AppScreen, ExamEvent, ExamStatus, ExamType, QuestionAnswerType } from "@/utils/enums";
import { formatMinutesToTime, getErrorMessage, pauseAndResumeWithConflictRetry, toast } from "@/utils/helpers";
import { isTextType } from "@/utils/helpers/textbook";
import { hasAnyTextualAnswer } from "@/utils/helpers";
import useCountDownTimer from "@/hooks/useCountDownTimer";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { findNodeHandle, UIManager, View, Alert, FlatList, BackHandler } from "react-native";
import { Routes } from "@/navigators/RouteName";
import { navigate, currentScreen } from "@/navigators/NavigationHelpers";
import { PusherChannel } from "@pusher/pusher-websocket-react-native";
import { DATE_MIN_VALUE, DATE_TIME_MIN_VALUE, EXAM_CHANNEL } from "@/utils/constants";
import { ExamSessionResponse, InfoExamSessionByCode, PauseOrResumeExamRequest } from "@/utils/types";
import useAuthStore from "@/store/useAuthStore";
import { getExamInfoApi } from '@/containers/Home/apiClients';
import useServerTime from '@/hooks/useServerTime';
import useOnReconnect from '@/hooks/useOnReconnect';
import { logError } from '@/utils/helpers/crashlyticsLogger';
import crashlytics from '@react-native-firebase/crashlytics'
import { useActivityTracking } from '@/hooks/useActivityTracking';
import { useKeepAwake } from 'expo-keep-awake';
import useAlarm from '@/layouts/hooks/useAlarm';
import { triggerOfflineSync } from '@/services/offlineSync';
import { getDataStorage } from '@/utils/storage';
import { getHttpStatus, loadPastDelivery } from '@/utils/helpers/answerBackup';
import { ANSWER_REQUEST_TIMEOUT_MS, isPermanentRefusal, rejoinDelay } from '@/utils/helpers/answerSendPolicy';
import { lateAnswersHidden } from '@/utils/helpers/lateAnswers';
import { getGuestSession, GuestSession, rememberGuestAttempt } from '@/containers/GuestExam/utils/guestSession';
import { parsePusherPayload, readExtraDuration } from '../config/parsePusherPayload';
import { applyServerPause, isOutdatedPauseEvent } from '../config/pauseSync';
import { followsLiveTimer, isAttemptPaused } from '../config/liveEvents';

const ENDED_CHECK_RETRY_MS = 3000;
/** The screen takes no answers while it joins a restarted exam: a join that hangs must end. */
const REJOIN_TIMEOUT_MS = 15000;

type Props = {
  examCode: string;
  reqTime?: any;
  onExamEnded?: (examCode?: string) => void;
  /** Runs the exam on a guest token: no signed-in user, no status/results/restart routes. */
  guest?: GuestSession;
  /** Guest: the attempt is over (submitted, timed out or ended by the teacher) → guest result. */
  onGuestExamEnded?: () => void;
  /** Guest: leaves the exam without ending it ("solve it later", exam cancelled). */
  onGuestExit?: () => void;
};

/** Stands in for the user id/academy id of a guest in the exam hooks. */
export const GUEST_EXAM_USER_ID = -1;

/** `finish` on a guest attempt the server already closed (time ran out / exam ended). */
const GUEST_ATTEMPT_CLOSED_STATUS = 420;

export const hasQuestionAnswer = (q: Question): boolean => {
  if (!q) return false;
  const type = q.questionAnswerType !== undefined ? Number(q.questionAnswerType) : undefined;

  if (type !== undefined && isTextType(type)) {
    return hasAnyTextualAnswer(q.textualAnswers);
  }

  if (q.selectedAnswers?.length) {
    return q.selectedAnswers.some(a => a !== undefined && a !== null && Number(a) >= 0);
  }

  if (q.textualAnswers?.length) {
    return hasAnyTextualAnswer(q.textualAnswers);
  }

  return false;
};

export const isQuestionAnswered = (q: Question): boolean => {
  const hasConfidence = q?.confidence !== undefined && q?.confidence !== null;
  return hasConfidence && hasQuestionAnswer(q);
};

// A restart deletes every attempt, so a closed code refuses the students too (the teacher was warned)
const isCodeClosedError = (error: any) => {
  const { errorKey, message } = error?.response?.data ?? {};
  return errorKey === "ExamCodeClosed" || message === "ExamCodeClosed";
};

// The server's question groups as the screen's flat question list (answer time/duration read as UTC).
const mapQuestionGroups = (questionGroups: QuestionGroupResponse[]) => {
  const responseQuestions: QuestionResponse[] = questionGroups.reduce(
    (acc: QuestionResponse[], item: QuestionGroupResponse) => acc.concat(item.questions), []
  );
  return responseQuestions.map((i, index) => {
    const hasValidTime =
      i.answerTime &&
      i.answerTime !== DATE_MIN_VALUE &&
      i.answerTime !== DATE_TIME_MIN_VALUE &&
      !String(i.answerTime).startsWith('0001-01-01');
    const parsedTime = hasValidTime ? moment.utc(i.answerTime).valueOf() : 0;
    const answerTime = parsedTime > 0 ? parsedTime : 0;
    const duration = answerTime > 0 ? Math.max(1000, Math.round(i.duration || 0)) : 0;
    return {
      ...i,
      questionIndex: index,
      answerTime: duration > 0 && answerTime > 0 ? answerTime : 0,
      duration: duration > 0 && answerTime > 0 ? duration : 0,
    };
  });
};

const useExam = ({ examCode, reqTime, onExamEnded, guest, onGuestExamEnded, onGuestExit }: Props) => {
  const isGuest = !!guest;
  const { t } = useTranslation();
  const navigation = useNavigation();
  const [questionList, setQuestionList] = useState<Question[]>([]);
  const [isLoadingQuestions, setIsLoadingQuestions] = useState<boolean>(true);
  const [questionListMapped, setQuestionListMapped] = useState<QuestionGroupResponse[]>([]);
  const [exam, setExam] = useState<ExamSessionResponse>();
  const examRef = useRef(exam);
  const firstLoadRef = useRef<boolean>(true);
  const [endExam, setEndExam] = useState<boolean>();
  const [isEnding, setEnding] = useState<boolean>(false);
  const [isNotFoundExam, setNotFoundExam] = useState<boolean>();
  const [liveResultDialog, setLiveResultDialog] = useState(false);
  const [openResultDialog, setOpenResultDialog] = useState(false);
  const user = useAuthStore(state => state.user)
  const setLoading = useAuthStore(state => state.setLoading)
  const pusher = useAuthStore(state => state.pusher)
  const subscribeChannel = useAuthStore(state => state.subscribeChannel)
  const setLoadingWithoutOverlay = useAuthStore(state => state.setLoadingWithoutOverlay)
  const unsubscribeChannelSafe = useAuthStore(state => state.unsubscribeChannelSafe)
  const isLoading = useAuthStore(state => state.isLoading)
  const isLoadingWithoutOverlay = useAuthStore(state => state.isLoadingWithoutOverlay)
  // A guest has no signed-in user: its academy (empty for Study Space) comes from the guest session.
  const academyDomain: string | undefined = guest ? guest.domain : user?.academyDomain;
  const userId: number | undefined = guest ? GUEST_EXAM_USER_ID : user?.id;
  // A guest whose session is gone (left, ended, expired) must not refetch: the request would go out anonymous.
  const canLoadExam = !!examCode && (isGuest ? !!getGuestSession() : !!academyDomain && !!userId);
  const allowLeaveRef = useRef<boolean>(false);
  const guestEndedRef = useRef<boolean>(false);
  const [isOpenConfirmDialog, setOpenConfirmDialog] = useState(false);
  const scrollViewRef = useRef<FlatList>(null);
  const questionRefs = useRef<Array<View | null>>([]);
  const [currentQuestionId, setCurrentQuestionId] = useState<number>();
  const channel = useRef<PusherChannel>(undefined);
  const channelName = useRef<string>(undefined);
  const [openConfirmFinishDialog, setOpenConfirmFinishDialog] = useState(false);
  const [openAnswerSheet, setOpenAnswerSheet] = useState(false);
  const [openInfoExamDialog, setOpenInfoExamDialog] = useState<boolean>(false);
  const [examSession, setExamSession] = useState<InfoExamSessionByCode>();
  const [openLeaveDialog, setOpenLeaveDialog] = useState<boolean>(false)
  const [openUnsolvedLeaveDialog, setOpenUnsolvedLeaveDialog] = useState<boolean>(false)
  const { getServerNow } = useServerTime();
  const { track, trackError } = useActivityTracking({ screen: AppScreen.DoExam })
  const { handleStopAlarm: stopAlarm } = useAlarm(false, [])
  /** Also hides the toast that is showing: a message about an answer that was not saved is told again at the end. */
  const handleStopAlarm = () => {
    if (recoverKeyRef.current) lateAnswersHidden(recoverKeyRef.current);
    stopAlarm();
  };
  useKeepAwake();

  const handleOpenLeaveDialog = useCallback(() => {
    if (isLoadingQuestions) return;
    setOpenLeaveDialog(true)
  }, [isLoadingQuestions])

  const handleCloseLeaveDialog = useCallback(() => {
    setOpenLeaveDialog(false)
  }, [])

  const handleOpenUnsolvedLeaveDialog = useCallback(() => {
    if (isLoadingQuestions) return;
    setOpenUnsolvedLeaveDialog(true)
  }, [isLoadingQuestions])

  const handleCloseUnsolvedLeaveDialog = useCallback(() => {
    setOpenUnsolvedLeaveDialog(false)
  }, [])

  const handleOpenInfoExamDialog = useCallback(() => {
    setOpenInfoExamDialog(true);
  }, [])

  const handleCloseInfoExamDialog = useCallback(() => {
    setOpenInfoExamDialog(false);
  }, [])

  const handleGetInfoExam = async () => {
    try {
      const response = await getExamInfoApi(examCode);
      // Another exam may be open by now.
      if (examCodeRef.current === examCode) setExamSession(response.data);
    } catch (error) {
    }
  };

  const handleOpenFinishConfirmDialog = useCallback(() => {
    if (isLoadingQuestions) return;
    if (exam?.isLate && questionList?.length && !isAllQuestionsAnswered(questionList)) {
      setOpenUnsolvedLeaveDialog(true);
    } else {
      setOpenConfirmFinishDialog(true);
    }
  }, [exam?.isLate, questionList, isLoadingQuestions])

  const handleCloseFinishConfirmDialog = useCallback(() => {
    setOpenConfirmFinishDialog(false);
  }, [])

  const handleOpenAnswerSheet = useCallback((id?: number) => {
    id && setCurrentQuestionId(id);
    setOpenAnswerSheet(true);
  }, [])

  const handleCloseAnswerSheet = useCallback(() => {
    setOpenAnswerSheet(false);
  }, [])

  useEffect(() => {
    examRef.current = exam;
  }, [exam]);

  const handleNextQuestion = (isError?: boolean) => {
    if (!questionList?.length) return

    const currentIndex = questionList.findIndex(
      (q) => q.id === currentQuestionId
    )

    if (currentIndex === -1) return

    let targetIndex = currentIndex

    if (!isError) {
      targetIndex = Math.min(
        questionList.length - 1,
        currentIndex + 1
      )
    }
    else {
      targetIndex = Math.max(0, currentIndex - 1)
    }

    if (targetIndex === currentIndex) return

    setCurrentQuestionId(questionList[targetIndex].id)
    onScrollToIndex(targetIndex)
  }

  const scrollToQuestion = useCallback(
    (type: ScrollType) => {
      if (!questionList?.length) return

      const currentIndex = questionList.findIndex(
        (q) => q.id === currentQuestionId
      )

      if (currentIndex === -1) return

      let targetIndex = currentIndex

      switch (type) {
        case ScrollType.FIRST:
          targetIndex = 0
          break

        case ScrollType.LAST:
          targetIndex = questionList.length - 1
          break

        case ScrollType.PREV:
          targetIndex = Math.max(0, currentIndex - 1)
          break

        case ScrollType.NEXT:
          targetIndex = Math.min(
            questionList.length - 1,
            currentIndex + 1
          )
          break
      }

      if (targetIndex === currentIndex) return

      setCurrentQuestionId(questionList[targetIndex].id)
    },
    [questionList, currentQuestionId]
  )

  const scrollToFirstUnansweredQuestion = useCallback(() => {
    if (!questionList?.length) return;
    const firstUnanswered = questionList.find(q => !isQuestionAnswered(q));
    if (firstUnanswered) {
      const index = questionList.findIndex(q => q.id === firstUnanswered.id);
      setCurrentQuestionId(firstUnanswered.id);
      if (index !== -1) {
        requestAnimationFrame(() => onScrollToIndex(index));
      }
    }
  }, [questionList]);

  const onScrollToIndex = (index: number) => {
    const ref = questionRefs.current[index];
    const scrollViewNode = scrollViewRef.current
      ? findNodeHandle(scrollViewRef.current)
      : null;

    if (!ref || !scrollViewNode) return;

    const node = findNodeHandle(ref);
    if (!node) return;

    UIManager.measureLayout(
      node,
      scrollViewNode,
      () => { },
      (_left, top) => {
        scrollViewRef.current?.scrollToOffset({
          offset: top - 50,
          animated: true
        })
      }
    );
  };

  useEffect(() => {
    if (!currentQuestionId) return

    const index = questionList.findIndex(
      q => q.id === currentQuestionId
    )

    if (index === -1) return

    requestAnimationFrame(() => onScrollToIndex(index))
  }, [currentQuestionId])


  const handleCloseResultDialog = useCallback(() => {
    setOpenResultDialog(false);
  }, []);

  const handleOpenResultDialog = useCallback(() => {
    setOpenResultDialog(true);
  }, []);

  const handleCloseLiveResultDialog = useCallback(() => {
    setLiveResultDialog(false);
  }, []);

  const handleOpenLiveResultDialog = useCallback(() => {
    setLiveResultDialog(true);
  }, []);

  const handleCloseConfirmDialog = useCallback(() => {
    setOpenConfirmDialog(false);
  }, []);

  const handleOpenConfirmDialog = useCallback(() => {
    setOpenConfirmDialog(true);
  }, []);

  // Leaves the exam screen: a student goes home, a guest goes back to the code screen.
  const exitExam = () => {
    if (isGuest) {
      allowLeaveRef.current = true;
      onGuestExit?.();
      return;
    }
    navigate(Routes.Auth.Home);
  };

  const handleExamEnd = () => {
    setQuestionList([]);
    handleCloseLiveResultDialog();
    handleCloseResultDialog();
    handleCloseInfoExamDialog();
    exitExam();
  };

  const handleDetailExamResult = () => {
    handleCloseLiveResultDialog();
    handleOpenResultDialog();
  };

  const questionStarList = useMemo(() => {
    return questionList.filter(q => q.isStar).map(q => q.id)
  }, [questionList])

  const handleNextStar = () => {
    const index = questionStarList.indexOf(currentQuestionId || 0)
    if (index === -1) return setCurrentQuestionId(questionStarList[0])

    const nextIndex = index + 1

    if (nextIndex < questionStarList.length) {
      setCurrentQuestionId(questionStarList[nextIndex])
    }
  }

  const handlePrevStar = () => {
    const index = questionStarList.indexOf(currentQuestionId || 0)
    if (index === -1) return setCurrentQuestionId(questionStarList[questionStarList.length - 1])

    const prevIndex = index - 1

    if (prevIndex >= 0) {
      setCurrentQuestionId(questionStarList[prevIndex])
    }
  }

  // isOutdated: a newer restart or another visit loads the exam itself; this answer then changes nothing on the screen.
  // Only the newest load is shown; leaving makes every load old.
  const loadCountRef = useRef(0);
  // timeout: for a load after which the student must get on, saved or not. Resolves true when the exam is loaded.
  const getQuestionExams = async (showErrorMessage: boolean = false, isOutdatedVisit?: () => boolean, timeout?: number): Promise<boolean> => {
    if (!examCode || (isGuest ? !getGuestSession() : !academyDomain || !userId)) return false;
    const load = ++loadCountRef.current;
    const isOutdated = () => load !== loadCountRef.current || !!isOutdatedVisit?.();

    setEnding(false);
    // A new look at the exam: a restart made while the screen was away sent no event, so the next end is a new one.
    isTerminatingRef.current = false;
    setNotFoundExam(false);
    setLoadingWithoutOverlay(true);
    setIsLoadingQuestions(true);
    const nowTime = getServerNow();
    let isLate = false;

    try {
      const backupKey = recoverKeyRef.current;
      const res = await loadPastDelivery(() => (timeout ? getQuestionExam(examCode, { timeout }) : getQuestionExam(examCode)), async () => !!backupKey && !!(await getDataStorage(backupKey)));
      if (isOutdated()) {
        isLate = true;
        return false;
      }
      const data = res.data?.data;
      const isCompleted = data?.isLate
        ? data?.lateStatus === ExamStatus.Completed
        : data?.status === ExamStatus.Completed;

      const examData = data
      if (guest && data?.studentExamSessionId) rememberGuestAttempt(guest.token, data.studentExamSessionId);

      setExam(examData);

      if (isCompleted) {
        handleStopAlarm()
        getCheckStatus()
        handleCloseAnswerSheet()
        handleCloseConfirmDialog()
        handleCloseFinishConfirmDialog()
        handleCloseLeaveDialog()
        handleCloseInfoExamDialog()
        setLoadingWithoutOverlay(false);
        setLoading(false);
        setIsLoadingQuestions(false);
        return true;
      }

      const questionGroupsResponse: QuestionGroupResponse[] = data?.questionGroups || [];
      const questions = mapQuestionGroups(questionGroupsResponse);

      setQuestionList(questions);
      setQuestionListMapped(questionGroupsResponse);
      setEndExam(!!data?.finishTime && data?.finishTime !== DATE_TIME_MIN_VALUE);
      return true;
    } catch (err) {
      if (isOutdated()) {
        isLate = true;
        return false;
      }
      // No answer within the limit: the error's own text is not translated.
      const isTimeout = (err as { code?: string })?.code === 'ECONNABORTED';
      (firstLoadRef.current || showErrorMessage) &&
        toast.error(isTimeout ? t("check_network_and_try_again") : getErrorMessage(t, err));
      setNotFoundExam(true);
      trackError(err, {
        resourceType: ActivityResource.Exam,
        triggeredAt: new Date(nowTime).toISOString(),
        resourceId: exam?.id,
        metaData: {
          examCode: exam?.code || '',
          examId: exam?.examId,
          examSession: exam?.id,
          studentExamSessionId: String(exam?.studentExamSessionId || ''),
        }
      })
      logError(err, {
        action: 'GET_QUESTION_EXAM',
        examCode
      })
      return false;
    } finally {
      if (!isLate) {
        setLoadingWithoutOverlay(false);
        setLoading(false);
        setIsLoadingQuestions(false);
        if (firstLoadRef.current) firstLoadRef.current = false;
      }
    }
  };

  const getCheckStatus = useCallback(() => {
    setEnding(true);
    setExam((state) => !state ? state : ({
      ...state,
      lateStatus: state.isLate ? ExamStatus.Completed : state.lateStatus,
      status: !state.isLate ? ExamStatus.Completed : state.status,
    }));
  }, []);

  const handleExamEnded = useCallback(() => {
    // A guest never opens the student result dialogs (results/status routes are 403): see the effect below.
    if (isGuest) return;
    currentScreen() === Routes.Auth.DoExam && isEnding && handleOpenLiveResultDialog()
  }, [examCode, isEnding, onExamEnded, isGuest]);


  // Set right after useExamSolving below; read at call time.
  const recoverKeyRef = useRef<string | undefined>(undefined);
  const flushAllAnswersRef = useRef<(popQuizWaitMs?: number) => Promise<boolean>>(() => Promise.resolve(true));
  const settleQuietRefusalRef = useRef<() => void>(() => {});
  const showFinishRefusalRef = useRef<(isExamOver: boolean) => void>(() => {});
  const isFinishingRef = useRef(false);
  // Set right after useExamSolving below; read at call time.
  const isScreenLeftRef = useRef<() => boolean>(() => false);
  const isRejoiningRef = useRef<() => boolean>(() => false);
  /** A teacher end event is being handled (its flush is still running): a duplicate must not run it again. */
  const isTerminatingRef = useRef(false);
  const examCodeRef = useRef(examCode);
  examCodeRef.current = examCode;
  // One terminate per attempt: another exam, or a restart, opens the way again.
  useEffect(() => {
    isTerminatingRef.current = false;
  }, [examCode]);
  const handleFinishExam = useCallback(async () => {
    if (!isAllQuestionsAnswered(questionList)) {
      return;
    }
    // Restarted: it would finish the new, empty attempt.
    if (isRejoiningRef.current()) return;
    const isPopQuiz = exam?.examType === ExamType.PopQuiz;
    // A second tap while the first waits for the save must not send Finish twice.
    if (isPopQuiz && isFinishingRef.current) return;
    isFinishingRef.current = isPopQuiz;
    const nowTime = getServerNow();
    let isFinished = false;
    setLoadingWithoutOverlay(true);
    handleCloseAnswerSheet();
    handleCloseFinishConfirmDialog();
    handleCloseLeaveDialog();
    try {
      // Answers made offline go first (bounded): finish must not close the attempt before they are saved.
      // A pop quiz refuses every answer after Finish: it finishes only once the last answer is saved.
      if (isPopQuiz) {
        const isSaved = await flushAllAnswersRef.current(POP_QUIZ_WAIT_MS);
        // The wait can be long: this tap must not finish a quiz that ended or was restarted (a new attempt) meanwhile.
        const isSameAttempt = !guestEndedRef.current && examRef.current?.studentExamSessionId === exam?.studentExamSessionId;
        if (!isSameAttempt || !isSaved) {
          if (isSameAttempt) {
            toast.error(t("pop_quiz_answer_not_saved"));
            settleQuietRefusalRef.current();
          }
          setLoadingWithoutOverlay(false);
          return;
        }
      } else {
        await flushAllAnswersRef.current();
        // The flush found the attempt deleted: the guest is already on its way to the result, and finish would close
        // the previous attempt instead.
        if (isGuest && guestEndedRef.current) {
          setLoadingWithoutOverlay(false);
          return;
        }
      }
      // Restarted during the wait.
      if (isRejoiningRef.current()) {
        setLoadingWithoutOverlay(false);
        return;
      }
      await (isPopQuiz ? finishExam(examCode, guest, { timeout: POP_QUIZ_WAIT_MS }) : finishExam(examCode, guest));
      isFinished = true;
      // A removal reported while finish was on its way: the exam already ended on the screen, no second success path.
      if (isGuest && guestEndedRef.current) {
        setLoadingWithoutOverlay(false);
        return;
      }
      handleStopAlarm()
      toast.success(t("finish_exam_successful"));
      setEndExam(true);
      // A late attempt doesn't wait for the class, nor does a guest in a pop quiz (they may retake it while it runs,
      // as on the web). A guest in a live exam waits on the hang-on dialog like a
      // signed-in student until the teacher ends it (TerminateExam) or time runs out; a guest with no live
      // channel (Study Space) would never hear the teacher, so it goes to the guest result right away.
      ((exam && exam.isLate) || (isGuest && (!pusher || exam?.examType === ExamType.PopQuiz))) && getCheckStatus();
      track({
        action: ActivityAction.Submit,
        resourceType: ActivityResource.Exam,
        resourceId: String(exam?.id),
        triggeredAt: new Date(nowTime).toISOString(),
        metaData: {
          examCode: exam?.code || '',
          examId: exam?.examId,
          examSession: exam?.id,
          studentExamSessionId: String(exam?.studentExamSessionId || ''),

        }
      })
    } catch (error: any) {
      // Guest: 420 means the server already closed the attempt (time ran out / exam ended),
      // so it is over and the guest goes to the guest result instead of staying on the exam.
      if (isGuest && error?.response?.status === GUEST_ATTEMPT_CLOSED_STATUS) {
        handleStopAlarm()
        setEndExam(true);
        getCheckStatus();
        handleCloseFinishConfirmDialog()
        setLoadingWithoutOverlay(false);
        return;
      }
      trackError(error, {
        resourceType: ActivityResource.Exam,
        triggeredAt: new Date(nowTime).toISOString(),
        resourceId: String(exam?.id),
        metaData: {
          action: Object.keys(ActivityAction.Submit),
          examCode: exam?.code || '',
          examId: exam?.examId,
          examSession: exam?.id,
          studentExamSessionId: String(exam?.studentExamSessionId || ''),
        }
      })
      logError(error, {
        action: 'FINISH_EXAM',
        examCode,
        studentExamSessionId: exam?.studentExamSessionId
      })
      toast.error(getErrorMessage(t, error));
      // Last: only the newest message stays on the screen, and the open exam shows that Finish failed.
      settleQuietRefusalRef.current();
      setEndExam(false);
    } finally {
      isFinishingRef.current = false;
      // After the message of Finish: only the newest one stays on the screen, also when the result takes its place.
      showFinishRefusalRef.current(!isFinished);
    }
    handleCloseFinishConfirmDialog()
    setLoadingWithoutOverlay(false);
  }, [examCode, exam, questionList, getCheckStatus, isGuest, guest, pusher]);

  const handlePauseAndResumeExam = async (status: ExamStatus) => {
    if (!exam) return;
    let nowTime = getServerNow();
    setLoading(true);
    try {
      await flushPendingAnswers();
      nowTime = getServerNow();
      const currentExam = examRef.current || exam;

      const req: PauseOrResumeExamRequest = {
        status,
        rowVersion: currentExam.rowVersion,
        pauseTime: nowTime
      };

      const res = await pauseAndResumeWithConflictRetry(
        req,
        (retryReq) => pauseAndResumeExamApi(currentExam?.code || examCode || '', retryReq),
        async () => {
          const freshRes = await getQuestionExam(currentExam?.code || examCode || '');
          return freshRes.data?.data?.rowVersion;
        }
      );

      const data = res.data;
      const isCompleted = data?.status === ExamStatus.Completed;

      setExam((prev) => {
        if (!prev) return undefined;
        return {
          ...prev,
          lateStatus: data?.status,
          totalPausedTime: data?.totalPausedTime,
          duration: data?.duration,
          startTimeSession: data?.startTime,
          lastPausedAt: data?.lastPausedAt,
          lastResumedAt: data?.lastResumedAt,
          rowVersion: data?.rowVersion || prev.rowVersion
        };
      });

      if (isCompleted) {
        handleStopAlarm()
        getCheckStatus()
        handleCloseAnswerSheet()
        handleCloseConfirmDialog()
        handleCloseFinishConfirmDialog()
        handleCloseLeaveDialog()
        handleCloseInfoExamDialog()
        setLoading(false);
        return;
      }
      track({
        action: status === ExamStatus.Paused ? ActivityAction.Pause : ActivityAction.Resume,
        resourceType: ActivityResource.Exam,
        resourceId: String(exam.id),
        triggeredAt: new Date(nowTime).toISOString(),
        metaData: {
          examCode: exam.code || '',
          examId: exam?.examId,
          examSession: exam?.id,
          studentExamSessionId: String(exam.studentExamSessionId || ''),
        }
      })
      toast.info(t(status === ExamStatus.Paused ? "exam_has_been_paused" : "exam_has_been_resumed"));
    } catch (error: any) {
      trackError(error, {
        resourceType: ActivityResource.Exam,
        triggeredAt: new Date(nowTime).toISOString(),
        resourceId: exam?.id,
        metaData: {
          action: status === ExamStatus.Paused ? Object.keys(ActivityAction.Pause) : Object.keys(ActivityAction.Resume),
          examCode: exam?.code || '',
          examId: exam?.examId,
          examSession: exam?.id,
          studentExamSessionId: String(exam?.studentExamSessionId || ''),
        }
      })

      logError(error, {
        action: 'PAUSE_OR_RESUME_EXAM',
        examCode,
        studentExamSessionId: exam?.studentExamSessionId
      })
      toast.error(getErrorMessage(t, error));
    } finally {
      setLoading(false);
    }
  };

  const [showResumeDialog, setShowResumeDialog] = useState(false);

  const handleInteractionWhilePaused = useCallback(() => {
    if (exam?.isLate && exam?.lateStatus === ExamStatus.Paused) {
      setShowResumeDialog(true);
    }
  }, [exam?.isLate, exam?.lateStatus]);

  const handleConfirmResume = useCallback(async () => {
    setShowResumeDialog(false);
    await handlePauseAndResumeExam(ExamStatus.InProgress);
  }, [handlePauseAndResumeExam]);

  const handleCancelResume = useCallback(() => {
    setShowResumeDialog(false);
  }, []);

  useEffect(() => {
    if (!exam?.id) return
    crashlytics().setAttributes({
      examId: String(exam.id),
      examCode: exam.code || '',
      studentExamSessionId: String(exam.studentExamSessionId || ''),
    })

    const nowTime = getServerNow();

    track({
      action: ActivityAction.Start,
      resourceType: ActivityResource.Exam,
      resourceId: String(exam.id),
      triggeredAt: new Date(nowTime).toISOString(),
      metaData: {
        examCode: exam.code || '',
        examId: exam?.examId,
        examSession: exam?.id,
        studentExamSessionId: String(exam.studentExamSessionId || ''),
      }
    })

  }, [exam?.id])

  useEffect(() => {
    if (questionList.length > 0 && (!currentQuestionId || !questionList.some(q => q.id === currentQuestionId))) {
      const noAnswer = questionList.find(i => !isQuestionAnswered(i));
      setCurrentQuestionId(noAnswer?.id || questionList[0].id);
    }
  }, [questionList, currentQuestionId]);

  const handleRestartExam = async () => {
    const codeToRestart = exam?.code || examCode || '';
    // Restart is student-only (the guest token gets 403).
    if (!codeToRestart || isGuest) return;
    isTerminatingRef.current = false;

    setLoading(true);
    const nowTime = getServerNow();

    try {
      track({
        action: ActivityAction.Restart,
        resourceType: ActivityResource.Exam,
        resourceId: String(exam?.id),
        triggeredAt: new Date(nowTime).toISOString(),
        metaData: {
          examCode: exam?.code || '',
          examId: exam?.examId,
          examSession: exam?.id,
          studentExamSessionId: String(exam?.studentExamSessionId || ''),
        }
      })

      await restartExamApi(codeToRestart, false);
      await handleClearStorage();
      handleClear();
      await getQuestionExams();
      await handleGetInfoExam();
      toast.info(t("exam_has_been_restarted"));
    } catch (error) {
      trackError(error, {
        resourceType: ActivityResource.Exam,
        triggeredAt: new Date(nowTime).toISOString(),
        resourceId: exam?.id,
        metaData: {
          action: Object.keys(ActivityAction.Restart),
          examCode: exam?.code || '',
          examId: exam?.examId,
          examSession: exam?.id,
          studentExamSessionId: String(exam?.studentExamSessionId || ''),
        }
      })
      toast.error(getErrorMessage(t, error));
    }
    setLoading(false);
  };

  // An own-timer (late) attempt doesn't follow the live part's end / pause (self-paced sessions), but it takes
  // the extra time like every unfinished attempt. Decide on the attempt, not on the payload's `selfPaced`.
  // The handlers are rebuilt on every render (examHandlersRef), so `exam` is current here.
  const isOwnTimerAttempt = () => !followsLiveTimer(exam);

  const handleTeacherAddDurationExam = (data: any) => {
    const duration = readExtraDuration(data);
    if (!duration) return;
    setExam((state?: ExamSessionResponse) =>
      state ? { ...state, duration } : undefined
    );
  };

  const restartEventCount = useRef(0);
  const restartOverlayRef = useRef(0);
  const handleTeacherRestartExam = async (data: any) => {
    if (!data) return;
    const isStillOnExam = trackVisit();
    const eventNumber = ++restartEventCount.current;

    const item = JSON.parse(data);
    isTerminatingRef.current = false;
    // Now: an answer waiting or tapped during the join would go into the new attempt.
    setRejoining(true);
    // The overlay blocks taps meanwhile; only the newest restart event (or leaving the screen) turns it off.
    // Not while the screen is away: it would cover another screen.
    if (isStillOnExam()) {
      restartOverlayRef.current = eventNumber;
      setLoading(true);
    }
    try {
      await handleClearStorage();
      // Left meanwhile, or restarted once more: that visit or event loads the exam itself.
      const isOutdated = () => !isStillOnExam() || eventNumber !== restartEventCount.current;
      const join = () => apiJoinExam(item?.code, true, { timeout: REJOIN_TIMEOUT_MS });
      try {
        try {
          await join();
        } catch (error) {
          if (isOutdated()) return;
          // A closed code or another refusal stays the same. Joining twice is harmless: the server keeps the first one's attempt.
          if (isCodeClosedError(error) || isPermanentRefusal(getHttpStatus(error))) throw error;
          // A timeout waited long enough.
          if ((error as { code?: string })?.code !== 'ECONNABORTED') await new Promise(resolve => setTimeout(resolve, rejoinDelay()));
          if (isOutdated()) return;
          await join();
        }
      } catch (error: any) {
        if (isOutdated()) return;
        // Not in the new attempt: the old sheet must take no more answers, and opening the exam again joins it.
        await handleClearStorage();
        handleCloseLiveResultDialog();
        // Before the toast: stopping the alarm dismisses whatever toast is showing
        handleStopAlarm();
        exitExam();
        // No answer from the server: the error's own text is not translated.
        toast.error(error?.response ? getErrorMessage(t, error) : t("check_network_and_try_again"));
        return;
      }
      if (isOutdated()) return;
      handleClear()
      // Not loaded: its own message and the not-found view, with its way back, are shown.
      if (!(await getQuestionExams(false, isOutdated, ANSWER_REQUEST_TIMEOUT_MS)) || isOutdated()) return;
      toast.info(t("exam_has_been_restarted"));
    } finally {
      if (restartOverlayRef.current === eventNumber) {
        restartOverlayRef.current = 0;
        // An outdated load of ours skipped its own reset, and no newer load of this screen runs once this restart ended.
        setLoading(false);
        setLoadingWithoutOverlay(false);
        setIsLoadingQuestions(false);
      }
    }
  };

  const handleTeacherPauseResumeExam = async (data: any) => {
    if (!data || isOwnTimerAttempt()) return;

    const item = JSON.parse(data);
    if (isOutdatedPauseEvent(examRef.current, item)) return;
    // The server refuses only answers stamped after the pause: send the waiting ones (stamped before it) before the screen changes.
    if (item.status === ExamStatus.Paused || item.lateStatus === ExamStatus.Paused) {
      await flushPendingAnswers().catch(() => {});
      // A resume may have arrived during the flush: the newer event wins.
      if (isOutdatedPauseEvent(examRef.current, item)) return;
    }
    // Now, not at the next render: the next event and handleServerReportedPause compare with it.
    if (examRef.current) examRef.current = { ...examRef.current, ...item };
    toast.info(t(item.status === ExamStatus.Paused ? "exam_has_been_paused" : "exam_has_been_resumed"));

    setExam((state?: ExamSessionResponse) =>
      state ? { ...state, ...item } : undefined
    );
  };

  // The screen is a tab that stays mounted: an answer may come after the student left (and came back), or opened
  // another exam. Each stay on an exam is a visit; 0 while away.
  const visitRef = useRef(0);
  const visitCountRef = useRef(0);
  const isCheckingEndedRef = useRef(false);
  const endedCheckRetryRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useFocusEffect(
    useCallback(() => {
      visitRef.current = ++visitCountRef.current;
      // A check of the last visit may still hang: it must not block this one's.
      isCheckingEndedRef.current = false;
      return () => {
        visitRef.current = 0;
        clearTimeout(endedCheckRetryRef.current);
        // Left during a join: the overlay must not stay on another screen. (The focus cleanup below resets the question-load flag itself.)
        if (restartOverlayRef.current) {
          restartOverlayRef.current = 0;
          setLoading(false);
          setLoadingWithoutOverlay(false);
        }
      };
    }, [examCode])
  );
  const trackVisit = () => {
    const visit = visitRef.current;
    return () => visit > 0 && visit === visitRef.current;
  };

  // byOwnStatus: the attempt's own status already said it is over (checkExamEnded); a live end event must not end an own-timer attempt
  const handleTeacherFinishExam = async (data?: any, byOwnStatus = false) => {
    const isStillOnExam = trackVisit();
    if (data?.isDelete) {
      handleCloseLiveResultDialog();
      setEnding(true)
      toast.info(t("exam_has_been_cancelled"));

      exitExam();
    } else {
      if (isEnding || isTerminatingRef.current || (!byOwnStatus && isOwnTimerAttempt())) return;
      isTerminatingRef.current = true;
      handleStopAlarm()
      // The last answers must reach the server before the result is read.
      await flushPendingAnswers().catch(() => {});

      try {
        setLoading(true);
        const res = await getQuestionExam(examCode, { timeout: ANSWER_REQUEST_TIMEOUT_MS });
        if (!isStillOnExam()) return;
        const examData = res.data?.data;
        if (examData) {
          setExam(examData);
          const questionGroupsResponse: QuestionGroupResponse[] = examData?.questionGroups || [];
          const responseQuestions: QuestionResponse[] = questionGroupsResponse.reduce(
            (acc: QuestionResponse[], item: QuestionGroupResponse) => {
              return acc.concat(item.questions);
            }, []
          );

          const questions = responseQuestions.map((i, index) => {
            const hasValidTime =
              i.answerTime &&
              i.answerTime !== DATE_MIN_VALUE &&
              i.answerTime !== DATE_TIME_MIN_VALUE &&
              !String(i.answerTime).startsWith('0001-01-01');
            const parsedTime = hasValidTime ? moment.utc(i.answerTime).valueOf() : 0;
            const answerTime = parsedTime > 0 ? parsedTime : 0;
            const duration = answerTime > 0 ? Math.max(1000, Math.round(i.duration || 0)) : 0;
            return {
              ...i,
              questionIndex: index,
              answerTime: duration > 0 && answerTime > 0 ? answerTime : 0,
              duration: duration > 0 && answerTime > 0 ? duration : 0,
            };
          });

          setQuestionList(questions);
          setQuestionListMapped(questionGroupsResponse);
        }
      } catch (error) {
        console.error("Sync exam failed", error);
      } finally {
        // isTerminatingRef stays set: the attempt ended once; a restart or another exam resets it.
        setLoading(false);
        if (isStillOnExam()) {
          getCheckStatus();
          handleCloseAnswerSheet()
          handleCloseConfirmDialog()
          handleCloseFinishConfirmDialog()
          handleCloseLeaveDialog()
          handleCloseInfoExamDialog()
        }
      }
    }
  };

  // The teacher may have ended the exam while the app was offline or in the background: that event is lost.
  const checkExamEnded = async (isRetry = false) => {
    if (isCheckingEndedRef.current || isEnding) return;
    const isStillOnExam = trackVisit();
    clearTimeout(endedCheckRetryRef.current);
    isCheckingEndedRef.current = true;
    try {
      const data = (await getQuestionExam(examCode)).data?.data;
      const status = data?.isLate ? data.lateStatus : data?.status;
      if (status === ExamStatus.Completed && isStillOnExam()) await handleTeacherFinishExam(undefined, true);
    } catch {
      // Often the network is only just back: ask once more, then wait for the next reconnect.
      if (!isRetry && isStillOnExam())
        endedCheckRetryRef.current = setTimeout(() => checkExamEndedRef.current(true), ENDED_CHECK_RETRY_MS);
    } finally {
      if (isStillOnExam()) isCheckingEndedRef.current = false;
    }
  };
  const checkExamEndedRef = useRef(checkExamEnded);
  checkExamEndedRef.current = checkExamEnded;
  useOnReconnect(() => checkExamEnded(), !!exam && !isEnding);

  // The teacher force-finished some attempts from the session list: end this one only if it is among them.
  const handleStudentAttemptsFinished = (data?: any) => {
    const payload = parsePusherPayload<{ studentExamSessionIds?: unknown; StudentExamSessionIds?: unknown }>(data);
    const ids = payload?.studentExamSessionIds ?? payload?.StudentExamSessionIds;
    const ownId = Number(exam?.studentExamSessionId);
    if (!Array.isArray(ids) || !ownId || !ids.some(id => Number(id) === ownId)) return;
    // Force finish targets own-timer attempts, so skip the live-only guard.
    handleTeacherFinishExam(undefined, true);
  };

  const handleUpdateQuestionList = (questions: Question[]) => {
    setQuestionList(questions);
  };

  const handleExamLastAnswerTime = (answerTime: string) => {
    confirmedAnswersRef.current += 1;
    setExam((state?: ExamSessionResponse) => {
      if (!state) return undefined;
      return { ...state, lastAnswerTime: answerTime };
    });
  };

  // A send got 423 (paused) while this screen still shows the exam running: the device was offline when the teacher
  // paused and missed the event. Take the pause from the server, so the screen shows it and the teacher's resume
  // event (useExamSolving's resume edge) resends the answers that are waiting.
  const pauseSyncRef = useRef(false);
  const handleServerReportedPause = useCallback(async () => {
    const current = examRef.current;
    if (pauseSyncRef.current || !current || current.status === ExamStatus.Paused) return;
    pauseSyncRef.current = true;
    const resumedAtBefore = current.lastResumedAt;
    const codeBefore = examCode;
    try {
      const server: ExamSessionResponse | undefined = (await getQuestionExam(examCode)).data?.data;
      if (isScreenLeftRef.current() || examCodeRef.current !== codeBefore) return;
      if (server?.status !== ExamStatus.Paused || examRef.current?.lastResumedAt !== resumedAtBefore) return;
      setExam(state => applyServerPause(state, server, resumedAtBefore));
      toast.info(t("exam_has_been_paused"));
    } catch {
      // Unknown state: the 423 retry and the resume event still deliver the answers.
    } finally {
      pauseSyncRef.current = false;
    }
  }, [examCode]);

  // Guest: the teacher deleted this attempt. Nothing more can be saved or finished (no /finish): go to the result of the
  // previous attempt, once, and without the leave prompt.
  const handleGuestAttemptRemoved = () => {
    if (!isGuest || guestEndedRef.current) return;
    guestEndedRef.current = true;
    allowLeaveRef.current = true;
    toast.error(t("guest_attempt_removed"));
    onGuestExamEnded?.();
  };

  const { recoverKey, setRejoining, isRejoining, hasPendingAnswers, updateQuestionAnswer, updateQuestionStar, updateQuestionConfidence, handleResetExamSolving, handleClearStorage, flushPendingAnswers, flushAllAnswers, settleQuietRefusal, showFinishRefusal, serverTimeLock, setScreenLeft, isScreenLeft } = useExamSolving({
    examId: exam?.id,
    exam,
    examCode: examCode,
    updateExam: setExam,
    questionList,
    isEnding,
    updateQuestionList: handleUpdateQuestionList,
    updateExamLastTimeAnswer: handleExamLastAnswerTime,
    handleExamEnded: handleExamEnded,
    handleNextQuestion,
    isGuest,
    guestSession: guest,
    guestBackupScope: guest?.backupScope,
    guestAcademy: guest ? { domain: guest.domain, isLearningSpace: guest.isLearningSpace } : undefined,
    onExamPaused: handleServerReportedPause,
    onAttemptRemoved: handleGuestAttemptRemoved,
    onQuestionsChanged: () => reloadQuestionsQuietly(),
    // The refusal toast already tells the student: the reload itself says nothing.
    onAnswersRefused: () => reloadQuestionsQuietly(false),
    // The unsent answers are the refused sheet itself: they go back onto the new list, which the screen then resends.
    reloadKeepingAnswers: keep => reloadQuestionsOnce(false, keep)
  });
  flushAllAnswersRef.current = flushAllAnswers;
  settleQuietRefusalRef.current = settleQuietRefusal;
  showFinishRefusalRef.current = showFinishRefusal;
  recoverKeyRef.current = recoverKey;
  isScreenLeftRef.current = isScreenLeft;
  isRejoiningRef.current = isRejoining;
  // The focus cleanup was made at an earlier render: it flushes with the newest send functions.
  const flushPendingRef = useRef(flushPendingAnswers);
  flushPendingRef.current = flushPendingAnswers;

  // The teacher changed the questions while the student answers: take the new list without the loading flags,
  // and never leave the exam on an error (answers stay on screen). The end of the attempt is left to the existing end handling.
  const quietReloadRef = useRef(false);
  const rerunReloadRef = useRef(false);
  // Whether the rerun announces the new list (a teacher change asked for it).
  const rerunAnnounceRef = useRef(false);
  // Counts the answers the server confirmed: one confirmed while a list is on its way makes that list stale.
  const confirmedAnswersRef = useRef(0);
  // keep: the list shown is keep(new list), the refused sheet's answers put back on it; that sheet is the pending
  // answer, so it does not hold the reload back (keep returns nothing when a newer answer exists). Resolves true when the
  // list was put on the screen.
  const reloadQuestionsOnce = async (announce: boolean, keep?: (questions: Question[]) => Question[] | undefined): Promise<boolean> => {
    const confirmedBefore = confirmedAnswersRef.current;
    const codeBefore = examCode;
    try {
      // Later reloads wait for this one, so it must end.
      const server = (await getQuestionExam(examCode, { timeout: ANSWER_REQUEST_TIMEOUT_MS })).data?.data;
      // The screen was left, or shows another exam, while the list was on its way.
      if (isScreenLeftRef.current() || examCodeRef.current !== codeBefore) return false;
      const isCompleted = server?.isLate ? server?.lateStatus === ExamStatus.Completed : server?.status === ExamStatus.Completed;
      const groups: QuestionGroupResponse[] = server?.questionGroups || [];
      if (!server || isCompleted || !groups.length) return false;
      // An answer made meanwhile is newer than this list: the next answer response asks again.
      if (!keep && hasPendingAnswers(server.lastAnswerTime)) return false;
      if (confirmedAnswersRef.current !== confirmedBefore) return false;
      // No time guard: after a send of only deleted questions the server keeps its older LastAnswerTime, so the local
      // time may be newer with nothing waiting. A newer answer is already covered by the two checks above.
      const reloaded = mapQuestionGroups(groups);
      // keep gives nothing when the refused sheet is no longer the newest answer: that newer one reloads itself.
      const shown = keep ? keep(reloaded) : reloaded;
      if (!shown) return false;
      setQuestionList(shown);
      setQuestionListMapped(groups);
      setExam((state?: ExamSessionResponse) => state ? {
        ...state,
        runningTime: server.runningTime,
        totalAnsweredTime: server.totalAnsweredTime,
        totalPausedTime: server.totalPausedTime,
        lastAnswerTime: server.lastAnswerTime,
        rowVersion: server.rowVersion || state.rowVersion
      } : state);
      if (announce) toast.info(t("exam_questions_updated"));
      return true;
    } catch {
      // Unknown state: the screen keeps what it has; the next answer response asks again.
      return false;
    }
  };
  const reloadQuestionsQuietly = async (announce = true) => {
    // A change reported during a reload: one more reload follows it.
    if (quietReloadRef.current) {
      rerunReloadRef.current = true;
      rerunAnnounceRef.current = rerunAnnounceRef.current || announce;
      return;
    }
    quietReloadRef.current = true;
    try {
      let announcesThisRun = announce;
      do {
        rerunReloadRef.current = false;
        rerunAnnounceRef.current = false;
        await reloadQuestionsOnce(announcesThisRun);
        announcesThisRun = rerunAnnounceRef.current;
      } while (rerunReloadRef.current);
    } finally {
      quietReloadRef.current = false;
    }
  };

  // Guest: once the attempt is over, send what is pending and show the guest result (once).
  useEffect(() => {
    if (!isGuest || !isEnding || guestEndedRef.current) return;
    guestEndedRef.current = true;
    allowLeaveRef.current = true;
    flushPendingAnswers()
      .catch(() => { })
      .finally(() => onGuestExamEnded?.());
  }, [isGuest, isEnding]);

  const examHandlersRef = useRef<{ [event: string]: (data: any) => void }>({})

  examHandlersRef.current = {
    [ExamEvent.AddExtraDuration]: handleTeacherAddDurationExam,
    [ExamEvent.TerminateExam]: (data: any) => handleTeacherFinishExam(data),
    [ExamEvent.PauseResumeExam]: handleTeacherPauseResumeExam,
    [ExamEvent.RestartExam]: handleTeacherRestartExam,
    [ExamEvent.StudentAttemptsFinished]: handleStudentAttemptsFinished
  }

  const handleListenerEvent = async () => {
    try {
      if (!pusher || !exam?.code || !academyDomain) return;

      channelName.current = `${EXAM_CHANNEL}-${exam.code}-${academyDomain.trim().toUpperCase()}`;

      channel.current = await subscribeChannel(
        pusher,
        channelName.current,
        () => Object.entries(examHandlersRef.current).map(([eventName, handler]) => ({ eventName, handler }))
      );

    } catch (err) {
      console.error("Pusher subscription failed", err);
    }
  };

  const handleClear = () => {
    setLoading(false)
    setLoadingWithoutOverlay(false)
    setIsLoadingQuestions(true)
    handleCloseLiveResultDialog()
    handleCloseResultDialog()
    handleCloseLeaveDialog()
    handleCloseFinishConfirmDialog()
    handleCloseConfirmDialog()
    handleCloseAnswerSheet()
    handleResetExamSolving()
    triggerOfflineSync()
    setQuestionList([])
    setQuestionListMapped([])
    handleCloseInfoExamDialog()
    setEnding(false)
    setEndExam(undefined)
    setNotFoundExam(undefined)
    setCurrentQuestionId(undefined)
    setExam(undefined)
    setExamSession(undefined)
    firstLoadRef.current = true
    scrollViewRef.current?.scrollToOffset({
      offset: 0,
      animated: true
    })
  }

  useEffect(() => {
    const unsubscribe = navigation?.addListener('beforeRemove', (e) => {
      // A guest leaving on purpose (result, solve it later, cancelled exam) is not asked again.
      // An ended guest session (token revoked/expired) is moved to the code screen without asking.
      if (allowLeaveRef.current || (isGuest && !getGuestSession())) return;

      // Leaving sets the loading flag too: it must not hold the app back then.
      if (isLoadingQuestions && visitRef.current) {
        e.preventDefault();
        return;
      }

      if (exam?.status !== ExamStatus.InProgress) return;

      e.preventDefault();
      Alert.alert(
        t('warning'),
        t('are_you_sure_you_want_to_quit_yours_changes_may_not_be_saved'),
        [
          { text: t('cancel'), style: 'cancel', onPress: () => { } },
          {
            text: t('leave'),
            style: 'destructive',
            onPress: async () => {
              await flushPendingAnswers();
              navigation.dispatch(e.data.action);
            }
          }
        ]
      );
    });

    return unsubscribe;
  }, [navigation, exam?.status, isLoadingQuestions, t, flushPendingAnswers, isGuest]);

  // Only while this screen is shown: the tab stays mounted, with the loading flag set.
  useFocusEffect(
    useCallback(() => {
      if (!isLoadingQuestions) return;
      const onBackPress = () => true;
      const sub = BackHandler.addEventListener('hardwareBackPress', onBackPress);
      return () => sub.remove();
    }, [isLoadingQuestions])
  );

  const cleanupPusher = () => {
    if (!academyDomain || !userId || !pusher) return

    if (channelName.current) {
      unsubscribeChannelSafe(pusher, channelName.current)
    }

    channel.current = undefined;
    channelName.current = undefined;
  };

  useFocusEffect(
    useCallback(() => {
      if (!exam?.code || !pusher || !academyDomain) return;

      let isActive = true;

      const initPusher = async () => {
        if (!isActive) return;
        await handleListenerEvent();
      };

      initPusher();

      return () => {
        isActive = false;
        cleanupPusher()
      }
    }, [exam?.code, academyDomain, pusher])
  );

  useFocusEffect(
    useCallback(() => {
      setScreenLeft(false);
      if (!examCode || (isGuest ? !getGuestSession() : !academyDomain || !userId)) return;
      getQuestionExams();
      handleGetInfoExam();
      firstLoadRef.current = false;

      scrollViewRef.current?.scrollToOffset({
        offset: 0,
        animated: true
      })

      return () => {
        // Leaving the screen: a response still on its way must not act on the next screen; the answers waiting for
        // their paced send (of every exam) go now, before the reset drops their timer.
        setScreenLeft(true)
        loadCountRef.current += 1
        flushPendingRef.current().catch(() => {})
        handleClear()
      };
    }, [examCode, academyDomain, userId, reqTime, canLoadExam])
  );


  const convertHHMMSStoSeconds = (timeString?: string): number | undefined => {
    if (!timeString) return undefined;
    const [hours, minutes, seconds] = timeString.split(':').map(Number);
    return hours * 3600 + minutes * 60 + (seconds || 0);
  };

  const remainTime = useCountDownTimer({
    ...exam,
    startTime: exam?.isLate ? exam.startTimeSession : exam?.startTime,
    status: exam?.isLate ? exam.lateStatus : exam?.status,
    duration: convertHHMMSStoSeconds(exam?.duration),
    // A guest can't call the status route (403): it ends on its own clock and the guest result waits for the result.
    isCheckStatus: !isGuest,
    onFinish: getCheckStatus
  });

  const isAllQuestionsAnswered = (
    questionList: Question[]
  ): boolean => {
    if (!questionList?.length) return false
    return questionList.every(isQuestionAnswered);
  }

  const handleSolveItLater = useCallback(async () => {
    setOpenUnsolvedLeaveDialog(false)
    if (exam && !isAttemptPaused(exam)) {
      try {
        await flushPendingAnswers();
        const nowTime = getServerNow()
        const currentExam = examRef.current || exam;
        await pauseAndResumeWithConflictRetry(
          {
            status: ExamStatus.Paused,
            rowVersion: currentExam.rowVersion,
            pauseTime: nowTime
          },
          (req) => pauseAndResumeExamApi(currentExam.code || examCode || '', req),
          async () => {
            const freshRes = await getQuestionExam(currentExam.code || examCode || '');
            return freshRes.data?.data?.rowVersion;
          }
        );
      } catch (err) {
        // ignore
      }
    }
    exitExam()
  }, [exam, examCode, flushPendingAnswers, isGuest, onGuestExit])

  const handleConfirmLeave = useCallback(async () => {
    setOpenLeaveDialog(false);
    if (!isAllQuestionsAnswered(questionList)) {
      scrollToFirstUnansweredQuestion();
      return;
    }
    await handleFinishExam();
  }, [handleFinishExam, isAllQuestionsAnswered, questionList, scrollToFirstUnansweredQuestion]);


  const remainTimeString = useMemo(() => {
    return formatMinutesToTime((remainTime || 0) / 60);
  }, [remainTime, t]);

  const totalTimeString = useMemo(() => {
    if (!exam?.duration) return "";

    const times = exam.duration.split(":");
    return `${+times[0] * 60 + +times[1]}${t("minutes")}`;

  }, [exam?.duration, t]);

  const page = questionList.length

  return {
    serverTimeLock,
    t,
    page,
    isGuest,
    exam,
    isEnding,
    examCode,
    endExam,
    openLeaveDialog,
    handleOpenLeaveDialog,
    handleCloseLeaveDialog,
    openUnsolvedLeaveDialog,
    handleOpenUnsolvedLeaveDialog,
    handleCloseUnsolvedLeaveDialog,
    handleSolveItLater,
    questionStarList,
    handleNextStar,
    handlePrevStar,
    questionListMapped,
    openResultDialog,
    questionList,
    isNotFoundExam,
    remainTimeString,
    remainTime,
    totalTimeString,
    handleConfirmLeave,
    hasPendingAnswers,
    updateQuestionAnswer,
    updateQuestionStar,
    updateQuestionConfidence,
    handleFinishExam,
    getCheckStatus,
    handleRestartExam,
    isOpenConfirmDialog,
    handleCloseConfirmDialog,
    handleOpenConfirmDialog,
    handlePauseAndResumeExam,
    handleCloseResultDialog,
    handleOpenResultDialog,
    currentQuestionId,
    examSession,
    openInfoExamDialog,
    handleOpenInfoExamDialog,
    handleCloseInfoExamDialog,
    handleOpenFinishConfirmDialog,
    handleCloseFinishConfirmDialog,
    openConfirmFinishDialog,
    openAnswerSheet,
    handleOpenAnswerSheet,
    handleCloseAnswerSheet,
    isAllQuestionsAnswered,
    scrollViewRef,
    questionRefs,
    scrollToQuestion,
    scrollToFirstUnansweredQuestion,
    liveResultDialog,
    handleExamEnd,
    handleDetailExamResult,
    handleCloseLiveResultDialog,
    handleOpenLiveResultDialog,
    isLoading: isLoading || isLoadingWithoutOverlay,
    isLoadingWithoutOverlay,
    isLoadingQuestions,
    showResumeDialog,
    handleInteractionWhilePaused,
    handleConfirmResume,
    handleCancelResume
  };
};

export default useExam;