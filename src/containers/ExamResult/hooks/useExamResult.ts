import useAuthStore from "@/store/useAuthStore"
import { getErrorMessage, isValidTime, toast, utcToLocalTime } from "@/utils/helpers"
import { CategoryResponse, EffectSize, ExamResult, LongTimeSpendQuestion, NoteResponse, Question, QuestionData, TextbookResult, TimelyOrderQuestion } from "@/utils/types"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ExamStatus, ProblemKey } from "@/utils/enums"
import { captureRef } from 'react-native-view-shot'
import RNFS from 'react-native-fs';
import { useTranslation } from "react-i18next"
import useExamResultNote from "./useExamResultNote"
import useCreateQuestionDialog from "./useQADialog"
import { getChapterResultsApi, getChapterResultsCategoriesApi, getChapterResultsEffectSizeApi, getChapterResultsLongTimeSpendApi, getChapterResultsTimeOrderQuestionApi, getLatestSessionApi, getResults, getResultsBundle, getResultsCategories, getResultsEffectSize, getResultsLongTimeSpend, getResultsTimeOrderQuestion, getTextbookResultsApi, getTextbookResultsCategoriesApi, getTextbookResultsEffectSizeApi, getTextbookResultsLongTimeSpendApi, getTextbookResultsTimeOrderQuestionApi } from "../apiClients"
import { Platform, View } from "react-native"
import RNHTMLtoPDF from 'react-native-html-to-pdf';
import { useFocusEffect } from "@react-navigation/native"
import { navigate } from "@/navigators/NavigationHelpers"
import { restartExamApi } from "@/containers/DoExam/apiClients"
import { Routes } from "@/navigators/RouteName"
import { examStatusViewOptions } from "../configs/constants"
import _ from "lodash"
import { ExamResultRequest, ExamResultRequestArgs, isLatestResponse, isRequestPending, resultRequestKey } from "../configs/requestGuard"
import { ExamResultBundlePart, ExamResultBundleResponse } from "../configs/types"
import type { PublicResultLink } from "@/navigators/publicResultLink"
import { getPublicResultBundleApi } from "@/containers/PublicResult/apiClients"
import { PublicLinkError, toPublicLinkError } from "@/containers/PublicResult/configs/publicLinkError"

// Parts refetched on refocus once the overall parts are loaded for the same attempt
const REFOCUS_PARTS: ExamResultBundlePart[] = ['result', 'longTimeSpend', 'effectSize', 'timelyOrderQuestion', 'categories']
// Overall chart parts, refetched when a refocus shows another attempt (retake without studentExamSessionId)
const OVERALL_PARTS: ExamResultBundlePart[] = ['overall', 'overallQuestionTypes', 'overallCategories', 'overallSubcategories', 'questionTimes']

// The backend has no results bundle endpoint: use the per-part endpoints for the rest of the app session
let isBundleUnsupported = false

// A backend without the bundle answers 403: `{code}/results/bundle` falls into the teacher-only route
// `{id}/results/{studentId}` (authorization runs before binding). 404 covers a backend without that route too.
// The app is student-only, so a backend that has the bundle never returns 403 for it.
const isBundleMissingError = (error: unknown) => {
  const status = (error as { response?: { status?: number } })?.response?.status
  return status === 403 || status === 404
}

// Identifies the attempt a result belongs to, to notice a retake on refocus
const getAttemptKey = (result?: ExamResult | null) =>
  result ? `${result.id}-${result.studentStartTime}` : undefined

type Props = {
  chapterId?: number
  textbookId?: number
  date?: string
  examCode: string
  isPrint: boolean
  examSessionId?: string
  studentExamSessionId: string
  mergedIds?: string
  wrongNoteQuestionSuperId?: number
  wrongNoteNoteId?: number
  wrongNoteReadOnly?: boolean
  wrongNoteRejectReason?: string
  wrongNoteReviewerName?: string
  wrongNoteReviewedAt?: string
  onWrongNoteConsumed?: () => void
  onClose?: () => void
  /** Shared result link: anonymous public bundle only, no login-only call, no global loader, errors go to onShareLinkError. */
  shareLink?: PublicResultLink
  onShareLinkError?: (error: PublicLinkError) => void
}

