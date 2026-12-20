import moment from 'moment'
import { ExamStatus } from '@/utils/enums'
import { ExamSessionResponse } from '@/utils/types'

type PauseTimes = Pick<ExamSessionResponse, 'lastPausedAt' | 'lastResumedAt'>

const toMs = (value?: string | null) => (value ? moment.utc(value).valueOf() : NaN)

// The newest of the times that exist; NaN (nothing to compare) when neither is there.
const lastChange = ({ lastPausedAt, lastResumedAt }: PauseTimes) => {
  const times = [toMs(lastPausedAt), toMs(lastResumedAt)].filter(time => !Number.isNaN(time))
  return times.length ? Math.max(...times) : NaN
}

/**
 * A pause or resume event older than the exam on the screen: the server may deliver quick ones out of order.
 * A late student's pause times are their own, so they can't be compared with the teacher's.
 */
export const isOutdatedPauseEvent = (state: ExamSessionResponse | undefined, event: PauseTimes): boolean =>
  !!state && !state.isLate && lastChange(event) < lastChange(state)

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
