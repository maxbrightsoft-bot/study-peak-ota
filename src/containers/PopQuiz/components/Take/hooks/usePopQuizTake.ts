import { useTranslation } from 'react-i18next';
import { getExamByIdApi, getRecentPopQuizzesApi, updatePopQuizAnswersApi } from '@/services/api/popQuizApi';
import { ExamEvent, QuestionAnswerType, ExamStatus } from '@/utils/enums/exam';
import useAuthStore from '@/store/useAuthStore';
import { useNavigation, useRoute, useIsFocused } from '@react-navigation/native';
import { useEffect, useState, useRef } from 'react';
import { getErrorMessage, toast } from '@/utils/helpers';
import { Routes } from '@/navigators/RouteName';
import { apiJoinExam, finishExam, getQuestionExam } from '@/containers/DoExam/apiClients';
import useServerTime from '@/hooks/useServerTime';
import { DATE_TIME_MIN_VALUE } from '@/utils/constants';
import { buildPopQuizSheet, isSameTextAnswer, restampRefused } from '../popQuizSheet';
import usePopQuizBackup, { POP_QUIZ_REQUEST_TIMEOUT_MS } from './usePopQuizBackup';

const usePopQuizTake = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const isFocused = useIsFocused();
  const { t } = useTranslation();
  const { getServerNow } = useServerTime();

  const code = route.params?.code;
  const [currentQuizId, setCurrentQuizId] = useState<number | undefined>(route.params?.quizId);
  const currentQuizIdRef = useRef(currentQuizId);
  currentQuizIdRef.current = currentQuizId;
  /** The quiz in front, if this screen is. */
  const openCodeRef = useRef<string | undefined>(undefined);
  openCodeRef.current = isFocused ? code : undefined;
  useEffect(() => () => {
    openCodeRef.current = undefined;
  }, []);
  const isAway = () => openCodeRef.current !== code;

  // Changes when the student leaves, or the quiz is loaded again.
  const visitRef = useRef(0);
  /** Call it when work starts: tells later whether the student is still on that same visit. */
  const trackVisit = () => {
    const visit = visitRef.current;
    return () => visitRef.current === visit;
  };
  const routeRestartAt = route.params?.restartAt;
  const [studentExamSessionId, setStudentExamSessionId] = useState<number | undefined>(route.params?.studentExamSessionId);
  const studentExamSessionIdRef = useRef(studentExamSessionId);
  studentExamSessionIdRef.current = studentExamSessionId;
  
  const pusher = useAuthStore(state => state.pusher);
  const subscribeChannel = useAuthStore(state => state.subscribeChannel);
  const unsubscribeChannelSafe = useAuthStore(state => state.unsubscribeChannelSafe);
  const selectedAcademy = useAuthStore((state: any) => state.selectedAcademy);
  const user = useAuthStore(state => state.user);
  const academyDomain = (selectedAcademy?.domain || user?.academyDomain || '').trim().toUpperCase();

  const [loading, setLoading] = useState(true);
  const [nextLoading, setNextLoading] = useState(false);
  const [questions, setQuestions] = useState<any[]>([]);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number[]>>({});
  const [textAnswers, setTextAnswers] = useState<Record<number, string[]>>({});
  // Mirror the two states above: two quick taps must both count.
  const answersRef = useRef<Record<number, number[]>>({});
  const textAnswersRef = useRef<Record<number, string[]>>({});
  const [elapsedTime, setElapsedTime] = useState(0);
  const [sessionStartTime, setSessionStartTime] = useState<number>(0);
  const [initialRunningTime, setInitialRunningTime] = useState<number>(0);
  const [questionStartTime, setQuestionStartTime] = useState<number>(0);
  const [restartSeq, setRestartSeq] = useState(0);
  const [rowVersion, setRowVersion] = useState<string>('');

  const [quizInfo, setQuizInfo] = useState<any>(null);
  const [isEditingMode, setIsEditingMode] = useState(false);
  const [editAnswers, setEditAnswers] = useState<number[]>([]);
  const [editTextAnswers, setEditTextAnswers] = useState<string[]>([]);
  const [saveLoading, setSaveLoading] = useState(false);

  const { getUnsent, getRefused, saveTap, send, deliver, flush, recover, discard } = usePopQuizBackup({ code, isFocused });

  const showAnswers = (next: Record<number, number[]>) => {
    answersRef.current = next;
    setAnswers(next);
  };

  const showTextAnswers = (next: Record<number, string[]>) => {
    textAnswersRef.current = next;
    setTextAnswers(next);
  };

  /** All the answers, with the given question answered now. */
  const buildSheet = (questionId: number) => {
    const now = getServerNow();
    const refused = getRefused();
    return buildPopQuizSheet({
      questions,
      previous: getUnsent() ?? (refused && restampRefused(refused, questions, now)),
      questionId,
      selected: answersRef.current[questionId] || [],
      textual: textAnswersRef.current[questionId] || [],
      timing: { now, questionStartTime, sessionStartTime, initialRunningTime },
      studentExamSessionId: studentExamSessionIdRef.current,
    });
  };

  const backUpTap = (questionId: number) => {
    if (!code) return;
    const sheet = buildSheet(questionId);
    // The server can't take an empty sheet. The last answer stays: it may be the only one made in time.
    if (sheet.questions.some(q => q.answerTime > 0)) saveTap(sheet);
  };

  const changeSelected = (question: any, update: (current: number[]) => number[]) => {
    const current = answersRef.current[question.id] || [];
    const next = update(current);
    if (JSON.stringify(next) === JSON.stringify(current)) return;
    showAnswers({ ...answersRef.current, [question.id]: next });
    backUpTap(question.id);
  };

  /** The latest typed boxes (not the last render's), undefined before the student typed. */
  const getTextAnswers = (questionId: number): string[] | undefined => textAnswersRef.current[questionId];

  const changeTextual = (question: any, update: (current: string[]) => string[]) => {
    const current = textAnswersRef.current[question.id]
      || Array.from({ length: question.numberOfAnswers || 1 }, () => '');
    const next = update(current);
    if (next.length === current.length && next.every((answer, index) => isSameTextAnswer(answer, current[index]))) return;
    showTextAnswers({ ...textAnswersRef.current, [question.id]: next });
    backUpTap(question.id);
  };

  /** Sends the unsent answers with the time they were made (Next may be tapped much later, e.g. offline). */
  const sendCurrent = async (question: any) => {
    let sheet = getUnsent();
    if (!sheet) {
      sheet = buildSheet(question.id);
      await saveTap(sheet);
    }
    const res = await send(sheet);
    // An in-time answer is taken after the end too: the teacher's end may have been missed while offline.
    const quizStatus = res.data?.data?.status;
    const isQuizEnded = quizStatus === ExamStatus.Completed || quizStatus === 'Completed';
    return { res, sheet, isQuizEnded };
  };

  /**
   * After an invalid-request refusal: the server's saved answers, times and running time become the base of the
   * next sheet. The answers on screen are kept, so the next tap sends them again.
   */
  const resyncWithServer = async () => {
    if (!code) return;
    try {
      const res = await getQuestionExam(code);
      const data = res.data?.data || res.data;
      const serverQuestions: any[] = data?.questionGroups?.flatMap((qg: any) => qg.questions) || [];
      setQuestions(prev => prev.map(q => {
        const saved = serverQuestions.find(item => item.id === q.id);
        return saved
          ? { ...q, duration: saved.duration, answerTime: saved.answerTime, selectedAnswers: saved.selectedAnswers, textualAnswers: saved.textualAnswers, isUnsent: false }
          : q;
      }));
      const now = getServerNow();
      setInitialRunningTime(Math.max(initialRunningTime + now - sessionStartTime, data?.runningTime || 0));
      setSessionStartTime(now);
      if (data?.rowVersion) setRowVersion(data.rowVersion);
    } catch (err) {
      if (__DEV__) console.warn('[PopQuiz] Failed to reload the saved answers', err);
    }
  };

  /** Null unless the quiz is finished (or already was): otherwise there may be no result yet. */
  const finishQuiz = async (): Promise<{ studentExamSessionId?: number } | null> => {
    try {
      const res = await finishExam(code, undefined, { timeout: POP_QUIZ_REQUEST_TIMEOUT_MS });
      return {
        studentExamSessionId: res.data?.data?.studentExamSessionId || res.data?.studentExamSessionId || studentExamSessionIdRef.current,
      };
    } catch (err: any) {
      // 420: the quiz is already finished. Any other failure: stay, the screen shows the error.
      if (err?.response?.status !== 420) return null;
      console.warn('[PopQuiz] finishExam error (navigating to result anyway):', err.response.data);
      return { studentExamSessionId: studentExamSessionIdRef.current };
    }
  };

  useEffect(() => {
    if (questions.length > 0 && currentQuestionIndex < questions.length) {
      const q = questions[currentQuestionIndex];
      setEditAnswers(q.correctAnswers || []);
      setEditTextAnswers(q.correctTextualAnswers || ['']);
    }
  }, [currentQuestionIndex, questions, isEditingMode]);

  useEffect(() => {
    if (!isFocused || !code) return;
    const timer = setInterval(() => {
      setElapsedTime(prev => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [code, isFocused]);

  useEffect(() => {
    if (questions.length > 0) {
      setQuestionStartTime(getServerNow());
    }
  }, [currentQuestionIndex, questions.length]);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  useEffect(() => {
    if (!isFocused || !pusher || !code) return;

    const resolvedDomain = (academyDomain || quizInfo?.academy?.domain || quizInfo?.academyDomain || '').trim().toUpperCase();
    const channelName = resolvedDomain
      ? `presence-exam-channel-${code}-${resolvedDomain}`
      : `presence-exam-channel-${code}`;
    let isMounted = true;
    let didSubscribe = false;

    const setupPusher = async () => {
      try {
        const handlers = [
          {
            eventName: ExamEvent.RestartExam,
            handler: async () => {
              if (!isMounted) return;
              try {
                const res = await apiJoinExam(code, true);
                const nextStudentExamSessionId = res.data?.data?.studentExamSessionId
                  || res.data?.studentExamSessionId
                  || res.data?.data?.id
                  || res.data?.id;
                await discard();
                toast.info(t('exam_has_been_restarted'));
                setStudentExamSessionId(nextStudentExamSessionId);
                setRestartSeq(prev => prev + 1);
              } catch (error: any) {
                console.error('Failed to restart pop quiz session', error?.response?.data || error);
                toast.error(error?.response?.data?.message || error?.message || t('failed_to_join_exam'));
              }
            }
          },
          {
            eventName: ExamEvent.TerminateExam,
            handler: async () => {
              if (!isMounted) return;
              toast.info(t('exam_has_been_finished_by_teacher'));
              await flush();
              // Not isMounted: this effect also runs again when the quiz info loads.
              if (openCodeRef.current !== code) return;
              navigation.navigate(Routes.Auth.PopQuizResult, {
                quizId: currentQuizIdRef.current || route.params?.quizId,
                code,
                studentExamSessionId: studentExamSessionIdRef.current,
                refreshAt: Date.now(),
              });
            }
          }
        ];
        await subscribeChannel(pusher, channelName, handlers);
        didSubscribe = true;

        if (!isMounted) {
          unsubscribeChannelSafe(pusher, channelName);
        }
      } catch (error) {
        console.error('Failed to subscribe to pusher', error);
      }
    };

    setupPusher();

    return () => {
      isMounted = false;
      if (didSubscribe) {
        unsubscribeChannelSafe(pusher, channelName);
      }
    };
  }, [pusher, code, academyDomain, isFocused, quizInfo?.academy?.domain, quizInfo?.academyDomain]);

  useEffect(() => {
    visitRef.current += 1;
    const isSameVisit = trackVisit();
    const fetchQuestions = async () => {
      if (!isFocused) return;
      try {
        setLoading(true);
        setNextLoading(false);
        setQuestions([]);
        showAnswers({});
        showTextAnswers({});
        setCurrentQuestionIndex(0);
        setElapsedTime(0);
        setSessionStartTime(0);
        setInitialRunningTime(0);
        setQuestionStartTime(0);
        setQuizInfo(null);
        setIsEditingMode(false);
        setEditAnswers([]);
        setEditTextAnswers([]);
        setSaveLoading(false);
        setStudentExamSessionId(route.params?.studentExamSessionId);
        setCurrentQuizId(route.params?.quizId);

        let loadedQuestions: any[] = [];
        let attemptId: number | undefined;
        let runningTimeVal = 0;
        let examIdToFetch = route.params?.quizId;
        let sessionStatusFromCode: any = undefined;

        if (code) {
          // Answers left unsent the last time go first: the server's times must not change after they are loaded.
          await deliver();
          if (!isSameVisit()) return;
          const res = await getQuestionExam(code);
          if (!isSameVisit()) return;
          const responseData = res.data?.data || res.data;
          loadedQuestions = responseData?.questionGroups?.flatMap((qg: any) => qg.questions) || [];
          runningTimeVal = responseData?.runningTime || 0;
          setRowVersion(responseData?.rowVersion || '');
          sessionStatusFromCode = responseData?.status;

          const activeSessionId = responseData?.studentExamSessionId || responseData?.id;
          attemptId = activeSessionId;
          if (activeSessionId) {
            setStudentExamSessionId(activeSessionId);
          }

          if (responseData?.examId) {
            examIdToFetch = responseData.examId;
            setCurrentQuizId(responseData.examId);
          } else if (responseData?.id) {
            examIdToFetch = responseData.id;
            setCurrentQuizId(responseData.id);
          }

          const hasFinished = responseData?.finishTime && !String(responseData.finishTime).startsWith(DATE_TIME_MIN_VALUE);
          const isSessionCompleted = responseData?.status === ExamStatus.Completed || responseData?.status === 'Completed';
          if ((loadedQuestions.length === 0 && hasFinished) || isSessionCompleted) {
             navigation.navigate(Routes.Auth.PopQuizResult, {
              quizId: examIdToFetch || route.params?.quizId,
              code,
              studentExamSessionId: activeSessionId || studentExamSessionId,
            });
            return;
          }
        }

        if (examIdToFetch) {
          try {
            const infoRes = await getExamByIdApi(examIdToFetch);
            if (!isSameVisit()) return;
            const infoData = infoRes.data?.data || infoRes.data;

            let resolvedStatus =
              route.params?.popQuizStatus ??
              sessionStatusFromCode ??
              infoData?.popQuizStatus ??
              infoData?.status;

            if (resolvedStatus === undefined || resolvedStatus === ExamStatus.Default) {
              try {
                const recentRes = await getRecentPopQuizzesApi(50);
                if (!isSameVisit()) return;
                const recentList = recentRes.data?.items || recentRes.data || [];
                const matched = recentList.find((q: any) => q.id === examIdToFetch || (code && q.code === code));
                if (matched?.popQuizStatus !== undefined) {
                  resolvedStatus = matched.popQuizStatus;
                }
              } catch (e) {
                // ignore
              }
            }

            setQuizInfo({
              ...infoData,
              popQuizStatus: resolvedStatus,
              status: resolvedStatus,
            });
            if (infoData?.id) {
              setCurrentQuizId(infoData.id);
            }
            if (!code) {
              loadedQuestions = infoData?.questionGroups?.flatMap((qg: any) => qg.questions) || [];
            }
          } catch (err) {
            console.warn('[PopQuiz] Failed to fetch exam info:', err);
          }
        }
        if (!isSameVisit()) return;

        const recovered = code ? await recover(attemptId) : null;
        if (!isSameVisit()) return;
        if (recovered) {
          runningTimeVal = Math.max(runningTimeVal, recovered.runningTime);
          loadedQuestions = loadedQuestions.map(q => {
            const unsent = recovered.questions.find(item => item.id === q.id && item.answerTime > 0);
            return unsent
              ? {
                  ...q,
                  ...unsent,
                  duration: Math.max(q.duration || 0, unsent.duration),
                  answerTime: new Date(unsent.answerTime).toISOString(),
                  isUnsent: !q.answerTime || new Date(q.answerTime).getTime() !== unsent.answerTime,
                }
              : q;
          });
        }

        setQuestions(loadedQuestions);
        setInitialRunningTime(runningTimeVal);
        setSessionStartTime(getServerNow());
        setQuestionStartTime(getServerNow());

        const initialAnswers: Record<number, number[]> = {};
        const initialTextAnswers: Record<number, string[]> = {};
        loadedQuestions.forEach((q: any) => {
          const isShort = [
            QuestionAnswerType.ShortAnswer,
            QuestionAnswerType.OrderMatters,
            QuestionAnswerType.OrderDoesNotMatters,
            QuestionAnswerType.SynonymProcessing
          ].includes(q.questionAnswerType);

          if (isShort) {
            if (q.textualAnswers && q.textualAnswers.length > 0) {
              initialTextAnswers[q.id] = q.textualAnswers;
            } else {
              const size = q.numberOfAnswers || q.correctTextualAnswers?.length || 1;
              initialTextAnswers[q.id] = Array.from({ length: size }, () => '');
            }
          } else {
            if (q.selectedAnswers && q.selectedAnswers.length > 0) {
              initialAnswers[q.id] = q.selectedAnswers;
            } else {
              initialAnswers[q.id] = [];
            }
          }
        });
        showAnswers(initialAnswers);
        showTextAnswers(initialTextAnswers);

        // Find the first unanswered question
        const firstUnansweredIndex = loadedQuestions.findIndex((q: any) => {
          const isShort = [
            QuestionAnswerType.ShortAnswer,
            QuestionAnswerType.OrderMatters,
            QuestionAnswerType.OrderDoesNotMatters,
            QuestionAnswerType.SynonymProcessing
          ].includes(q.questionAnswerType);

          if (isShort) {
            return !q.textualAnswers || q.textualAnswers.length === 0 || q.textualAnswers.every((ans: string) => !ans || ans.trim() === '');
          } else {
            return !q.selectedAnswers || q.selectedAnswers.length === 0;
          }
        });
        setCurrentQuestionIndex(firstUnansweredIndex !== -1 ? firstUnansweredIndex : 0);

        setElapsedTime(0);
      } catch (err) {
        if (!isSameVisit()) return;
        console.error('Failed to load questions', err);
        toast.error(t('failed_to_load_questions'));
        navigation.goBack();
      } finally {
        if (isSameVisit()) setLoading(false);
      }
    };

    fetchQuestions();
    return () => {
      visitRef.current += 1;
    };
  }, [code, route.params?.quizId, route.params?.studentExamSessionId, routeRestartAt, restartSeq, isFocused]);

  const handleSaveAnswers = async () => {
    const isPopQuizCompleted =
      quizInfo?.popQuizStatus === ExamStatus.Completed ||
      quizInfo?.popQuizStatus === 'Completed' ||
      quizInfo?.status === ExamStatus.Completed ||
      quizInfo?.status === 'Completed' ||
      route.params?.popQuizStatus === ExamStatus.Completed ||
      route.params?.popQuizStatus === 'Completed';

    if (isPopQuizCompleted) {
      toast.error(t('pop_quiz_status_completed') || '팝퀴즈가 이미 종료되었습니다.');
      setIsEditingMode(false);
      return;
    }

    const activeQuizId = quizInfo?.id || currentQuizId || route.params?.quizId;
    if (!activeQuizId) return;
    const currentQuestion = questions[currentQuestionIndex];
    if (!currentQuestion) return;

    const isShortAnswer = [
      QuestionAnswerType.ShortAnswer,
      QuestionAnswerType.OrderMatters,
      QuestionAnswerType.OrderDoesNotMatters,
      QuestionAnswerType.SynonymProcessing
    ].includes(currentQuestion.questionAnswerType);

    try {
      setSaveLoading(true);
      if (!isShortAnswer && editAnswers.length === 0) {
        toast.error(t('must_have_at_least_one_correct_answer'));
        return;
      }
      const isMultiple =
        currentQuestion.questionAnswerType === QuestionAnswerType.MultipleChoice ||
        currentQuestion.questionAnswerType === QuestionAnswerType.MultipleCorrectAnswers;
      const optionCount = currentQuestion.answerCount || currentQuestion.numberOfAnswers || 5;
      if (!isShortAnswer && isMultiple && editAnswers.length >= optionCount) {
        toast.error(t('cannot_select_all_answers'));
        return;
      }
      if (isShortAnswer && editTextAnswers.every(ans => !ans || ans.trim() === '')) {
        toast.error(t('must_have_at_least_one_correct_answer'));
        return;
      }

      const res = await updatePopQuizAnswersApi(Number(activeQuizId), {
        questionId: currentQuestion.id,
        questionAnswerType: currentQuestion.questionAnswerType,
        correctAnswers: isShortAnswer ? [] : editAnswers,
        correctTextualAnswers: isShortAnswer ? editTextAnswers : [],
      });

      const responseData = res.data;
      if (responseData?.status === 1 || res.status === 200 || res.status === 204) {
        toast.success(t('update_success'));
        setQuestions(prev => prev.map(q => {
          if (q.id === currentQuestion.id) {
            return {
              ...q,
              correctAnswers: isShortAnswer ? [] : editAnswers,
              correctTextualAnswers: isShortAnswer ? editTextAnswers : [],
            };
          }
          return q;
        }));
        setIsEditingMode(false);
      } else {
        toast.error(responseData?.message || t('action_failed'));
      }
    } catch (err: any) {
      console.error('Failed to update correct answer', err);
      toast.error(getErrorMessage(t, err));
    } finally {
      setSaveLoading(false);
    }
  };

  return {
    t,
    quizId: currentQuizId || route.params?.quizId,
    navigation,
    code,
    studentExamSessionId,
    loading,
    nextLoading,
    questions,
    currentQuestionIndex,
    answers,
    textAnswers,
    elapsedTime,
    formatTime,
    changeSelected,
    changeTextual,
    getTextAnswers,
    sendCurrent,
    resyncWithServer,
    finishQuiz,
    trackVisit,
    isAway,
    setNextLoading,
    setCurrentQuestionIndex,
    setQuestions,
    setSessionStartTime,
    setInitialRunningTime,
    setStudentExamSessionId,
    rowVersion,
    setRowVersion,
    user,
    quizInfo,
    isEditingMode,
    setIsEditingMode,
    editAnswers,
    setEditAnswers,
    editTextAnswers,
    setEditTextAnswers,
    saveLoading,
    handleSaveAnswers,
  }
}

export default usePopQuizTake 
