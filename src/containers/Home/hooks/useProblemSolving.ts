import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiJoinExam, getCheckInLessonsApi, getExamInfoApi } from "../apiClients/index";
import { getReceivedPopQuizzesApi } from "@/services/api/examService";
import { EVENT_DELETED_MEMBER, ExamStatus } from "../configs/constants";
import { InfoLesson, ScheduleResponse, ScheduleSortBy, ScheduleStatus, ScheduleStatusRequest, ScheduleType } from "../configs/type";
import { getScheduleCountApi, getSchedulesApi, updateScheduleStatusApi } from "../apiClients/scheduleService";
import useAuthStore from "@/store/useAuthStore";
import { useTranslation } from "react-i18next";
import moment from "moment";
import { navigate } from "@/navigators/NavigationHelpers";
import { checkIsParent, getErrorMessage, timeSpanToLocalMoment, toast } from "@/utils/helpers";
import { errorSummary } from "@/utils/helpers/errorSummary";
import { canOpenReceivedPopQuiz } from "@/containers/PopQuiz/helpers";
import { ExamEvent } from "@/utils/enums/exam";
import { PusherChannel } from "@pusher/pusher-websocket-react-native";
import { EXAM_CHANNEL, EXAM_STUDENT_CHANNEL } from "@/utils/constants";
import { Routes } from "@/navigators/RouteName";
import { InfoExamSessionByCode, Textbook } from "@/utils/types";
import { INVALID_CODE_FORMAT } from "@/utils/constants";
import { useFocusEffect } from "@react-navigation/native";
import { startTextbook } from "@/containers/Textbook/apiClients/textbookService";
import { AlarmType, OrderBy } from "@/utils/enums";
import useAlarm from "@/layouts/hooks/useAlarm";
import { ScrollView } from "react-native";
import { classifyProbe, joinFromLobby, LobbyProbe } from "../configs/helpers";

const START_EXAM_GRACE_MS = 1500;

