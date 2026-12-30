import { api } from "@/services/api/apiClient";
import { BASE_URL } from "@/utils/constants";
import { getIdLinkAccount } from "@/utils/helpers";
import { ExamFormRequest, ExamResultBundlePart, ExamResultRequest } from "../configs/types";

const EXAM_SESSION_URL = `${BASE_URL}/api/examSession`;
const TEXTBOOK_SESSION_URL = `${BASE_URL}/api/textbooksession`;

const idLinkAccountParam = () => {
    const idLinkAccount = getIdLinkAccount();
    return idLinkAccount ? { idLinkAccount } : {};
};

//Student
export const getResults = (code: string, data: ExamResultRequest) => {
    return api.get(`${EXAM_SESSION_URL}/${code}/results`, {
        params: {
            ...data,
            ...idLinkAccountParam(),
        }
    });
};
// One request for everything the result screen needs (no `parts` = all parts; an empty list is not sent)
export const getResultsBundle = (code: string, data: ExamResultRequest & { parts?: ExamResultBundlePart[] }) => {
    const { parts, ...params } = data
    return api.get(`${EXAM_SESSION_URL}/${code}/results/bundle`, {
        params: {
            ...params,
            parts: parts?.length ? parts.join(',') : undefined,
            ...idLinkAccountParam(),
        }
    })
};
export const getResultsLongTimeSpend = (code: string, data: ExamResultRequest) => {
    return api.get(`${EXAM_SESSION_URL}/${code}/results/longTimeSpend`, {
        params: {
            ...data,
            ...idLinkAccountParam(),
        }
    });
};
export const getResultsEffectSize = (code: string, data: ExamResultRequest) => {
    return api.get(`${EXAM_SESSION_URL}/${code}/results/effectSize`, {
        params: {
            ...data,
            ...idLinkAccountParam(),
        }
    });
};
export const getResultsTimeOrderQuestion = (code: string, data: ExamResultRequest) => {
    return api.get(`${EXAM_SESSION_URL}/${code}/results/timelyOrderQuestion`, {
        params: {
            ...data,
            ...idLinkAccountParam(),
        }
    });
};
export const getResultsCategories = (code: string, data: ExamResultRequest) => {
    return api.get(`${EXAM_SESSION_URL}/${code}/results/categories`, {
        params: {
            ...data,
            ...idLinkAccountParam(),
        }
    });
};
export const getChapterResultsApi = (chapterId: number, studentId?: number) => {
    return api.get(`${TEXTBOOK_SESSION_URL}/${chapterId}/results`, {
        params: {
            studentId,
            ...idLinkAccountParam(),
        }
    });
};
export const getChapterResultsLongTimeSpendApi = (chapterId: number, studentId?: number) => {
    return api.get(`${TEXTBOOK_SESSION_URL}/${chapterId}/results/longTimeSpend`, {
        params: {
            studentId,
            ...idLinkAccountParam(),
        }
    });
};
export const getChapterResultsEffectSizeApi = (chapterId: number, studentId?: number) => {
    return api.get(`${TEXTBOOK_SESSION_URL}/${chapterId}/results/effectSize`, {
        params: {
            studentId,
            ...idLinkAccountParam(),
        }
    });
};
export const getChapterResultsTimeOrderQuestionApi = (chapterId: number, studentId?: number) => {
    return api.get(`${TEXTBOOK_SESSION_URL}/${chapterId}/results/timelyOrderQuestion`, {
        params: {
            studentId,
            ...idLinkAccountParam(),
        }
    });
};
export const getChapterResultsCategoriesApi = (chapterId: number, studentId?: number) => {
    return api.get(`${TEXTBOOK_SESSION_URL}/${chapterId}/results/categories`, {
        params: {
            studentId,
            ...idLinkAccountParam(),
        }
    });
};

// Textbook-level results (used by history: aggregated by the day the student answered)
const textbookResultParams = (studentId?: number, date?: string) => {
    return {
        studentId,
        date,
        ...idLinkAccountParam(),
    };
};

export const getTextbookResultsApi = (textbookId: number, studentId?: number, date?: string) =>
    api.get(`${TEXTBOOK_SESSION_URL}/textbook/${textbookId}/results`, { params: textbookResultParams(studentId, date) })
export const getTextbookResultsLongTimeSpendApi = (textbookId: number, studentId?: number, date?: string) =>
    api.get(`${TEXTBOOK_SESSION_URL}/textbook/${textbookId}/results/longTimeSpend`, { params: textbookResultParams(studentId, date) })
export const getTextbookResultsEffectSizeApi = (textbookId: number, studentId?: number, date?: string) =>
    api.get(`${TEXTBOOK_SESSION_URL}/textbook/${textbookId}/results/effectSize`, { params: textbookResultParams(studentId, date) })
export const getTextbookResultsTimeOrderQuestionApi = (textbookId: number, studentId?: number, date?: string) =>
    api.get(`${TEXTBOOK_SESSION_URL}/textbook/${textbookId}/results/timelyOrderQuestion`, { params: textbookResultParams(studentId, date) })
export const getTextbookResultsCategoriesApi = (textbookId: number, studentId?: number, date?: string) =>
    api.get(`${TEXTBOOK_SESSION_URL}/textbook/${textbookId}/results/categories`, { params: textbookResultParams(studentId, date) })

export const getOverallResultsApi = (code: string, studentExamSessionId?: number) => {
    return api.get(`${EXAM_SESSION_URL}/${code}/results/overall`, {
        params: {
            studentExamSessionId,
            ...idLinkAccountParam(),
        }
    });
};
export const getOverallQuestionTypesResultsApi = (code: string, studentExamSessionId?: number) => {
    return api.get(`${EXAM_SESSION_URL}/${code}/results/overall-questionTypes`, {
        params: {
            studentExamSessionId,
            ...idLinkAccountParam(),
        }
    });
};
export const getOverallResultsTeacherApi = (id: number, studentId: number) => api.get(`${EXAM_SESSION_URL}/${id}/results/overall/${studentId}`)
export const getOverallCategoriesResultsApi = (code: string, studentExamSessionId?: number, useSubcategories?: boolean) => {
    return api.get(`${EXAM_SESSION_URL}/${code}/results/overall-categories`, {
        params: {
            useSubcategories,
            studentExamSessionId,
            ...idLinkAccountParam(),
        }
    });
};
export const getOverallCategoriesResultsTeacherApi = (id: number, studentId: number) => api.get(`${EXAM_SESSION_URL}/${id}/results/overall-categories/${studentId}`)
export const getQuestionTimeCategoriesResultsApi = (code: string, studentExamSessionId?: number) => {
    return api.get(`${EXAM_SESSION_URL}/${code}/results/question-times`, {
        params: {
            studentExamSessionId,
            ...idLinkAccountParam(),
        }
    });
};
export const getQuestionTimeCategoriesResultsTeacherApi = (id: number, studentId: number) => api.get(`${EXAM_SESSION_URL}/${id}/results/question-times/${studentId}`)
export const getLatestSessionApi = (code: string) => {
    return api.get(`${EXAM_SESSION_URL}/${code}/results/latest`, {
        params: {
            ...idLinkAccountParam(),
        }
    });
};

export const getStudentExamSessionsByIdsApi = (
    studentExamSessionIds: number[],
    params?: { page?: number; limit?: number }
) => {
    return api.post(`${EXAM_SESSION_URL}/student-sessions/by-ids`, studentExamSessionIds, {
        params: {
            ...params,
            ...idLinkAccountParam(),
        }
    });
};
