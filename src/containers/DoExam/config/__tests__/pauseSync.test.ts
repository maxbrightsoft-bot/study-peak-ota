import { ExamStatus } from '@/utils/enums'
import { ExamSessionResponse } from '@/utils/types'
import { applyServerPause, isOutdatedPauseEvent } from '../pauseSync'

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

describe('isOutdatedPauseEvent', () => {
  const min = '0001-01-01T00:00:00'
  const at = (pausedAt: string, resumedAt: string) => ({ lastPausedAt: pausedAt, lastResumedAt: resumedAt })
  const firstPause = at('2026-12-10T10:00:00', min)
  const resumed = { ...running, ...at('2026-12-10T10:00:00', '2026-12-10T10:00:05') }

  it('drops a pause that arrives after its resume', () => {
    expect(isOutdatedPauseEvent(resumed, firstPause)).toBe(true)
  })

  it('keeps the first pause', () => {
    expect(isOutdatedPauseEvent({ ...running, ...at(min, min) }, firstPause)).toBe(false)
  })

  it('keeps the first pause after a restart', () => {
    const restarted = { ...running, ...at(min, min) }
    expect(isOutdatedPauseEvent(restarted, at('2026-12-10T09:00:00', min))).toBe(false)
  })

  it('keeps a newer pause', () => {
    expect(isOutdatedPauseEvent(resumed, at('2026-12-10T10:00:09', '2026-12-10T10:00:05'))).toBe(false)
  })

  it('keeps the same event again, in another time format', () => {
    expect(isOutdatedPauseEvent(resumed, at('2026-12-10T10:00:00Z', '2026-12-10T10:00:05Z'))).toBe(false)
  })

  it('never drops an event for a late student', () => {
    expect(isOutdatedPauseEvent({ ...resumed, isLate: true }, firstPause)).toBe(false)
  })

  it('drops an older pause when the resume time is missing on both', () => {
    const state = { ...running, lastPausedAt: '2026-12-10T10:00:09', lastResumedAt: undefined } as unknown as ExamSessionResponse
    expect(isOutdatedPauseEvent(state, { lastPausedAt: '2026-12-10T10:00:00', lastResumedAt: undefined } as unknown as ExamSessionResponse)).toBe(true)
  })

  it('keeps an event when there is nothing to compare', () => {
    expect(isOutdatedPauseEvent(undefined, firstPause)).toBe(false)
    expect(isOutdatedPauseEvent(resumed, {} as ExamSessionResponse)).toBe(false)
  })
})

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