const useProblemSolving = () => {
  const user = useAuthStore(state => state.user)
  const parentViewMode = useAuthStore(state => state.parentViewMode)
  const academy = useAuthStore(state => state.selectedAcademy)
  const isDemoMode = useAuthStore(state => state.isDemoMode)
  const setLoading = useAuthStore(state => state.setLoading)
  const setLoadingWithoutOverlay = useAuthStore(state => state.setLoadingWithoutOverlay)
  const pusher = useAuthStore(state => state.pusher)
  const subscribeChannel = useAuthStore(state => state.subscribeChannel)
  const unsubscribeChannelSafe = useAuthStore(state => state.unsubscribeChannelSafe)

  const [open, setOpen] = useState<boolean>(false);
  const [openSchedule, setOpenSchedule] = useState<boolean>(false);
  const [codeExam, setCodeExam] = useState<string>("");
  const [isCheckTeacherStart, setIsCheckTeacherStart] =
    useState<boolean>(false);
  const { t } = useTranslation();
  const userId = user?.id
  const channel = useRef<PusherChannel>(null);
  const channelName = useRef<string>(null)
  const studentChannel = useRef<PusherChannel>(null);
  // Set once the lobby is being left for the exam, so start-exam and the member_removed fallback do not both join and navigate
  const leavingLobbyRef = useRef(false);
  // Bumped when the lobby is left or a new code is entered: a handler still waiting on an old lobby stops
  const lobbyGenRef = useRef(0);
  // The member_removed fallback's join while it runs: start-exam waits for it before leaving, so the two joins don't overlap
  const fallbackJoinRef = useRef<Promise<unknown> | undefined>(undefined);
  const studentChannelName = useRef<string>(null);
  const isBelongAcademy = !!user && user.academyDomain && !user.isLearningSpace;
  const [openConfirmDialog, setOpenConfirmDialog] = useState<boolean>(false);
  const [openExamHistoryDialog, setOpenExamHistoryDialog] = useState<boolean>(false);
  const [examSession, setExamSession] = useState<InfoExamSessionByCode>();
  const [schedules, setSchedules] = useState<ScheduleResponse[]>();
  const [selectedDate, setSelectedDate] = useState<{
    startDate: string;
    endDate: string;
    currentDate: string;
    isTotalMonth: boolean;
  }>({
    startDate: moment().startOf("M").startOf("D").toISOString(),
    endDate: moment().endOf("M").endOf("D").toISOString(),
    currentDate: moment().toISOString(),
    isTotalMonth: false
  });
  const [scheduleCount, setScheduleCount] = useState<{
    totalSchedules: number;
    totalCompletedSchedules: number;
  }>();
  const [infoLesson, setInfoLesson] = useState<InfoLesson>({
    totalCheckedInLessons: 0,
    totalLessons: 0
  });
  const [isOpenTextbookResult, setOpenTextbookResult] = useState(false)
  const [selectedTextbook, setSelectedTextbook] = useState<Textbook>()
  const [isOpenAudioGuide, setOpenAudioGuide] =
    useState<boolean>(false);
  const { alarmClockProps: { panelProps: { onStart } } } = useAlarm(false, [], false)
  const scrollRef = useRef<ScrollView>(null)
  const academyDomain = user?.academyDomain

  const [receivedPopQuiz, setReceivedPopQuiz] = useState<any>(null);
  const [receivedPopQuizzes, setReceivedPopQuizzes] = useState<any[]>([]);

  const fetchReceivedPopQuiz = async () => {
    try {
      const res = await getReceivedPopQuizzesApi();
      const received: any[] = Array.isArray(res.data) ? res.data : (res.data?.items || res.data || []);
      const isParent = checkIsParent();
      const items = received.filter((item) => canOpenReceivedPopQuiz(item, isParent));
      setReceivedPopQuizzes(items.slice(0, 3));

      const unfinishedItems = items.filter((i: any) => !i.isFinished);
      if (unfinishedItems.length > 0) {
        setReceivedPopQuiz(unfinishedItems[0]);
      } else {
        setReceivedPopQuiz(items.length > 0 ? items[0] : null);
      }
    } catch (err) {
      console.error('[Home] fetchReceivedPopQuiz error:', errorSummary(err));
    }
  };

  const handleOpenExamHistoryDialog = () => {
    setOpenExamHistoryDialog(true);
  }

  const handleCloseExamHistoryDialog = () => {
    setOpenExamHistoryDialog(false);
  }

  const handleOpenConfirmDialog = () => {
    setOpenConfirmDialog(true);
  }

  const handleCloseConfirmDialog = () => {
    setOpenConfirmDialog(false);
  }

  const handleGetInfoExam = async (code: string) => {
    try {
      setLoadingWithoutOverlay(true);
      const cleanCode = code.trim();
      const response = await getExamInfoApi(cleanCode);
      if (response.data?.code && response.data.code !== cleanCode) {
        throw new Error(INVALID_CODE_FORMAT);
      }
      const data = response.data?.data || response.data;
      if (data?.isPopQuiz || data?.examType === 1) {
        setOpen(false);
        navigate(Routes.Auth.PopQuizIntro as any, { code: cleanCode });
        return;
      }
      setExamSession(response.data);
      setOpen(false)
      handleOpenConfirmDialog();
    } catch (error: any) {
      if (error?.message === INVALID_CODE_FORMAT) {
        toast.error(t("invalid_code_format"));
      } else {
        toast.error(getErrorMessage(t, error));
      }
    } finally {
      setLoadingWithoutOverlay(false);
    }
  };


  const handleToggleSchedule = () => {
    setOpenSchedule(prev => {
      if (prev) {
        getScheduleList()
      }
      return !prev
    }
    )
  }

  const handleSelectDate = ({
    startDate,
    endDate,
    currentDate,
    isTotalMonth = false
  }: {
    startDate: string;
    endDate: string;
    currentDate: string;
    isTotalMonth?: boolean;
  }) => {
    setSelectedDate({ startDate, endDate, currentDate, isTotalMonth });
  };

  const handleOpenTextbookResult = (textbook?: Textbook) => {
    if (textbook) setSelectedTextbook(textbook)
    setOpenTextbookResult(true)
  }

  const handleCloseTextbookResult = () => {
    setOpenTextbookResult(false)
  }

  const handleOpenAudioGuide = () => {
    handleCloseTextbookResult()
    setOpenAudioGuide(true)
  }
  const handleCloseAudioGuide = () => {
    setOpenAudioGuide(false)
  }

  const openCloseModal = (bool?: boolean) => {
    lobbyGenRef.current++;
    setCodeExam("");
    setOpen(bool !== undefined ? bool : prev => !prev);
    setIsCheckTeacherStart(false);
  };

  const callApiCheckExam = async (code: string) => {
    if (isDemoMode) {
      toast.demoBlocked();
      return;
    }

    lobbyGenRef.current++;
    leavingLobbyRef.current = false;
    try {
      const res = await apiJoinExam(code);
      let status = res.data?.data?.status;
      const lateStatus = res.data?.data?.lateStatus;
      if (!status) status = lateStatus;

      if (res.data?.data?.isPopQuiz || res.data?.data?.examType === 1) {
        setOpen(false);
        navigate(Routes.Auth.PopQuizIntro as any, { code });
        return;
      }

      if (status === ExamStatus.Pending) {
        setIsCheckTeacherStart(true);
      } else {
        navigate(Routes.Auth.DoExam, { examCode: code });
      }
    } catch (error: any) {
      console.log({ error });
      toast.error(getErrorMessage(t, error));
    }
  };

  const handleCodeExam = async (code: string, callback?: Function) => {
    setLoadingWithoutOverlay(true)
    try {
      await callApiCheckExam(code);
      callback && callback()
    } catch (error: any) {
      toast.error(getErrorMessage(t, error));
    }
    setLoadingWithoutOverlay(false)
  };

  const handleTeacherKickStudent = () => {
    toast.error(t("you_has_been_kicked_out"));
    openCloseModal();
  };

  const handleTeacherStartExam = async (data: any) => {
    if (data?.selfPaced) {
      // A self-paced open starts no timer for the lobby: join again so this student's own timer starts, then enter
      if (leavingLobbyRef.current) return;
      leavingLobbyRef.current = true;
      const code = codeExam;
      const lobbyGen = lobbyGenRef.current;
      try {
        await joinFromLobby(() => apiJoinExam(code));
        if (lobbyGen !== lobbyGenRef.current) return;
        openCloseModal(false);
        navigate(Routes.Auth.DoExam, { examCode: code });
      } catch (error: any) {
        if (lobbyGen !== lobbyGenRef.current) return;
        toast.error(getErrorMessage(t, error));
        setIsCheckTeacherStart(false);
      }
      return;
    }
    if (data.Status !== ExamStatus.Pending) {
      if (leavingLobbyRef.current) return;
      leavingLobbyRef.current = true;
    }
    openCloseModal(false)
    if (data.Status === ExamStatus.Pending) {
      setIsCheckTeacherStart(true);
      return;
    }
    const code = codeExam;
    const lobbyGen = lobbyGenRef.current;
    // The fallback may still be joining: leave after it, so the exam page does not race it
    await fallbackJoinRef.current?.catch(() => {});
    if (lobbyGen !== lobbyGenRef.current) return;
    if (data.Status === ExamStatus.InProgress) {
      navigate(Routes.Auth.DoExam, { examCode: code });
    } else if (data.Status === ExamStatus.Completed) {
      navigate(Routes.Auth.ExamResult, { examCode: code });
    }
  };

  const handleMemberRemoved = async (member: any) => {
    const isCheckTeacherOut =
      member?.id && member?.info && member.info.isTeacher;
    if (!isCheckTeacherOut) return;
    // The teacher's page leaves right after starting or opening the exam, and Pusher may deliver that before start-exam:
    // ask the server where the exam stands before giving up the wait
    // Give start-exam a moment first: when it comes, it leads
    const code = codeExam;
    const lobbyGen = lobbyGenRef.current;
    await new Promise(resolve => setTimeout(resolve, START_EXAM_GRACE_MS));
    if (leavingLobbyRef.current || lobbyGen !== lobbyGenRef.current) return;
    const join = apiJoinExam(code);
    fallbackJoinRef.current = join;
    let probe: LobbyProbe;
    try {
      const data = (await join as any).data?.data;
      probe = { ok: true, status: data?.status || data?.lateStatus, isLate: data?.isLate };
    } catch (error) {
      probe = { ok: false, error };
    } finally {
      if (fallbackJoinRef.current === join) fallbackJoinRef.current = undefined;
    }
    if (lobbyGen !== lobbyGenRef.current) return;
    const outcome = classifyProbe(probe);
    // Still waiting (the teacher is back in the channel, or the reply was not a refusal): keep waiting
    if (outcome === "wait") return;
    if (outcome === "enter") {
      if (leavingLobbyRef.current) return;
      leavingLobbyRef.current = true;
      openCloseModal(false);
      navigate(Routes.Auth.DoExam, { examCode: code });
      return;
    }
    toast.warning(t("the_teacher_has_closed_or_deleted_the_exam"));
    setIsCheckTeacherStart(false);
  };

  const cleanupPusher = () => {
    if (!academyDomain || !userId || !pusher) return
    if (studentChannelName.current) {
      unsubscribeChannelSafe(pusher, studentChannelName.current)
    }
    if (channelName.current) {
      unsubscribeChannelSafe(pusher, channelName.current)
    }
  };

  const handleGetScheduleCount = async () => {
    try {
      const { data } = await getScheduleCountApi({
        startDate: moment().startOf("D").toISOString(),
        endDate: moment().endOf("D").toISOString()
      });
      setScheduleCount(data);
    } catch (error: any) {
      toast.error(getErrorMessage(t, error));
    }
  };

  // Leaving the screen ends any lobby wait still pending
  useEffect(() => () => {
    lobbyGenRef.current++;
  }, []);

  useEffect(() => {
    handleGetScheduleCount();
  }, [user?.id, user?.academyDomain, user?.isLearningSpace]);

  const examHandlersRef = useRef<{ [event: string]: (data: any) => void }>({})
  const studentHandlersRef = useRef<{ [event: string]: (data: any) => void }>({})

  examHandlersRef.current = {
    [ExamEvent.StartExam]: handleTeacherStartExam,
    [EVENT_DELETED_MEMBER]: handleMemberRemoved,
  }
  studentHandlersRef.current = {
    [ExamEvent.TeacherKickOutStudent]: handleTeacherKickStudent,
  }

  const handleListenerEvent = async () => {
    try {
      if (!codeExam || !isCheckTeacherStart || !academyDomain || !userId || !pusher) return

      channelName.current = `${EXAM_CHANNEL}-${codeExam}-${academyDomain.trim().toUpperCase()}`
      studentChannelName.current = EXAM_STUDENT_CHANNEL
        .replace('{examCode}', `${codeExam}-${academyDomain.trim().toUpperCase()}`)
        .replace('{studentId}', userId.toString())

      channel.current = await subscribeChannel(
        pusher,
        channelName.current,
        () => Object.entries(examHandlersRef.current).map(([eventName, handler]) => ({ eventName, handler }))
      )

      studentChannel.current = await subscribeChannel(
        pusher,
        studentChannelName.current,
        () => Object.entries(studentHandlersRef.current).map(([eventName, handler]) => ({ eventName, handler }))
      )
    } catch (err) {
      console.error('Pusher subscription failed', err)
    }
  }

  const handleStartAudio = async (textbook: Textbook, skipPreAlarm?: boolean) => {
    onStart(AlarmType.Subject, textbook.limitedTimeInMinutes, textbook.subject as any, skipPreAlarm)
  }

  const handleStartTextbook = async (enable: boolean, textbook: Textbook, skipPreAlarm?: boolean) => {
    try {
      setLoadingWithoutOverlay(true)
      await startTextbook(textbook.id)
      if (enable && !textbook.isMock)
        await handleStartAudio(textbook, skipPreAlarm)
      handleCloseAudioGuide()
    } catch (error) {
      toast.error(getErrorMessage(t, error));
    }
    finally {
      navigate(Routes.Auth.DoTextbook, { textbookId: selectedTextbook?.id, restart: true })
      setLoadingWithoutOverlay(false)
    }
  }

  const handleStartTextbookFromGuideModal = (enable: boolean, skipPreAlarm?: boolean) => {
    if (!selectedTextbook) return
    handleStartTextbook(enable, selectedTextbook, skipPreAlarm)
  }

  useFocusEffect(
    useCallback(() => {
      getScheduleList();
      scrollRef.current?.scrollTo({ y: 0, animated: true })
      fetchReceivedPopQuiz()
      return () => {
        setSelectedTextbook(undefined)
        handleCloseTextbookResult()
        setOpen(false)
        handleCloseExamHistoryDialog()
      };
    }, [user?.academyDomain, user?.isLearningSpace, parentViewMode?.linkId])
  );

  useEffect(() => {
    let isStart = true;

    const initPusher = async () => {
      if (!isStart) return;
      await handleListenerEvent();
    };

    initPusher()

    return () => {
      isStart = false;
      cleanupPusher()
    };
  }, [
    pusher,
    codeExam,
    isCheckTeacherStart,
    userId,
    academyDomain,
  ]);

  const handleUpdateAttendance = (data: string) => {
    const item = JSON.parse(data);
    if (!item) return;
    setInfoLesson((state) => ({
      totalCheckedInLessons: state.totalCheckedInLessons + (item.status === 0 ? 0 : item.status !== 1 ? 1 : -1),
      totalLessons: state.totalLessons
    }));
  };

  const getScheduleList = async (isLoading = true) => {
    if (!user?.academyDomain && !user?.isLearningSpace) {
      setSchedules([])
      return
    }

    isLoading && setLoading(true)
    try {
      const { data } = await getSchedulesApi({
        currentPage: 1,
        pageSize: 3,
        sortColumnDirection: OrderBy.DESC,
        sortColumnName: ScheduleSortBy.CreatedAt,
        startDate: moment()
          .startOf("day")
          .utc()
          .toISOString(),
        endDate: moment()
          .endOf("day")
          .utc()
          .toISOString(),
      });

      const { items = [] } = data;
      setSchedules(items);
    } catch (error) {
      setSchedules([]);
      toast.error(getErrorMessage(t, error));
    }
    setLoading(false)
  };

  const handleCheckInLesson = async (schedule: ScheduleResponse) => {
    if (!schedule?.lessonId) return;
    setLoadingWithoutOverlay(true)
    try {
      await getCheckInLessonsApi(schedule?.lessonId);
      await getScheduleList();
      toast.success(t("check_in_lesson_successfully"));
    } catch (error: any) {
      toast.error(getErrorMessage(t, error));
    }
    setLoadingWithoutOverlay(false)
  };

  const handleUpdateScheduleStatus = async (schedule: ScheduleResponse) => {
    if (schedule.type !== ScheduleType.Personal || !schedule.id) return;
    setLoadingWithoutOverlay(true)
    const endTime = timeSpanToLocalMoment(schedule.endTime, schedule.date);
    const now = moment();
    try {
      const status =
        schedule.status == ScheduleStatus.Completed
          ? ScheduleStatusRequest.Default
          : ScheduleStatusRequest.Completed;
      await updateScheduleStatusApi(schedule.id, status);
      setSchedules((schedules) =>
        schedules?.map((s) =>
          s.id === schedule.id
            ? {
              ...s,
              status:
                status === ScheduleStatusRequest.Default
                  ? endTime?.isBefore(now)
                    ? ScheduleStatus.Missed
                    : ScheduleStatus.Default
                  : ScheduleStatus.Completed
            }
            : s
        )
      );
      handleGetScheduleCount();
    } catch (error: any) {
      toast.error(getErrorMessage(t, error));
    }
    setLoadingWithoutOverlay(false)
  };


  const selectedSchedule = useMemo(() => {
    if (!schedules?.length) return undefined;

    const now = moment();

    return schedules
      .filter((i) => {
        const start = timeSpanToLocalMoment(i.startTime, i.date);
        const end = timeSpanToLocalMoment(i.endTime, i.date);

        return (
          start?.isSame(now, 'day') &&
          now.isSameOrBefore(end)
        );
      })
      .sort((a, b) =>
        timeSpanToLocalMoment(a.startTime, a.date)!.valueOf() -
        timeSpanToLocalMoment(b.startTime, b.date)!.valueOf()
      )[0];

  }, [schedules]);

  const enableCheckSchedule = selectedSchedule?.type === ScheduleType.Personal || selectedSchedule?.status === ScheduleStatus.Default

  const handleCheckSchedule = () => {
    if (!enableCheckSchedule) return
    if (selectedSchedule?.type === ScheduleType.Personal) {
      handleUpdateScheduleStatus(selectedSchedule)
    } else {
      handleCheckInLesson(selectedSchedule)
    }
  }



  return {
    t,
    open,
    user,
    scrollRef,
    openCloseModal,
    handleCodeExam,
    codeExam,
    schedules,
    selectedDate,
    handleSelectDate,
    setCodeExam,
    handleGetInfoExam,
    handleToggleSchedule,
    openSchedule,
    isCheckTeacherStart,
    selectedTextbook,
    isOpenAudioGuide,
    openConfirmDialog,
    examSession,
    getScheduleList,
    openExamHistoryDialog,
    handleOpenExamHistoryDialog,
    handleCloseExamHistoryDialog,
    selectedSchedule,
    enableCheckSchedule,
    handleCheckSchedule,
    handleCloseConfirmDialog,
    handleOpenAudioGuide,
    handleCloseAudioGuide,
    isOpenTextbookResult,
    handleCloseTextbookResult,
    handleOpenTextbookResult,
    academyInfo: { academy, scheduleInfo: scheduleCount, infoLesson },
    isBelongAcademy,
    handleGetScheduleCount,
    handleUpdateAttendance,
    handleStartTextbookFromGuideModal,
    receivedPopQuiz,
    receivedPopQuizzes
  };
};

export default useProblemSolving;
