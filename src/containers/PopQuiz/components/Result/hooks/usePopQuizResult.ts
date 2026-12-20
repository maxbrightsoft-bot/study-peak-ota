import { getExamResult } from "@/containers/DoExam/apiClients";
import { restartExamApi } from "@/containers/DoExam/apiClients";
import { Routes } from "@/navigators/RouteName";
import { toast } from "@/utils/helpers";
import { STUDENT_URL } from "@/utils/constants";
import { useIsFocused, useRoute } from '@react-navigation/native';
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Share } from "react-native";
import { navigate } from "@/navigators/NavigationHelpers";
import { navigateToPopQuizList } from "@/containers/PopQuiz/helpers";
import { popQuizBackupKey } from "@/containers/PopQuiz/components/Take/hooks/usePopQuizBackup";
import { removeDataStorage } from "@/utils/storage";

/** Answers sent after the quiz ended are scored a moment later. */
export const RESULT_REFRESH_DELAY_MS = 4000;

const usePopQuizResult = () => {
  const route = useRoute<any>();
  const { t } = useTranslation();

  const code = route.params?.code;
  const studentExamSessionId = route.params?.studentExamSessionId;
  /** Set when the answers may still change after this screen opens. */
  const refreshAt = route.params?.refreshAt;
  const isFocused = useIsFocused();
  /** The attempt whose result was loaded. */
  const loadedFor = useRef<string>('');
  /** The attempt on screen: a response for another one is ignored. */
  const shownAttempt = useRef<string>('');
  const loadCount = useRef(0);
  /** Number of the newest load whose response was shown: an older response must not replace it. */
  const shownLoad = useRef(0);

  const [loading, setLoading] = useState(true);
  const [resultData, setResultData] = useState<any>(null);

  const loadResult = async (isSilent: boolean, attempt: string) => {
    if (!code) {
      toast.error(t('no_code_provided'));
      navigateToPopQuizList();
      return;
    }

    const load = ++loadCount.current;
    const isStale = () => attempt !== shownAttempt.current || load < shownLoad.current;
    if (!isSilent) setLoading(true);
    try {
      const res = await getExamResult(code, studentExamSessionId);
      if (isStale()) return;
      shownLoad.current = load;
      setResultData(res.data?.data || res.data);
      loadedFor.current = attempt;
      setLoading(false);
    } catch (error: any) {
      console.error('Failed to fetch pop quiz result', error);
      // A failed silent refresh leaves a load that is still running to end the spinner.
      if (isSilent || isStale()) return;
      toast.error(t('failed_to_load_result'));
      setLoading(false);
    }
  };

  const fetchResult = () => loadResult(false, `${code}/${studentExamSessionId}`);

  // A tab screen: coming back to it doesn't mount it again.
  useEffect(() => {
    if (!isFocused) return;
    const attempt = `${code}/${studentExamSessionId}`;
    // Another attempt's result must not stay if this one can't be loaded.
    if (shownAttempt.current !== attempt) {
      shownAttempt.current = attempt;
      shownLoad.current = 0;
      loadedFor.current = '';
      setResultData(null);
    }
    loadResult(loadedFor.current === attempt, attempt);
    if (!refreshAt) return;
    const timer = setTimeout(() => loadResult(true, attempt), RESULT_REFRESH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [code, studentExamSessionId, refreshAt, isFocused]);

  const handleShare = async () => {
    try {
      const questions = resultData?.questions || resultData?.studentExamSessionQuestions || [];
      const calculatedScore = questions.reduce((acc: number, curr: any) => {
        return acc + (curr.isCorrect ? (curr.score ?? 1) : 0);
      }, 0);
      const rawScore = Number(resultData?.score ?? 0);
      const score = Math.round(rawScore > 0 ? rawScore : calculatedScore);
      const title = resultData.title || '';
      let msg = t('share_quiz_result_msg', { title, score }) as string;
      if (msg === 'share_quiz_result_msg') {
        msg = `나는 팝퀴즈 "${title}"에서 ${score}점을 획득했습니다!`;
      }
      if (code) {
        const baseUrl = (STUDENT_URL || 'https://student.studypeak.io').replace(/\/$/, '');
        const shareUrl = `${baseUrl}/pop-quiz/${code}`;
        msg = `${msg}\n${shareUrl}`;
      }
      await Share.share({
        message: msg,
      });
    } catch (error) {
      console.error('Error sharing', error);
    }
  };

  const handleRetry = async () => {
    if (!code) return;
    try {
      const joinRes = await restartExamApi(code, true);
      // Unsent answers of the old attempt must not reach the new one.
      const backupKey = popQuizBackupKey(code);
      if (backupKey) await removeDataStorage(backupKey);
      const nextStudentExamSessionId = joinRes.data?.data?.studentExamSessionId
        || joinRes.data?.studentExamSessionId
        || joinRes.data?.data?.id
        || joinRes.data?.id;
      navigate(Routes.Auth.PopQuizTake, {
        code,
        studentExamSessionId: nextStudentExamSessionId,
        restartAt: Date.now(),
      });
    } catch (err: any) {
      console.error('[handleRetry] Failed:', err?.response?.data || err?.message);
      toast.error(t("exam_has_been_finished_by_teacher"));
    }
  };


  return {

    t,
    code,
    studentExamSessionId,
    loading,
    resultData,
    handleShare,
    handleRetry,
    fetchResult
  }
}

export default usePopQuizResult 
