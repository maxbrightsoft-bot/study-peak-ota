const DETAILS_PATH = /^(\/?student\/exam-results\/)details\/(?=[^/?#])/

/** Result messages link to `student/exam-results/details/{domain}`; the app has one route, `student/exam-results/{domain}`. */
export const normalizeExamResultPath = (path: string): string => path.replace(DETAILS_PATH, '$1')

/** Merged exams a result link asks to compare with, only for the attempts that link names. */
export const mergedIdsFor = (params: any, studentExamSessionId?: any): string | undefined => {
  if (!params?.mergedIds || !studentExamSessionId) return undefined
  const attemptIds = String(params.studentExamSessionIds ?? params.studentExamSessionId ?? '').split(',')
  return attemptIds.includes(String(studentExamSessionId)) ? String(params.mergedIds) : undefined
}
