import { Role } from '@/utils/enums'

export interface ExamCommentAuthor {
  id: number | string
  name: string
  fullName?: string
  avatar?: string
  role?: Role | string
  isTeacher?: boolean
  badge?: string
  isAnonymous?: boolean
  useNickname?: boolean
  nickname?: string
  score?: number | null
  anonymousIndex?: number
  schoolName?: string
  topPercentile?: number | null
  formattedDisplayName?: string
}

export interface ExamCommentReply {
  id: number | string
  commentId?: number | string
  parentCommentId?: number | string
  replyToAuthorName?: string
  author: ExamCommentAuthor
  content: string
  imageUrl?: string
  isAnonymous?: boolean
  useNickname?: boolean
  showName?: boolean
  showAvatar?: boolean
  showSchool?: boolean
  showRankPercent?: boolean
  showScore?: boolean
  likesCount?: number
  dislikesCount?: number
  userReaction?: boolean | null
  isMyComment?: boolean
  isEdited?: boolean
  createdAt: string
  updatedAt?: string
}

export interface ExamComment {
  id: number | string
  author: ExamCommentAuthor
  content: string
  imageUrl?: string
  isAnonymous?: boolean
  useNickname?: boolean
  showName?: boolean
  showAvatar?: boolean
  showSchool?: boolean
  showRankPercent?: boolean
  showScore?: boolean
  likesCount?: number
  dislikesCount?: number
  userReaction?: boolean | null
  isBest?: boolean
  isMyComment?: boolean
  isEdited?: boolean
  createdAt: string
  updatedAt?: string
  questionNumber?: number
  taggedQuestion?: number | string
  parentCommentId?: number | string
  replies: ExamCommentReply[]
  replyCount?: number
  textbookId?: number
  chapterId?: number
}

export enum SortOption {
  Popular = 1,
  Newest = 2,
  Top20 = 3
}

export const TOP_PERCENTILE_THRESHOLD = 20
export const MAX_COMMENT_LENGTH = 500
export const CHAR_COUNTER_THRESHOLD = 300

export enum CommentMode {
  Real = 'real',
  Nickname = 'nickname',
  Anonymous = 'anonymous'
}

export interface PrivacyOptions {
  showName: boolean
  showAvatar: boolean
  showSchool: boolean
  showRankPercent: boolean
  showScore: boolean
}

export interface ExamCommentsProps {
  examSessionId?: number
  examCode?: string
  title?: string
  onClose?: () => void
  isDrawer?: boolean
  questions?: any[]
  textbookId?: number
  chapterId?: number
  role?: Role | string
  isStudent?: boolean
  isTeacher?: boolean
  onQuestionClick?: (qNum: string) => void
  studentScore?: number | null
  studentTopPercentile?: number | null
  studentSchoolName?: string | null
}

export interface ExamMentionUser {
  id: number
  userName?: string
  fullName?: string
  nickname?: string
  avatar?: string
  isTeacher?: boolean
  displayName: string
}
