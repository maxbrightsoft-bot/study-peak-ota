import { ExamStatus } from '@/utils/enums'
import { ExamSessionResponse } from '@/utils/types'

/**
 * The exam after the server reported a pause this device missed (it was offline when the teacher paused).
 * Takes only what the teacher's pause event would have brought. `resumedAtBefore` is the local `lastResumedAt`
 * when the server was asked: a resume event that arrived meanwhile is newer and is kept.
 */
export const applyServerPause = (
  state: ExamSessionResponse | undefined,
  server: ExamSessionResponse | undefined,
  resumedAtBefore: string | undefined
): ExamSessionResponse | undefined => {
  if (!state || server?.status !== ExamStatus.Paused) return state
  if (state.status === ExamStatus.Paused || state.lastResumedAt !== resumedAtBefore) return state
  return {
    ...state,
    status: server.status,
    lastPausedAt: server.lastPausedAt,
    lastResumedAt: server.lastResumedAt,
    totalPausedTime: server.totalPausedTime,
    rowVersion: server.rowVersion || state.rowVersion
  }
}
