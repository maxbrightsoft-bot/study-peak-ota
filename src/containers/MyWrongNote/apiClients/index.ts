import { api } from "@/services/api/apiClient"
import { BASE_URL } from "@/utils/constants"
import { getIdLinkAccount } from "@/utils/helpers"
import {
    ExamThreadResponse,
    MyExamDetailQuery,
    MyExamDetailResponse,
    MyExamListResponse,
    MyExamsQuery,
    MyExamTotalsResponse,
    MyWrongNoteSummaryResponse
} from "../configs/types"

const MY_WRONG_NOTE_URL = `${BASE_URL}/api/my-wrong-note`

export const getMyWrongNoteSummaryApi = () => {
    const idLinkAccount = getIdLinkAccount()
    return api.get<MyWrongNoteSummaryResponse>(`${MY_WRONG_NOTE_URL}/summary`, {
        params: idLinkAccount ? { idLinkAccount } : undefined
    })
}

export const getMyWrongNoteExamsApi = (query: MyExamsQuery) => {
    const idLinkAccount = getIdLinkAccount()
    return api.get<MyExamListResponse>(`${MY_WRONG_NOTE_URL}/exams`, {
        params: {
            ...query,
            ...(idLinkAccount ? { idLinkAccount } : {})
        }
    })
}

export const getMyWrongNoteExamTotalsApi = () => {
    const idLinkAccount = getIdLinkAccount()
    return api.get<MyExamTotalsResponse>(`${MY_WRONG_NOTE_URL}/exams/totals`, {
        params: idLinkAccount ? { idLinkAccount } : undefined
    })
}

export const getMyWrongNoteExamApi = (
    examSessionId: number,
    query?: MyExamDetailQuery
) => {
    const idLinkAccount = getIdLinkAccount()
    return api.get<MyExamDetailResponse>(
        `${MY_WRONG_NOTE_URL}/exams/${examSessionId}`,
        {
            params: {
                ...query,
                ...(idLinkAccount ? { idLinkAccount } : {})
            }
        }
    )
}

export const getExamThreadApi = (
    studentExamSessionId: number,
    questionId: number
) =>
    api.get<ExamThreadResponse>(`${BASE_URL}/api/conversation/exam-thread`, {
        params: { studentExamSessionId, questionId }
    })
