import { isExamResultDeepLinkPath, resolveExamResultTarget } from '../examResultLinking'
import { Routes } from '../RouteName'

describe('examResultLinking', () => {
  test('matches exam-results list deep link without misrouting to detail', () => {
    const path = 'student/exam-results/my-academy?code=EX123&studentExamSessionId=45'
    expect(isExamResultDeepLinkPath(path)).toBe(true)
    expect(resolveExamResultTarget(path)).toEqual({
      isDetail: false,
      targetScreen: Routes.Auth.ExamResultList,
      normalizedPath: path,
    })
  })

  test('matches exam-results/details deep link to ExamResult', () => {
    const path = 'student/exam-results/details/my-academy?studentExamSessionIds=10,11&isCheckLinkAccount=true&idSuperStudent=77'
    expect(isExamResultDeepLinkPath(path)).toBe(true)
    expect(resolveExamResultTarget(path)).toEqual({
      isDetail: true,
      targetScreen: Routes.Auth.ExamResult,
      normalizedPath: path,
    })
  })

  test('normalizes legacy singular student/exam-result path to details route', () => {
    const path = 'student/exam-result/my-academy?examCode=EX1'
    expect(isExamResultDeepLinkPath(path)).toBe(true)
    expect(resolveExamResultTarget(path)).toEqual({
      isDetail: true,
      targetScreen: Routes.Auth.ExamResult,
      normalizedPath: 'student/exam-results/details/my-academy?examCode=EX1',
    })
  })

  test('ignores unrelated paths', () => {
    expect(isExamResultDeepLinkPath('pop-quiz/ABC')).toBe(false)
    expect(isExamResultDeepLinkPath('student/requests/my-academy')).toBe(false)
  })
})
