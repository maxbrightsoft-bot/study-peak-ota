export type GuestAcademy = {
  name: string
  /** Empty for Study Space. */
  domain: string
  /** Full URL, or null/absent when the academy has no logo. */
  image?: string | null
  isLearningSpace: boolean
}

/** `GET guest-exams/academies` page (1-based `page`). */
export type GuestAcademyPage = {
  items: GuestAcademy[]
  page: number
  pageSize: number
  hasMore: boolean
}

export type GuestExamInfo = {
  code: string
  academyName: string
  examTitle: string
  subjectName?: string
  totalQuestions: number
  durationMinutes: number
}

export type GuestStartRequest = {
  fullName: string
  grade: number
  schoolName: string
  parentPhone: string
  studentPhone: string | null
  consent: boolean
  /** Persistent per-device key; never log it. */
  deviceKey: string
}

export type GuestStartResponse = {
  accessToken: string
  expiresAt: string
}

/** `POST guest-exams/{code}/resume` 200. */
export type GuestResumeResponse = {
  accessToken: string
  expiresAt: string
  /** Masked server-side. */
  maskedFullName: string
  exam: GuestExamInfo
}

export type GuestResultResponse = {
  examTitle: string
  earned: number
  total: number
  isProvisional: boolean
  answeredCount: number
  totalQuestions: number
  elapsedSeconds: number
  maskedParentPhone: string
}

export type GuestInfoFormValues = {
  fullName: string
  grade: number | ''
  schoolName: string
  parentPhone: string
  studentPhone: string
  consent: boolean
}

/** `POST /api/guest-exams/{code}/late-answers`: the `/answer` body plus proof of the attempt (device key + attempt id). */
export type GuestLateAnswersRequest = {
  /** The raw device key this guest started with. Never log it. */
  deviceKey: string
  studentExamSessionId: number
  lastAnswerTime?: number
  runningTime: number
  questions: unknown[]
  timezone: string
}

/** Where a late delivery goes: the attempt's code and academy (headers). */
export type GuestLateAnswersTarget = {
  code: string
  domain: string
  isLearningSpace: boolean
}
