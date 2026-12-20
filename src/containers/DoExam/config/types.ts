import { EarlierSheet } from "@/utils/helpers/answerBackupHistory"
import { ConfidenceLevel } from "../../../utils/enums";
import { ExamEditorType, ExamStatus, QuestionAnswerType } from "@/utils/enums"
import { CourseInfo } from "@/utils/types"


export type ExamResponse = {
    id?: number
    title: string
    duration: string
    type: ExamEditorType
    numberOfQuestion: number
    startTime: string
    code?: string
    createdAt?: string
    status?: ExamStatus
    lateStatus?: ExamStatus
    isLate: boolean
    startTimeSession: string
    lastAnswerTime: string
    rowVersion: string
}

export enum ScrollType {
    FIRST,
    PREV,
    NEXT,
    LAST
}

export type AnswerRequest = {
    questionId: number
    selectedAnswers?: number[]
    duration: number
    isStar: boolean
    confidence?: ConfidenceLevel
    answerTime: number
    textualAnswers?: string[]
    unit?: string
}

export type StudentExamResult = {
    title: string
    durationInMinutes: number
    startTime: string
    endTime: string
    score: number
    totalQuestions: number
    studentExamSessionId: number
    percentageAmongStudents: number
    questionSolvingOrderEfficiency?: number
    courses: CourseInfo[]
    code: string
}

export type StudentAnswerRequest = {
    lastAnswerTime: number
    questions: AnswerRequest[]
    totalAnswerTime?: number
    runningTime: number
    timezoneOffset?: number
    timezone?: string
}

export type QuestionResponse = {
    id: number
    answerCount: number
    selectedAnswers?: number[]
    textualAnswers?: string[]
    isStar: boolean
    confidence?: ConfidenceLevel
    duration: number
    score: number
    questionIndex?: number
    classAverageTime?: number
    answerTime: string
    questionOrder: number
    questionAnswerType: QuestionAnswerType
    questionGroupId: number
    unit?: string
    parentQuestionId?: number
    parentQuestionOrder?: number
}

export type StoredStudentAnswer = {
    lastAnswerTime: number
    questions: Question[]
    runningTime: number
    /** The server refused this content for good: not resent, kept until the 30-day sweep. */
    rejected?: boolean
    /** Guest backups: what late-answers needs to deliver them without a token (offline-answer-durability). */
    studentExamSessionId?: number
    code?: string
    domain?: string
    isLearningSpace?: boolean
    /** Device time (ms) of the write: the 30-day sweep ages by it. */
    writtenAt?: number
    /** What the unsent taps changed (answerBackupHistory). */
    earlier?: EarlierSheet[]
}
export type QuestionGroupResponse = {
    id: number
    page?: number
    articles: any
    questions: QuestionResponse[]
}
export type Question = {
    id: number
    answerCount: number
    selectedAnswers?: number[]
    textualAnswers?: string[]
    isStar: boolean
    confidence?: ConfidenceLevel
    duration: number
    score: number
    answerTime: number
    questionOrder: number
    questionIndex?: number
    questionAnswerType: QuestionAnswerType
    questionGroupId: number
    unit?: string
    parentQuestionId?: number
    parentQuestionOrder?: number
}

export enum ResolveType {
    Empty = -1,
    VeryLow = 2,
    Low = 4,
    Medium = 6,
    High = 8,
    VeryHigh = 10
}

export enum AnswerResponseSignal {
    Purple,
    Red,
    Yellow,
    Green,
    Black
}
export type ExamQuestion = {
    questionId: number
    answer?: number
    textualAnswers?: string[]
    confidence?: ConfidenceLevel
}

export type CategoryResponse = {
    id: number
    name: string
    totalQuestions: number
    totalCorrectQuestions: number
    totalAnsweredQuestions: number
    percentageAmongStudents: number
}
