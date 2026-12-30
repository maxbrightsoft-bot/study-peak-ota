import type { AcademyResponse } from '@/utils/types'

export type JoinExamAfterSwitchDeps = {
  currentDomain?: string | null
  /** The header's academy switch: resolves true once the exam's academy session is in place. */
  switchAcademy: (academy: AcademyResponse) => Promise<boolean>
  joinExam: (code: string) => Promise<unknown>
}

/**
 * Pusher start/restart-exam: moves to the exam's academy first. A switch that failed (it showed its own error) leaves
 * the user in the current academy, where the exam must not be joined. Resolves true once the exam was joined.
 */
export const joinExamAfterSwitch = async (
  code: string,
  academy: AcademyResponse,
  deps: JoinExamAfterSwitchDeps
): Promise<boolean> => {
  if (deps.currentDomain !== academy.domain && !(await deps.switchAcademy(academy))) return false
  await deps.joinExam(code)
  return true
}
