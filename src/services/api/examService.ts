import { BASE_URL } from "../../utils/constants";
import { api } from "./apiClient";

const EXAM_SESSION_URL = `${BASE_URL}/api/examSession`;


export const getExamInfoByCodeApi = (code: string) =>
    api.get(`${EXAM_SESSION_URL}/${code}/info`);

export const joinExamByCodeApi = (code: string, auto: boolean = true) =>
    api.post(`${EXAM_SESSION_URL}/${code}/join`, null, {
        params: { auto }
    });

import { getIdLinkAccountForPopQuiz } from "../../utils/helpers";

export const getReceivedPopQuizzesApi = () => {
    const idLinkAccount = getIdLinkAccountForPopQuiz();
    return api.get(`${BASE_URL}/api/pop-quiz/received`, {
        params: {
            ...(idLinkAccount ? { idLinkAccount } : {})
        }
    });
};

export const getCheckStatusExam = (examCode: string, studentExamSessionId?: number) =>
    api.get(`${EXAM_SESSION_URL}/${examCode}/status`, {
        params: {
            studentExamSessionId
        }
    });

export const getExamCommentsApi = (
    examSessionId: number,
    params?: { currentPage?: number; pageSize?: number; sort?: any }
) =>
    api.get(`${EXAM_SESSION_URL}/${examSessionId}/comments`, { params });

export const getExamCommentRepliesApi = (examSessionId: number, commentId: number) =>
    api.get(`${EXAM_SESSION_URL}/${examSessionId}/comments/${commentId}/replies`);

export const getExamMentionUsersApi = (examSessionId: number) =>
    api.get(`${EXAM_SESSION_URL}/${examSessionId}/mentions`);

export const createExamCommentApi = (
    examSessionId: number,
    data: {
        content: string;
        imageUrl?: string;
        parentCommentId?: number;
        questionNumber?: number;
        isAnonymous?: boolean;
        useNickname?: boolean;
        showName?: boolean;
        showAvatar?: boolean;
        showSchool?: boolean;
        showRankPercent?: boolean;
        showScore?: boolean;
        textbookId?: number;
        chapterId?: number;
        mentionUserIds?: number[];
    }
) => api.post(`${EXAM_SESSION_URL}/${examSessionId}/comments`, data);

export const deleteExamCommentApi = (commentId: number) =>
    api.delete(`${EXAM_SESSION_URL}/comments/${commentId}`);

export const updateExamCommentApi = (
    commentId: number,
    data: {
        content: string;
        imageUrl?: string;
        showName?: boolean;
        showAvatar?: boolean;
        showSchool?: boolean;
        showRankPercent?: boolean;
        showScore?: boolean;
    }
) => api.put(`${EXAM_SESSION_URL}/comments/${commentId}`, data);

export const updateNicknameApi = (nickname: string) =>
    api.patch(`${BASE_URL}/api/user/profile/nickname`, { nickname });

export const updateSessionCommentIdentityApi = (
    examSessionId: number,
    isAnonymous: boolean,
    useNickname?: boolean,
    privacyOptions?: { showName?: boolean; showAvatar?: boolean; showSchool?: boolean; showRankPercent?: boolean; showScore?: boolean }
) =>
    api.patch(`${EXAM_SESSION_URL}/${examSessionId}/comments/identity-mode`, {
        isAnonymous,
        useNickname,
        showName: privacyOptions?.showName,
        showAvatar: privacyOptions?.showAvatar,
        showSchool: privacyOptions?.showSchool,
        showRankPercent: privacyOptions?.showRankPercent,
        showScore: privacyOptions?.showScore
    });

export const toggleExamCommentReactionApi = (commentId: number, isLike: boolean) =>
    api.post<{ likesCount: number; dislikesCount: number; userReaction: boolean | null }>(
        `${EXAM_SESSION_URL}/comments/${commentId}/reaction`,
        { isLike }
    );

export const canWriteExamCommentApi = (examSessionId: number) =>
    api.get<{ canWrite: boolean }>(`${EXAM_SESSION_URL}/${examSessionId}/comments/can-write`);
