import { BaseSearchQuery } from "."
import { NoteSortColumn, NoteType } from "../enums"

/** Teacher review state of a student note (server NoteReviewStatus). */
export enum NoteReviewStatus {
  Pending = 0,
  Approved = 1,
  Rejected = 2
}

export type NoteResponse = {
  id: number
  content: string
  fullName: string
  email: string
  questionId?: number
  parentQuestionId?: number
  questionOrder?: number
  parentQuestionOrder?: number
  questionGroupIndex?: number
  createdAt?: string
  categoryName?: string
  examSessionId?: number
  userId: number;
  isOwned: boolean;
  type?: NoteType
  sender: NoteUserInfo
  imageUrl?: string
  title?: string
  page?: number
  score: number
  subjectName?: string
  receiver?: NoteUserInfo
  receivers?: NoteUserInfo[]
  totalUsers: number
  isMentionAll: boolean
  isStudentNote: boolean
  mentionUsers: MentionUser[]
  questionTypeName?: string
  /** 1-based order among the student's notes of this question (server, 2026-11-03 contract) */
  questionNoteOrder?: number | null
  reviewStatus?: NoteReviewStatus
  rejectReason?: string | null
  studentEditedAt?: string | null
  reviewedAt?: string | null
  studentExamSessionId?: number | null
  studentTextbookSessionId?: number | null
}

export type GroupedNoteResponse = {
  subjectName: string
  categoryName: string
  latestScore?: number
  latestCreatedAt: string
  totalNotes: number
  notes: NoteResponse[]
}

export type MentionUser = {
  fullName: string
  email: string
}

export type NoteUserInfo = {
  id: number
  email: string
  fullName: string
  grade?: number
  gradeYear?: number
  phoneNumber?: string
  parentPhoneNumber?: string
  schoolName?: string
}

export type NoteRequest = {
  examSessionId?: number
  courseId?: number
  questionId?: number
  studentId?: number
  student?: any
  content: string
  type?: NoteType
  noteUserIds?: number[]
  users?: any[]
  mentionIds?: number[]
  isMentionAll?: boolean
  studentExamSessionId?: any
  studentTextbookSessionId?: number
  imageUrl?: string
  /** Student exam note: always insert a new note (without it the server appends to the question's first note). */
  asNewNote?: boolean
}

export interface NoteSearchQuery extends BaseSearchQuery<NoteSortColumn> {
  examCode?: string
  studentId?: number
  examSessionId?: number
  IsOwned?: boolean
  studentExamSessionId?: string
  studentTextbookSessionId?: number
  types?: NoteType[]
  subjectNames?: string[]
  categoryNames?: string[]
  examTypes?: number[]
  startDate?: string
  endDate?: string
  hasIncorrectOrImage?: boolean
  questionId?: number
  idLinkAccount?: number
}