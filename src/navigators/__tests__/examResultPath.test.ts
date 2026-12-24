import { mergedIdsFor, normalizeExamResultPath } from '../examResultPath'

describe('normalizeExamResultPath', () => {
  it('turns the app link of a result message into the exam list route, query untouched', () => {
    expect(normalizeExamResultPath('student/exam-results/details/acme?studentExamSessionId=5&code=a1')).toBe(
      'student/exam-results/acme?studentExamSessionId=5&code=a1'
    )
  })

  it('keeps a leading slash', () => {
    expect(normalizeExamResultPath('/student/exam-results/details/acme')).toBe('/student/exam-results/acme')
  })

  it('leaves the short link and an academy called "details" alone', () => {
    expect(normalizeExamResultPath('student/exam-results/acme?code=a1')).toBe('student/exam-results/acme?code=a1')
    expect(normalizeExamResultPath('student/exam-results/details?code=a1')).toBe('student/exam-results/details?code=a1')
  })
})

describe('mergedIdsFor', () => {
  const params = { studentExamSessionIds: '1169,155', mergedIds: '1236,1237' }

  it('applies to the attempts named by the link', () => {
    expect(mergedIdsFor(params, 1169)).toBe('1236,1237')
    expect(mergedIdsFor(params, '155')).toBe('1236,1237')
  })

  it('does not apply to another exam opened from the list, or to part of a number', () => {
    expect(mergedIdsFor(params, 15)).toBeUndefined()
    expect(mergedIdsFor(params, undefined)).toBeUndefined()
  })

  it('is absent for a link without merged exams', () => {
    expect(mergedIdsFor({ studentExamSessionIds: '1169' }, 1169)).toBeUndefined()
    expect(mergedIdsFor(undefined, 1169)).toBeUndefined()
  })
})
