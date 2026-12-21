export interface PublicResultExam {
  studentExamSessionId: number
  examSessionId: number
  examCode: string | null
  title: string | null
  startTime: string
  score: number | null
}

export interface PublicResultSummary {
  studentName: string
  academyName: string
  academyLogo: string | null
  expiresAt: string | null
  expiresInDays: number | null
  exams: PublicResultExam[]
}

export interface PublicResultBundleParams {
  studentExamSessionId: number
  parts?: string
}

export interface PublicResultNotesQuery {
  studentExamSessionId: number
  currentPage?: number
  pageSize?: number
  [key: string]: string | number | boolean | undefined
}

export interface PublicResultGoneBody {
  reason: 'revoked' | 'expired'
  expiredAt?: string | null
  revokedAt?: string | null
  academyName?: string
}
