import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { getErrorMessage, toast } from "@/utils/helpers";
import { getCheckStatusExam } from "@/services/api/examService";
import { getResults, getStudentExamResultPercentages } from "../apiClients";
import { getLatestSessionApi } from "@/containers/ExamResult/apiClients";
import { LatestAttempt, needsLatestAttempt } from "@/utils/blankAttempt";
import { navigate } from "@/navigators/NavigationHelpers";
import { Routes } from "@/navigators/RouteName";
import { ExamResult } from "@/utils/types";
import { StudentExamResult } from "../config/types";

type Props = {
  examCode: string
  studentExamSessionId?: number | string
  /** True while an answer of this exam has not reached the server. */
  hasPendingAnswers?: () => boolean
}

/** How often, and how many times at most, the server is asked whether the score is final. */
const SETTLE_CHECK_MS = 2000;
const SETTLE_CHECKS = 30;

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const parseBody = (res: any) => {
  const body = res?.data;
  if (!body) return undefined;
  return body.data && typeof body.data === 'object' ? body.data : body;
};

const useLiveResult = ({ examCode, studentExamSessionId, hasPendingAnswers }: Props) => {
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isError, setIsError] = useState<boolean>(false);
  const [examResult, setExamResult] = useState<StudentExamResult>();
  const [resultData, setResultData] = useState<ExamResult>();
  const [latestAttempt, setLatestAttempt] = useState<LatestAttempt>();
  /** The score and the percentage are final: nothing waits to be sent or calculated. */
  const [isSettled, setIsSettled] = useState<boolean>(false);
  const hasPendingAnswersRef = useRef(hasPendingAnswers);
  hasPendingAnswersRef.current = hasPendingAnswers;
  const [reloadKey, setReloadKey] = useState<number>(0);
  const { t } = useTranslation();

  const refetch = () => {
    setReloadKey(prev => prev + 1);
  };

  useEffect(() => {
    let isMounted = true;

    const loadResult = async () => {
      const [percentRes, resultRes] = await Promise.all([
        getStudentExamResultPercentages(examCode, studentExamSessionId),
        getResults(examCode, studentExamSessionId)
      ]);

      let percentData = parseBody(percentRes);
      let retriesLeft = 5;

      while ((percentData?.score === undefined || percentData.score === null) && retriesLeft > 0 && isMounted) {
        await wait(500);
        if (!isMounted) return;
        try {
          percentData = parseBody(await getStudentExamResultPercentages(examCode, studentExamSessionId)) ?? percentData;
        } catch {
          // Ignore retry error and continue retry loop
        }
        retriesLeft--;
      }

      if (!isMounted) return;
      const resultsData = parseBody(resultRes);
      setExamResult({
        ...percentData,
        code: examCode
      });
      setResultData({
        ...resultsData,
        code: examCode
      });

      // Only the blank-attempt notice needs it. Not awaited: the score never waits for it.
      if (needsLatestAttempt(resultsData)) {
        getLatestSessionApi(examCode)
          .then(res => {
            if (isMounted) setLatestAttempt(parseBody(res));
          })
          // Without it the notice stays hidden.
          .catch(() => {});
      }
    };

    /** True when no answer is on its way to the server and the server has calculated all it has. */
    const checkSettled = async () => {
      // Asked first: an answer delivered after this makes the status below say "not calculated".
      const isPending = !!hasPendingAnswersRef.current?.();
      try {
        const status = parseBody(await getCheckStatusExam(examCode, Number(studentExamSessionId) || undefined));
        return !isPending && status?.isCalculatedResults !== false;
      } catch {
        return false;
      }
    };

    /** Answers given offline reach the server after the result is shown: it is loaded again once they are calculated. */
    const fetchResultData = async () => {
      setIsSettled(false);
      if (!examCode) {
        setExamResult(undefined);
        setResultData(undefined);
        setIsLoading(false);
        setIsError(false);
        return;
      }

      setIsLoading(true);
      setIsError(false);

      const firstCheck = checkSettled();
      try {
        await loadResult();
      } catch (error) {
        if (isMounted) {
          setIsError(true);
          toast.error(getErrorMessage(t, error));
        }
        return;
      } finally {
        if (isMounted) setIsLoading(false);
      }

      let settled = await firstCheck;
      if (!settled) {
        for (let i = 0; i < SETTLE_CHECKS && !settled && isMounted; i++) {
          await wait(SETTLE_CHECK_MS);
          if (isMounted) settled = await checkSettled();
        }
        if (!isMounted) return;
        try {
          await loadResult();
        } catch {
          // The result on the screen stays.
          return;
        }
      }
      if (isMounted) setIsSettled(settled);
    };

    fetchResultData();

    return () => {
      isMounted = false;
      setExamResult(undefined);
      setResultData(undefined);
      setLatestAttempt(undefined);
    };
  }, [examCode, studentExamSessionId, reloadKey]);

  const handleExit = () => {
    navigate(Routes.Auth.Home);
  };

  const totalTime = useMemo(() => {
    if (!resultData?.questions?.length) return `0${t("seconds")}`;
    const totalTime = resultData?.questions.reduce(
      (val: number, current: any) => val + Math.round(current?.duration || 0),
      0
    );
    return totalTime < 60
      ? `${totalTime}${t("seconds")}`
      : t("mins_mins_seconds_seconds", {
        mins: Math.floor(totalTime / 60),
        seconds: totalTime % 60
      });
  }, [JSON.stringify(resultData?.questions)]);

  return {
    t,
    isLoading,
    isError,
    refetch,
    totalTime,
    examResult,
    resultData,
    latestAttempt,
    isSettled,
    handleExit
  }
}

export default useLiveResult