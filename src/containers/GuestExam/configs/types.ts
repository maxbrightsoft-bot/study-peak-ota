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
  /** True: when the last attempt is over and may be repeated, start the next one. */
  retake?: boolean
}

// `attemptNumber` (1-based) and the other retake fields below are absent on older servers.
export type GuestStartResponse = {
  accessToken: string
  expiresAt: string
  attemptNumber?: number
  /** An unstarted retake behind a finished attempt: open the result instead of joining. Absent on older servers. */
  showResult?: boolean
}

/** `POST guest-exams/retake` 200. */
export type GuestRetakeResponse = GuestStartResponse

/** `POST guest-exams/{code}/resume` 200. */
export type GuestResumeResponse = {
  accessToken: string
  expiresAt: string
  /** Masked server-side. */
  maskedFullName: string
  exam: GuestExamInfo
  attemptNumber?: number
  /** Same meaning as on the start response. */
  showResult?: boolean
}

/** A finished attempt; `isSelected` marks the one that counts for the score. */
export type GuestAttempt = {
  studentExamSessionId: number
  attemptNumber: number
  earned: number
  total: number
  isProvisional: boolean
  isSelected: boolean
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
  attemptNumber?: number
  canRetake?: boolean
  /** Absent means a normal exam. */
  isPopQuiz?: boolean
  /** The exam has ended and at least two attempts are finished. */
  canSelect?: boolean
  /** Finished attempts, newest first. */
  attempts?: GuestAttempt[]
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
