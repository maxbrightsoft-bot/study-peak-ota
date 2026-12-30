import type { AxiosRequestConfig } from "axios";
import { api } from "@/services/api/apiClient";
import { BASE_URL } from "@/utils/constants";
import { getIdLinkAccount } from "@/utils/helpers";
import { PauseOrResumeExamRequest, StudentAnswerRequest } from "@/utils/types";
import type { GuestSession } from "@/containers/GuestExam/utils/guestSession";

const EXAM_SESSION_URL = `${BASE_URL}/api/examSession`;

export const getQuestionExam = (code?: string, config?: AxiosRequestConfig) => api.get(`${EXAM_SESSION_URL}/${code}/questions`, config);

/** A send's request config: the guest's own session (with its extras) when given, plus any extra options; none if neither. */
const withGuestSession = (
  guestSession: GuestSession | undefined,
  guestExtras: AxiosRequestConfig,
  config?: AxiosRequestConfig
): AxiosRequestConfig | undefined =>
  guestSession || config ? { ...config, ...(guestSession ? { guestSession, ...guestExtras } : {}) } : undefined;

// `guestSession`: a guest attempt's own session. A send that outlives its exam screen must not pick up the token of the
// session that is active by then (the same guest's next attempt on this code).
// `studentExamSessionId` (guests only): pins the save to this attempt, so it never lands in another one when the teacher
// deleted it (BE: 420 ExamAttemptRemoved). Omitted when unknown; a signed-in student's request carries neither.
// `config`: extra request options, e.g. a pop quiz's shorter timeout.
export const answerQuestionExam = (
  examCode: string,
  body: StudentAnswerRequest,
  guestSession?: GuestSession,
  studentExamSessionId?: number,
  config?: AxiosRequestConfig
) =>
  api.post(
    `${EXAM_SESSION_URL}/${examCode}/answer`,
    body,
    withGuestSession(guestSession, studentExamSessionId ? { params: { studentExamSessionId } } : {}, config)
  );

export const getExamResult = (examCode?: string, studentExamSessionId?: number | string) => {
  const idLinkAccount = getIdLinkAccount();
  return api.get(`${EXAM_SESSION_URL}/${examCode}/results`, {
    params: {
      ...(studentExamSessionId ? { studentExamSessionId } : {}),
      ...(idLinkAccount ? { idLinkAccount } : {}),
    },
  });
};

export const getStudentExamResultPercentages = (examCode: string, studentExamSessionId?: number | string) =>
  api.get(`${EXAM_SESSION_URL}/${examCode}/results/percentages`, {
    params: { studentExamSessionId }
  });

export const finishExam = (code?: string, guestSession?: GuestSession, config?: AxiosRequestConfig) =>
  api.post(`${EXAM_SESSION_URL}/${code}/finish`, undefined, withGuestSession(guestSession, {}, config))
export const getResults = (code: string, studentExamSessionId?: number | string) => {
  const idLinkAccount = getIdLinkAccount();
  return api.get(`${EXAM_SESSION_URL}/${code}/results`, {
    params: {
      studentExamSessionId,
      ...(idLinkAccount ? { idLinkAccount } : {}),
    }
  });
};

export const getResultsLongTimeSpend = (code: string) => api.get(`${EXAM_SESSION_URL}/${code}/results/longTimeSpend`)
export const getResultsEffectSize = (code: string) => api.get(`${EXAM_SESSION_URL}/${code}/results/effectSize`)
export const getResultsTimeOrderQuestion = (code: string) => api.get(`${EXAM_SESSION_URL}/${code}/results/timelyOrderQuestion`)
export const getResultsCategories = (code: string) => api.get(`${EXAM_SESSION_URL}/${code}/results/categories`)

export const createConversationApi = (data : any) => 
    api.post(`${BASE_URL}/api/conversation`, data)

export const apiJoinExam = (code: any, auto?: boolean, config?: { timeout?: number }) => api.post(`${EXAM_SESSION_URL}/${code}/join`, null, {
    ...config,
    params: {
        auto
    }
})

export const pauseAndResumeExamApi = (examCode: string, body: PauseOrResumeExamRequest) => api.post(`${EXAM_SESSION_URL}/${examCode}/student-pause-resume`, body);

export const restartExamApi = (examCode: string, isDelete: boolean = false) =>
  api.post(`${EXAM_SESSION_URL}/${examCode}/student-restart`, undefined, {
    params: { isDelete }
  });

