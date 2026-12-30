import { api } from '@/services/api/apiClient';
import { getIdLinkAccountForPopQuiz } from '@/utils/helpers';

const EXAM_URL = '/api/exam';
const POP_QUIZ_URL = '/api/pop-quiz';

export const getRecentPopQuizzesApi = (pageSize?: number) => {
    const idLinkAccount = getIdLinkAccountForPopQuiz();
    return api.get(`${POP_QUIZ_URL}/recent`, {
        params: {
            pageSize,
            ...(idLinkAccount ? { idLinkAccount } : {})
        }
    });
};

export const getPopQuizLiveStatusApi = () => {
    const idLinkAccount = getIdLinkAccountForPopQuiz();
    return api.get(`${POP_QUIZ_URL}/live-status`, {
        params: {
            ...(idLinkAccount ? { idLinkAccount } : {})
        }
    });
};

export const joinPopQuizApi = (code: string) =>
    api.post(`${EXAM_URL}/pop-quiz/join`, { code });

export const getMyPopQuizzesApi = () => {
    const idLinkAccount = getIdLinkAccountForPopQuiz();
    return api.get(`${POP_QUIZ_URL}/my`, {
        params: {
            ...(idLinkAccount ? { idLinkAccount } : {})
        }
    });
};

// create / start / end and change-correct-answer are Teacher/Student only: a pure Parent gets 403 (see isPureParent).
export const createPopQuizApi = (data: any) =>
    api.post(`${POP_QUIZ_URL}`, data);

export const startPopQuizSessionApi = (examId: number, courseIds: number[] = []) =>
    api.post(`${POP_QUIZ_URL}/${examId}/session`, { courseIds });

export const endPopQuizSessionApi = (examId: number, status: string | number) =>
    api.put(`${POP_QUIZ_URL}/${examId}/session/end`, { status });

// A pure Parent must send the child's idLinkAccount, else 403 ParentLinkRequired.
export const getExamByIdApi = (id: number) => {
    const idLinkAccount = getIdLinkAccountForPopQuiz();
    return api.get(`${EXAM_URL}/${id}`, {
        params: idLinkAccount ? { idLinkAccount } : undefined
    });
};

export const updatePopQuizAnswersApi = (examId: number, data: { questionId: number; questionAnswerType: number; correctAnswers?: number[]; correctTextualAnswers?: string[] }) =>
    api.put(`${EXAM_URL}/${examId}/change-correct-answer`, data);

