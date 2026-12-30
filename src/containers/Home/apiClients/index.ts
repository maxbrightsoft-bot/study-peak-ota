import { api } from "@/services/api/apiClient";
import { BASE_URL } from "@/utils/constants";
import { NoteType } from "@/utils/enums";
import { getIdLinkAccount } from "@/utils/helpers";

const COURSE_EXAM_SESSION_URL = `${BASE_URL}/api/course/exam-sessions`;
const UNATTACHED_EXAM_SESSION_URL = `${BASE_URL}/api/course/unattached-exam-sessions`;
const EXAM_SESSION_URL = `${BASE_URL}/api/examsession`;
const LESSON_URL = `${BASE_URL}/api/lesson`;
const SOCIAL_URL = `${BASE_URL}/api/sociallink`;
const NOTIFICATION_URL = `${BASE_URL}/api/notification`;
const ANNOUNCEMENT_URL = `${BASE_URL}/api/announcements`;
const NOTES_URL = `${BASE_URL}/api/notes`;

export const apiJoinExam = (code: any) => api.post(`${EXAM_SESSION_URL}/${code}/join`,)
export const getExamInfoApi = (code: any) => api.get(`${EXAM_SESSION_URL}/${code}/info`,)

export const getLessonsApi = (startDate: string, endDate: string) => api.get(`${LESSON_URL}`, { params: { startDate, endDate } })

export const getCheckInLessonsApi = (lessonId: number) => api.post(`${LESSON_URL}/${lessonId}`)

export const getListSocialLinkApi = () => api.get(`${SOCIAL_URL}`)

export const getListNotificationApi = (query: any) => {
  const idLinkAccount = getIdLinkAccount();
  return api.get(`${NOTIFICATION_URL}`, {
    params: {
      ...query,
      ...(idLinkAccount ? { idLinkAccount } : {})
    }
  });
};

export const getStudentAnnouncementsApi = (query?: any) => api.get(`${ANNOUNCEMENT_URL}`, { params: query })
export const getTotalNumberUnreadAnnouncementsApi = () => api.get(`${ANNOUNCEMENT_URL}/unread`)
export const markAsReadAnnouncementsApi = () => api.post(`${ANNOUNCEMENT_URL}/mark-as-read`)
export const markAsReadAnnouncementByIdApi = (id: number) => api.post(`${ANNOUNCEMENT_URL}/${id}/mark-as-read`)

export const getListNotificationByIdApi = (id: number) => api.get(`${NOTIFICATION_URL}/${id}`)

export const getInfoAcademyApi = (startDate: string, endDate: string) => api.get(`${LESSON_URL}/total-count`, { params: { startDate, endDate } })

export const getListNoteApi = (query: any) => {
  const idLinkAccount = getIdLinkAccount();
  return api.get(`${NOTES_URL}`, {
    params: {
      types: [NoteType.ToStudent],
      type: NoteType.ToStudent,
      ...query,
      ...(idLinkAccount ? { idLinkAccount } : {})
    }
  });
};
export const getNoteByIdApi = (id: number) => {
  const idLinkAccount = getIdLinkAccount();
  return api.get(`${NOTES_URL}/${id}`, {
    params: {
      ...(idLinkAccount ? { idLinkAccount } : {})
    }
  });
};

export const getListCommentApi = (noteId: number, params?: any) => {
  const idLinkAccount = getIdLinkAccount();
  return api.get(`${NOTES_URL}/${noteId}/comments`, {
    params: {
      ...params,
      ...(idLinkAccount ? { idLinkAccount } : {})
    }
  });
};

export const postCommentApi = (noteId: number, data: any) =>
    api.post(`${NOTES_URL}/${noteId}/comments`, data)

export const updateCommentApi = (noteId: number, commentId: number, data: any) =>
    api.put(`${NOTES_URL}/${noteId}/comments/${commentId}`, data)

export const deleteCommentApi = (noteId: number, commentId: number) =>
    api.delete(`${NOTES_URL}/${noteId}/comments/${commentId}`)

export const getListExamApi = (query: any) => {
  const idLinkAccount = getIdLinkAccount();
  return api.get(`${COURSE_EXAM_SESSION_URL}`, {
    params: {
      ...query,
      ...(idLinkAccount ? { idLinkAccount } : {})
    }
  });
};

export const getUnattachedExamApi = (query?: any) =>
    api.get(`${UNATTACHED_EXAM_SESSION_URL}`, {
        params: {
            ...query,
        }
    })

export const joinExamApi = (examCode: string) => api.post(`${EXAM_SESSION_URL}/${examCode}/join`);
