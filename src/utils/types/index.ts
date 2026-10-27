import { ConfidenceLevel } from "../enums";
import { JSX } from 'react'
import { OrderBy } from '../enums'

export type PagingResponse = {
  page: number
  limit: number
  totalItems: number
  totalPages: number
}

export type Notification = {
  id: number;
  name: string;
  content: string;
  type?: number;
  createdAt: string;
  notificationTypes: any;
  isNote?: boolean;
  isExamComment?: boolean;
  examSessionId?: number;
  examCode?: string;
  commentId?: number;
  parentCommentId?: number | null;
};

export type AnswerRequest = {
  questionId: number
  selectedAnswers?: number[]
  duration: number
  isStar: boolean
  confidence?: ConfidenceLevel
  answerTime: number
  textualAnswers?: string[]
  unit?: string
  isActivelyAnswered?: boolean
}

export type StudentAnswerRequest = {
  lastAnswerTime: number
  questions: AnswerRequest[]
  totalAnswerTime?: number
  runningTime?: number
  timezoneOffset?: number
  timezone?: string
}

export type Option = {
  label: string
  value: any
}

export type LanguageResponse = {
  code: string
  name: string
  fullName: string
  shortName: string
  nativeName: string
  image: string
  momentLangCode: string
}

export type Action<T> = {
  label: string
  startIcon?: JSX.Element
  endIcon?: JSX.Element
  style?: any
  textStyle?: any
  onPress?: any
}

export interface BaseSearchQuery<T> {
  textSearch?: string
  currentPage?: number
  pageSize?: number
  sortColumnDirection?: OrderBy
  sortColumnName?: T
}

export enum PrintState {
    Default,
    Printing,
    Pending,
    Printed
}

export * from './academy'
export * from './pusher'
export * from './login'
export * from './user'
export * from './textbook'
export * from './chat'
export * from './exam'
export * from './note'
export * from './subjects'

export { QuestionResponse, QuestionGroupResponse, ArticleResponse } from './exam'