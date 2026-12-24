import { ExamSessionResponse } from '@/utils/types'

type LinkParams = { code?: string; studentExamSessionId?: any; id?: any }

/** The exam a result link opens. Undefined = stay on the list: without a code the result cannot be loaded. */
export const findLinkedExam = (
  groups: Record<string, ExamSessionResponse[]>,
  { code, studentExamSessionId, id }: LinkParams
): { exam: ExamSessionResponse; groupIndex?: number } | undefined => {
  const find = (isMatch: (exam: ExamSessionResponse) => boolean) => {
    for (const [groupIndex, exams] of Object.values(groups).entries()) {
      const exam = exams.find(isMatch)
      if (exam) return { exam, groupIndex }
    }
  }

  const isCode = (exam: ExamSessionResponse) => exam.code === code || exam.examCode === code

  if (studentExamSessionId) {
    // Attempt ids repeat across academies: the code has to match too when the link has one
    const attempt = find(exam => String(exam.studentExamSessionId) === String(studentExamSessionId) && (!code || isCode(exam)))
    if (attempt) return attempt
  } else if (code) {
    const sameCode = find(isCode)
    if (sameCode) return sameCode
  }
  return code ? { exam: { historyType: 'Exam', code, studentExamSessionId, id } as ExamSessionResponse } : undefined
}