const useExamResult = ({ chapterId, textbookId, date, examCode, isPrint, examSessionId, studentExamSessionId, mergedIds, onClose, wrongNoteQuestionSuperId, wrongNoteNoteId, wrongNoteReadOnly, wrongNoteRejectReason, wrongNoteReviewerName, wrongNoteReviewedAt, onWrongNoteConsumed, shareLink, onShareLinkError }: Props) => {
  const { t } = useTranslation()
  const contentRef = useRef<View>(null)
  const user = useAuthStore(state => state.user)
  const setLoading = useAuthStore(state => state.setLoading)
  const [resultData, setResultData] = useState<ExamResult>();
  const [latestSession, setLatestSession] = useState<any>();
  const [effectSize, setEffectSize] = useState<EffectSize[]>();
  const [longTimeSpend, setLongTimeSpend] = useState<LongTimeSpendQuestion[]>(
    []
  );
  const [timelyOrderQuestions, setTimelyOrderQuestions] = useState<
    TimelyOrderQuestion[]
  >([]);
  const [categoryResponses, setCategoryResponses] = useState<
    CategoryResponse[]
  >([]);
  const [overallBundle, setOverallBundle] = useState<ExamResultBundleResponse>();
  const [openProblem, setOpenProblem] = useState<ProblemKey>();
  const [textbookResult, setTextbookResult] =
    useState<TextbookResult>()
  const [selectedQuestion, setSelectedQuestion] = useState<QuestionData>()
  const [errorMessage, setErrorMessage] = useState<string>()
  const [examStatusView, setExamStatusView] = useState(examStatusViewOptions(t, chapterId)[0].value)
  const [contentSize, setContentSize] = useState({ width: 0, height: 0 });
  const [isOpenConfirmRestartExamDialog, setIsOpenConfirmRestartExamDialog] = useState(false)
  const [openActionMenu, setOpenActionMenu] = useState(false)
  // Bundle bookkeeping
  const overallLoadedKeyRef = useRef<string | undefined>(undefined)
  const overallAttemptRef = useRef<string | undefined>(undefined)
  const [useBundle, setUseBundle] = useState(!isBundleUnsupported)
  const isShareLink = !!shareLink
  const onShareLinkErrorRef = useRef(onShareLinkError)
  onShareLinkErrorRef.current = onShareLinkError

  const isLatestSessionUnfinished = useMemo(() => {
    const data = latestSession || resultData
    if (!data) return false
    const sessionStatus = data.isLate ? data.lateStatus : data.status
    return sessionStatus !== ExamStatus.Completed
  }, [latestSession, resultData])

  const handleOpenActionMenu = () => {
    setOpenActionMenu(true)
  }

  const handleCloseActionMenu = () => {
    setOpenActionMenu(false)
  }

  const handleCloseConfirmRestartExamDialog = () => {
    setIsOpenConfirmRestartExamDialog(false)
  }

  const handleOpenConfirmRestartExamDialog = () => {
    setIsOpenConfirmRestartExamDialog(true)
  }

  // The args of the result this screen should show now. A response is applied only while its args are still these
  // (the focus refetch and the params effect can race; a late response for a previous attempt must be dropped).
  const latestArgsRef = useRef<ExamResultRequestArgs>({ examCode, studentExamSessionId, mergedIds, chapterId, textbookId, date })
  latestArgsRef.current = { examCode, studentExamSessionId, mergedIds, chapterId, textbookId, date }
  // Every started request gets a sequence number; only the latest one for the current args is applied (RV-104).
  const requestSeqRef = useRef(0)
  const latestSeqByKeyRef = useRef<Record<string, number>>({})
  const pendingSeqsRef = useRef<Set<number>>(new Set())

  // RV-101: a new attempt / exam never shows the previous one's result or error (the pending spinner shows instead,
  // and no note can be written against a result that is not the requested attempt). Reset during render: no stale frame.
  const sessionKey = `${examCode}|${studentExamSessionId ?? ''}|${mergedIds ?? ''}`
  const [shownSessionKey, setShownSessionKey] = useState(sessionKey)
  if (shownSessionKey !== sessionKey) {
    setShownSessionKey(sessionKey)
    setResultData(undefined)
    setLatestSession(undefined)
    setErrorMessage(undefined)
    setOverallBundle(undefined)
    overallLoadedKeyRef.current = undefined
    overallAttemptRef.current = undefined
  }

  const startRequest = (args: ExamResultRequestArgs): ExamResultRequest => {
    requestSeqRef.current += 1
    const request = { seq: requestSeqRef.current, args }
    latestSeqByKeyRef.current[resultRequestKey(args)] = request.seq
    pendingSeqsRef.current.add(request.seq)
    setErrorMessage(undefined) // RV-102
    if (!isShareLink) setLoading(true)
    return request
  }

  const isCurrentResponse = (request: ExamResultRequest) =>
    isLatestResponse(request, latestArgsRef.current, latestSeqByKeyRef.current)

  const finishRequest = (request: ExamResultRequest) => {
    pendingSeqsRef.current.delete(request.seq)
    if (pendingSeqsRef.current.size === 0 && !isShareLink) setLoading(false)
  }

  // Focus calls the latest getData (current params), not the one of the render that created the callback.
  const getDataRef = useRef<() => void>(() => {})

  useFocusEffect(
    useCallback(() => {
      getDataRef.current()
      return () => {
        setExamStatusView(examStatusViewOptions(t, chapterId)[0].value);
      };
    }, [chapterId, textbookId])
  );

  useEffect(() => {
    setExamStatusView(examStatusViewOptions(t, chapterId)[0].value);
  }, [chapterId, textbookId, t]);

  const handleChangeExamStatusView = (value: any) => {
    setExamStatusView(value)
  }

  const resetData = () => {
    setResultData(undefined);
    setTextbookResult(undefined);
    setErrorMessage(undefined)
    setLongTimeSpend([]);
    setEffectSize([]);
    setTimelyOrderQuestions([]);
    setCategoryResponses([])
    setOverallBundle(undefined)
    overallLoadedKeyRef.current = undefined
    overallAttemptRef.current = undefined
  }

  const getDataTextbookResult = async (args: ExamResultRequestArgs) => {
    const { chapterId, textbookId, date } = args
    if (!chapterId) return
    const request = startRequest(args)
    try {
      // textbookId (history mode) -> textbook-level APIs filtered by the answered date;
      // otherwise legacy chapter-level APIs.
      const isTextbookMode = !!textbookId
      const result = await Promise.all(isTextbookMode ? [
        getTextbookResultsApi(chapterId, undefined, date),
        getTextbookResultsLongTimeSpendApi(chapterId, undefined, date),
        getTextbookResultsEffectSizeApi(chapterId, undefined, date),
        getTextbookResultsTimeOrderQuestionApi(chapterId, undefined, date),
        getTextbookResultsCategoriesApi(chapterId, undefined, date)
      ] : [
        getChapterResultsApi(chapterId, undefined),
        getChapterResultsLongTimeSpendApi(chapterId, undefined),
        getChapterResultsEffectSizeApi(chapterId, undefined),
        getChapterResultsTimeOrderQuestionApi(chapterId, undefined),
        getChapterResultsCategoriesApi(chapterId, undefined)
      ])
      if (!isCurrentResponse(request)) return
      setTextbookResult(result[0].data?.data)
      setLongTimeSpend(result[1].data?.data)
      setEffectSize(result[2].data?.data)
      setTimelyOrderQuestions(result[3].data?.data)
      setCategoryResponses(result[4].data?.data || [])
    } catch (error) {
      if (!isCurrentResponse(request)) return
      const message = getErrorMessage(t, error)
      !isPrint && toast.error(message)
      setErrorMessage(message)
    } finally {
      finishRequest(request)
    }
  }

  // Per-part endpoints, for a backend without the results bundle
  const getLegacyStudentData = async (examCode: string, studentExamSessionId: string) => {
    const result = await Promise.all([
      getResults(examCode, { studentExamSessionId }),
      getResultsLongTimeSpend(examCode, { studentExamSessionId }),
      getResultsEffectSize(examCode, { studentExamSessionId }),
      getResultsTimeOrderQuestion(examCode, { studentExamSessionId }),
      getResultsCategories(examCode, { studentExamSessionId })
    ])
    return {
      result: result[0].data?.data as ExamResult | undefined,
      longTimeSpend: result[1].data?.data as LongTimeSpendQuestion[] | undefined,
      effectSize: result[2].data?.data as EffectSize[] | undefined,
      timelyOrderQuestion: result[3].data?.data as TimelyOrderQuestion[] | undefined,
      categories: result[4].data?.data as CategoryResponse[] | undefined
    }
  }

  const getStudentData = async (args: ExamResultRequestArgs) => {
    const { examCode, studentExamSessionId, mergedIds } = args
    if (!examCode) return
    const request = startRequest(args)
    const key = `${examCode}|${studentExamSessionId ?? ''}|${mergedIds ?? ''}`
    const isRefocus = overallLoadedKeyRef.current === key
    try {
      const latestPromise = getLatestSessionApi(examCode).catch(() => null)
      let bundle: ExamResultBundleResponse | undefined
      let isLegacy = isBundleUnsupported
      if (!isLegacy) {
        try {
          bundle = (await getResultsBundle(examCode, { studentExamSessionId, mergedIds, parts: isRefocus ? REFOCUS_PARTS : undefined })).data?.data
        } catch (error) {
          if (!isBundleMissingError(error)) throw error
          isBundleUnsupported = true
          isLegacy = true
        }
      }
      const data = isLegacy ? await getLegacyStudentData(examCode, studentExamSessionId) : bundle
      const latestRes = (await latestPromise)?.data

      if (!isCurrentResponse(request)) return

      // Without the bundle the overall chart hooks fetch their own data
      if (isLegacy) setUseBundle(false)
      setResultData(data?.result ?? undefined);
      setLongTimeSpend(data?.longTimeSpend ?? []);
      setEffectSize(data?.effectSize ?? undefined);
      setTimelyOrderQuestions(data?.timelyOrderQuestion ?? []);
      setCategoryResponses(data?.categories || [])
      const sessionData = latestRes?.data !== undefined ? latestRes.data : latestRes
      setLatestSession(sessionData)

      if (bundle && !isRefocus) {
        setOverallBundle(bundle)
        overallLoadedKeyRef.current = key
        overallAttemptRef.current = getAttemptKey(bundle.result)
      } else if (bundle && getAttemptKey(bundle.result) !== overallAttemptRef.current) {
        // Refocus shows another attempt under the same key (retake): the overall charts are the previous attempt's
        const overall: ExamResultBundleResponse | undefined = (await getResultsBundle(examCode, { studentExamSessionId, mergedIds, parts: OVERALL_PARTS })).data?.data
        if (!isCurrentResponse(request)) return
        setOverallBundle(overall)
        overallAttemptRef.current = getAttemptKey(bundle.result)
      }
    } catch (error) {
      if (!isCurrentResponse(request)) return
      const message = getErrorMessage(t, error)
      !isPrint && toast.error(message)
      setErrorMessage(message)
    } finally {
      finishRequest(request)
    }
  }

  // Shared result link: one public bundle call (all parts) for the attempt. Never the signed-in user's APIs.
  const getSharedStudentData = async (args: ExamResultRequestArgs, link: PublicResultLink) => {
    const sessionId = Number(args.studentExamSessionId)
    if (!sessionId) return
    const request = startRequest(args)
    try {
      const res = await getPublicResultBundleApi(link, { studentExamSessionId: sessionId })
      const bundle: ExamResultBundleResponse | undefined = res.data?.data
      if (!isCurrentResponse(request)) return
      setResultData(bundle?.result ?? undefined)
      setLongTimeSpend(bundle?.longTimeSpend ?? [])
      setEffectSize(bundle?.effectSize ?? undefined)
      setTimelyOrderQuestions(bundle?.timelyOrderQuestion ?? [])
      setCategoryResponses(bundle?.categories || [])
      setOverallBundle(bundle)
    } catch (error) {
      if (!isCurrentResponse(request)) return
      setErrorMessage(getErrorMessage(t, error))
      onShareLinkErrorRef.current?.(toPublicLinkError(error))
    } finally {
      finishRequest(request)
    }
  }

  const getData = () => {
    if (!user?.email && !shareLink) return
    const args = latestArgsRef.current
    // Focus right after a params change (or a refocus): the latest fetch for these args is still running.
    if (isRequestPending(args, latestSeqByKeyRef.current, pendingSeqsRef.current)) return
    if (shareLink) {
      getSharedStudentData(args, shareLink)
      return
    }
    if (args.chapterId)
      getDataTextbookResult(args)
    else
      getStudentData({ ...args, examCode: args.examCode || '' })
  }
  getDataRef.current = getData
  useEffect(() => {
    getData()
  }, [studentExamSessionId, mergedIds, examCode, user?.email, chapterId, textbookId, date])

  const totalTime = useMemo(() => {
    let time = 0

    if (chapterId) {
      time = textbookResult?.totalTime || 0
    } else {
      if (!resultData?.questions?.length) return `0${t("seconds")}`
      time = resultData?.questions.reduce(
        (val: number, current: any) =>
          val + Math.round(current?.duration || 0),
        0
      )
    }

    return time < 60
      ? `${time}${t("seconds")}`
      : t("mins_mins_seconds_seconds", {
        mins: Math.floor(time / 60),
        seconds: time % 60
      })
  }, [JSON.stringify(resultData?.questions), textbookResult?.totalTime, chapterId])

  const questionOptions = useMemo(() => {
    const questions = resultData?.questions
    if (!questions) return [];
    return questions.map(({ parentQuestionId, parentQuestionOrder, id, questionOrder }) => ({
      label: t("question_order", { number: parentQuestionId ? `${parentQuestionOrder + 1}.${questionOrder + 1}` : questionOrder + 1 }),
      value: id
    }));
  }, [JSON.stringify(resultData?.questions)]);

  const studentTextbookQuestions = useMemo(() => {
    if (!textbookResult?.studentQuestionResults) return [];
    return textbookResult?.studentQuestionResults.map((question) => ({
      label: t("question_order", { number: question.parentQuestionId ? `${question.parentQuestionOrder + 1}.${question.questionOrder + 1}` : question.questionOrder + 1 }),
      value: question.id
    }))
  }, [JSON.stringify(textbookResult?.studentQuestionResults)])

  const handleSelectQuestion = (question?: QuestionData) => {
    setSelectedQuestion(question)
  }

  const examResultNotes = useExamResultNote({
    questionOptions: chapterId ? studentTextbookQuestions : questionOptions,
    handleSelectQuestion,
    selectedQuestion,
    examSessionId,
    studentExamSessionId,
    studentTextbookSessionId: textbookResult?.studentTextbookSessionId,
    examCode,
    examResult: resultData,
    textbookResult,
    wrongNoteQuestionSuperId,
    wrongNoteNoteId,
    wrongNoteReadOnly,
    wrongNoteRejectReason,
    wrongNoteReviewerName,
    wrongNoteReviewedAt,
    onWrongNoteConsumed,
    shareLink,
    onShareLinkError
  }
  )

  const QADialog = useCreateQuestionDialog(handleSelectQuestion)

  const { setOpenQuestionDialog, handleCloseQuestionContextMenu } =
    QADialog

  const { handleOpenNoteDialogForQuestion, handleCloseTooltip } =
    examResultNotes

  // My answers "Note" / question menu: opens the question's actionable note (rejected, else latest), like web.
  const handleOpenNoteDialogFromQuestion = (
    question: Question
  ) => {
    handleCloseQuestionContextMenu()
    handleOpenNoteDialogForQuestion(question)
  }

  const handleOpenQuestionDialogFromNote = (
    note: NoteResponse
  ) => {
    if (!note.questionId || note.questionOrder === undefined)
      return
    const question: QuestionData = {
      id: note.questionId,
      questionOrder: note.questionOrder
    }
    handleSelectQuestion(question)
    handleCloseTooltip()
    setOpenQuestionDialog(true)
  }

  const handleRestartExam = async () => {
    if (!examCode) return
    setLoading(true)
    try {
      await restartExamApi(examCode, false);
      resetData();
      onClose?.();
      setLoading(false);
      navigate(Routes.Auth.DoExam, { examCode, reqTime: Date.now() });
    } catch (error) {
      toast.error(getErrorMessage(t, error))
    }
    setLoading(false)
  }

  const handleSolveExam = () => {
    if (!examCode) return
    resetData()
    onClose?.()
    navigate(Routes.Auth.DoExam, { examCode })
  }

  const fileExamName = !resultData
    ? ""
    : `Exam-Result_${resultData!.student.fullName}_${resultData!.title}_(${utcToLocalTime(resultData!.startTime, "MM-DD-YYYY HH:mm")})`

  const fileTextbookName = !textbookResult
    ? ""
    : `Textbook-Result_${textbookResult!.chapterName}_(${utcToLocalTime(textbookResult!.startTime, "MM-DD-YYYY HH:mm")})`

  const fileName = chapterId ? fileTextbookName : fileExamName

  const examTime = useMemo(() => {
    const start = chapterId
      ? textbookResult?.startTime
      : isValidTime(resultData?.studentStartTime)
        ? resultData?.studentStartTime
        : resultData?.startTime
    let finish = isValidTime(resultData?.studentFinishTime)
      ? resultData?.studentFinishTime
      : resultData?.finishTime;
    if (chapterId) {
      if (textbookResult?.startTime && textbookResult?.totalTime) {
         const startDate = new Date(textbookResult.startTime);
         startDate.setSeconds(startDate.getSeconds() + textbookResult.totalTime);
         finish = startDate.toISOString();
      } else {
         finish = textbookResult?.startTime;
      }
    }
    return `${utcToLocalTime(start, "HH:mm")} ~ ${utcToLocalTime(finish, "HH:mm")}`
  }, [resultData?.startTime, resultData?.studentStartTime, resultData?.finishTime, resultData?.studentFinishTime, textbookResult?.startTime, textbookResult?.totalTime, chapterId])

  const handlePrint = async () => {
    if (!contentRef.current) return;

    setLoading(true)
    try {
      const uri = await captureRef(contentRef, {
        format: 'png',
        quality: 1,
        result: 'base64',
      });

      const sanitizedFileName = fileName.replace(/[ \(\):]/g, '_');

      const htmlContent = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <style>
            body { margin: 0; }
            img { width: 100%; }
          </style>
        </head>
        <body>
          <img src="data:image/png;base64,${uri}" />
        </body>
      </html>
    `;

      const pdf = await RNHTMLtoPDF.convert({
        html: htmlContent,
        fileName: sanitizedFileName,
        width: 595,
        height: 842,
        bgColor: '#FFFFFF',
      });

      if (!pdf.filePath) return;

      const targetPath =
        Platform.OS === 'android'
          ? `${RNFS.DownloadDirectoryPath}/${sanitizedFileName}.pdf`
          : `${RNFS.DocumentDirectoryPath}/${sanitizedFileName}.pdf`;

      await RNFS.copyFile(pdf.filePath, targetPath);

      toast.success(`${t('file_saved_at')} ${targetPath}`)

    } catch (err) {
      console.error('Print error:', err);
    }
    finally {
      setLoading(false)
    }
  };

  const onContentLayout = (event: any) => {
    const { width, height } = event.nativeEvent.layout;
    setContentSize({ width, height });
  };

  return {
    t,
    user,
    contentRef,
    QADialog,
    handlePrint,
    openActionMenu,
    handleOpenActionMenu,
    handleCloseActionMenu,
    examResultData: {
      questionOptions: chapterId ? studentTextbookQuestions : questionOptions,
      examTime,
      examStatusView,
      totalTime,
      resultData,
      latestSession,
      isLatestSessionUnfinished,
      effectSize,
      textbookResult,
      longTimeSpend,
      timelyOrderQuestions,
      openProblem,
      categoryResponses,
      overallBundle,
      // Shared link: the chart hooks must use the bundle (their per-part endpoints are login-only).
      useBundle: isShareLink || (!chapterId && useBundle),
      examCode,
      errorMessage,
      selectedQuestion,
      handleRestartExam,
      handleSolveExam,
      handleChangeExamStatusView,
      setOpenProblem,
    },
    onContentLayout,
    examResultNotes,
    isOpenConfirmRestartExamDialog,
    handleCloseConfirmRestartExamDialog,
    handleOpenConfirmRestartExamDialog,
    handleOpenNoteDialogFromQuestion,
    handleOpenQuestionDialogFromNote
  }
}
export default useExamResult