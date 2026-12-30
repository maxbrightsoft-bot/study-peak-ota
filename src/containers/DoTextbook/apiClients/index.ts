import type { AxiosRequestConfig } from "axios";
import { BASE_URL } from "@/utils/constants";
import { api } from "@/services/api/apiClient";
import { ANSWER_REQUEST_TIMEOUT_MS } from "@/utils/helpers/answerSendPolicy";
import { getIdLinkAccount } from "@/utils/helpers";
import { ChangeAnswerTimeRequest } from "../config/types";
import { PauseOrResumeExamRequest, RestartTextbookRequest, StudentAnswerRequest } from "@/utils/types";

const TEXTBOOK_SESSION_URL = `${BASE_URL}/api/textbookSession`;
const TEXTBOOK_URL = `${BASE_URL}/api/textbook`;

export const studyTextbook = (textbookId: number) => api.post(`${TEXTBOOK_SESSION_URL}/study-textbook`);
/** The answers behind a request wait for it, so one that hangs must end. */
export const answerQuestionTextbook = (textbookId: number, body: StudentAnswerRequest) =>
  api.post(`${TEXTBOOK_SESSION_URL}/${textbookId}/answer`, body, { timeout: ANSWER_REQUEST_TIMEOUT_MS });
export const getQuestionsTextbookApi = (textbookId: number, config?: AxiosRequestConfig) =>
  api.get(`${TEXTBOOK_SESSION_URL}/${textbookId}/textbook-questions`, config);
export const getPreparedTextbook = (textbookId: number) => api.get(`${TEXTBOOK_URL}/${textbookId}/`);
export const pauseOrFinished = (textbookId: number, body: ChangeAnswerTimeRequest) => api.post(`${TEXTBOOK_SESSION_URL}/${textbookId}/pause-or-terminate`, body);

export const pauseAndResumeTextbookApi = (textbookId: number, body: PauseOrResumeExamRequest) => api.post(`${TEXTBOOK_SESSION_URL}/${textbookId}/pause-resume`, body);
export const restartTextbookApi = (textbookId: number, data: RestartTextbookRequest) => api.post(`${TEXTBOOK_SESSION_URL}/${textbookId}/restart`, data);

export const getTextbookByIdApi = (textbookId: number) => {
    const idLinkAccount = getIdLinkAccount();
    return api.get(`${TEXTBOOK_SESSION_URL}/${textbookId}/student-textbook-detail`, {
        params: {
            ...(idLinkAccount ? { idLinkAccount } : {})
        }
    });
};