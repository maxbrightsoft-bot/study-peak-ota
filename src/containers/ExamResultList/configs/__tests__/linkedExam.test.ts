import { findLinkedExam } from '../linkedExam'

const groups: any = {
  '2026-12': [{ id: 1, code: 'aaa', studentExamSessionId: 11 }, { id: 1, code: 'aaa', studentExamSessionId: 12 }],
  '2026-11': [{ id: 2, examCode: 'bbb', studentExamSessionId: 21 }],
}

describe('findLinkedExam', () => {
  it('finds the attempt of the link before another attempt with the same code', () => {
    expect(findLinkedExam(groups, { code: 'aaa', studentExamSessionId: '12' })).toEqual({ exam: groups['2026-12'][1], groupIndex: 0 })
  })

  it('finds by code when the link has no attempt', () => {
    expect(findLinkedExam(groups, { code: 'bbb' })).toEqual({ exam: groups['2026-11'][0], groupIndex: 1 })
  })

  it('opens the attempt of the link when the list does not hold it but the code is known', () => {
    expect(findLinkedExam(groups, { code: 'aaa', studentExamSessionId: '99', id: '1' })).toEqual({
      exam: { historyType: 'Exam', code: 'aaa', studentExamSessionId: '99', id: '1' },
    })
  })

  it('stays on the list when nothing can be opened (old link without a code)', () => {
    expect(findLinkedExam(groups, { studentExamSessionId: '99', id: '1' })).toBeUndefined()
  })

  it('ignores an attempt with the same id but another code (other academy)', () => {
    expect(findLinkedExam(groups, { code: 'zzz', studentExamSessionId: '12' })).toEqual({
      exam: { historyType: 'Exam', code: 'zzz', studentExamSessionId: '12', id: undefined },
    })
  })
})
