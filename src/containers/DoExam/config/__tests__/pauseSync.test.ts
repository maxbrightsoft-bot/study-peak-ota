import { ExamStatus } from '@/utils/enums'
import { ExamSessionResponse } from '@/utils/types'
import { applyServerPause } from '../pauseSync'

const running = {
  status: ExamStatus.InProgress,
  lastPausedAt: '0001-01-01T00:00:00',
  lastResumedAt: '0001-01-01T00:00:00',
  totalPausedTime: 0,
  rowVersion: 'old',
  runningTime: 42
} as ExamSessionResponse
const serverPaused = {
  ...running,
  status: ExamStatus.Paused,
  lastPausedAt: '2026-12-08T03:27:49',
  rowVersion: 'new',
  runningTime: 1
} as ExamSessionResponse

describe('applyServerPause', () => {
  it('takes the pause the device missed (status and pause timing only)', () => {
    const next = applyServerPause(running, serverPaused, running.lastResumedAt)
    expect(next).toEqual({ ...running, status: ExamStatus.Paused, lastPausedAt: '2026-12-08T03:27:49', rowVersion: 'new' })
  })

  it('changes nothing when the server says the exam is not paused (any more)', () => {
    const server = { ...serverPaused, status: ExamStatus.InProgress }
    expect(applyServerPause(running, server, running.lastResumedAt)).toBe(running)
  })

  it('does not undo a resume that arrived while the status was being read', () => {
    const resumed = { ...running, lastResumedAt: '2026-12-08T03:29:20' }
    expect(applyServerPause(resumed, serverPaused, running.lastResumedAt)).toBe(resumed)
  })

  it('leaves an already paused exam and a missing exam alone', () => {
    const paused = { ...running, status: ExamStatus.Paused }
    expect(applyServerPause(paused, serverPaused, running.lastResumedAt)).toBe(paused)
    expect(applyServerPause(undefined, serverPaused, undefined)).toBeUndefined()
  })
})
