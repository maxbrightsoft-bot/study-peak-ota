import { Routes } from './RouteName'

const EXAM_RESULT_DETAIL_RE = /student\/exam-results\/details(?:\/|\?|$)|student\/exam-result(?:\/|\?|$)/
const EXAM_RESULT_LIST_RE = /student\/exam-results(?:\/|\?|$)/
const SINGULAR_EXAM_RESULT_RE = /student\/exam-result(?=\/|\?|$)/

export const isExamResultDeepLinkPath = (path: string): boolean =>
  EXAM_RESULT_DETAIL_RE.test(path) || EXAM_RESULT_LIST_RE.test(path)

export const resolveExamResultTarget = (path: string) => {
  const isDetail = EXAM_RESULT_DETAIL_RE.test(path)
  return {
    isDetail,
    targetScreen: isDetail ? Routes.Auth.ExamResult : Routes.Auth.ExamResultList,
    normalizedPath: SINGULAR_EXAM_RESULT_RE.test(path)
      ? path.replace(SINGULAR_EXAM_RESULT_RE, 'student/exam-results/details')
      : path,
  }
}
