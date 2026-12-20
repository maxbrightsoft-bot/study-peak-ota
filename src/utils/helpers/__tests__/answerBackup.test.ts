import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  BACKUP_MAX_AGE_MS,
  addActiveQuestion,
  dropDeliveredActiveQuestions,
  withBackupKeyLock,
  backupAfterSend,
  classifyAnswerOutcome,
  isBackupKeyActive,
  isPendingBackup,
  markBackupKeyActive,
  runBackupFlight,
  settleBackup,
  shouldSweepBackup,
  waitForBackupFlight
} from '../answerBackup'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)

const httpError = (status: number) => ({ response: { status } })

describe('classifyAnswerOutcome', () => {
  it('status 1 is delivered', () => expect(classifyAnswerOutcome({ data: { status: 1 } })).toBe('delivered'))

  it('status 0 is rejected', () => expect(classifyAnswerOutcome({ data: { status: 0, message: 'x' } })).toBe('rejected'))

  it.each([404, 410, 420])('HTTP %i is rejected', status => expect(classifyAnswerOutcome(undefined, httpError(status))).toBe('rejected'))

  it.each([401, 403, 500, 502, 503])('HTTP %i is retried', status => expect(classifyAnswerOutcome(undefined, httpError(status))).toBe('retry'))

  it.each(['InvalidDeviceKey', 'InvalidStudentExamSessionId'])('400 %s (malformed late-answers body) is rejected', message =>
    expect(classifyAnswerOutcome(undefined, { response: { status: 400, data: { message } } })).toBe('rejected'))

  it('any other 400 is retried', () =>
    expect(classifyAnswerOutcome(undefined, { response: { status: 400, data: { message: 'Other' } } })).toBe('retry'))

  it('429 is throttled: kept, and the flusher stops its run', () => {
    expect(classifyAnswerOutcome(undefined, httpError(429))).toBe('throttled')
    expect(backupAfterSend({ lastAnswerTime: 1, questions: [{}] }, 1, 'throttled')).toBe('keep')
  })

  it('a paused exam is temporary: HTTP 423, or any response whose errorKey is ExamHasPaused, is retried', () => {
    const paused = { status: 423, title: 'Paused', traceId: 't', errorKey: 'ExamHasPaused' }
    expect(classifyAnswerOutcome(undefined, { response: { status: 423, data: paused } })).toBe('retry')
    expect(classifyAnswerOutcome(undefined, httpError(423))).toBe('retry')
    expect(classifyAnswerOutcome(undefined, { response: { status: 420, data: { errorKey: 'ExamHasPaused' } } })).toBe('retry')
    expect(classifyAnswerOutcome(undefined, { response: { status: 400, data: { errorKey: 'ExamHasPaused' } } })).toBe('retry')
    expect(classifyAnswerOutcome({ data: { status: 0, errorKey: 'ExamHasPaused' } })).toBe('retry')
  })

  it('a 420 ExamHasFinished (answer after the finish / end) is rejected', () =>
    expect(classifyAnswerOutcome(undefined, { response: { status: 420, data: { status: 420, errorKey: 'ExamHasFinished' } } })).toBe('rejected'))

  it('only status 1 is delivered: any other 2xx body (captive-portal HTML, {}, empty) is retried', () => {
    expect(classifyAnswerOutcome({ data: '<html><body>Login to Wi-Fi</body></html>' })).toBe('retry')
    expect(classifyAnswerOutcome({ data: {} })).toBe('retry')
    expect(classifyAnswerOutcome({ data: '' })).toBe('retry')
    expect(classifyAnswerOutcome({})).toBe('retry')
    expect(classifyAnswerOutcome({ data: { status: 2 } })).toBe('retry')
  })

  it('no response (network error, timeout, failed refresh) is retried', () => {
    expect(classifyAnswerOutcome(undefined, new Error('Network Error'))).toBe('retry')
    expect(classifyAnswerOutcome(undefined, { code: 'ECONNABORTED' })).toBe('retry')
  })

  it('no response and no error is retried', () => expect(classifyAnswerOutcome(undefined)).toBe('retry'))
})

describe('backupAfterSend', () => {
  const stored = { lastAnswerTime: 100, questions: [{ id: 1 }] }

  it('removes a delivered backup only when it is the content that was sent', () => {
    expect(backupAfterSend(stored, 100, 'delivered')).toBe('remove')
    expect(backupAfterSend({ ...stored, lastAnswerTime: 200 }, 100, 'delivered')).toBe('keep')
  })

  it('marks a rejected backup only when it is the content that was sent', () => {
    expect(backupAfterSend(stored, 100, 'rejected')).toBe('mark-rejected')
    expect(backupAfterSend({ ...stored, lastAnswerTime: 200 }, 100, 'rejected')).toBe('keep')
  })

  it('keeps it on a temporary failure', () => expect(backupAfterSend(stored, 100, 'retry')).toBe('keep'))

  it('does nothing when there is no backup any more', () => expect(backupAfterSend(null, 100, 'delivered')).toBe('keep'))
})

describe('settleBackup', () => {
  beforeEach(() => AsyncStorage.clear())

  it('removes the delivered backup and its rollback', async () => {
    await AsyncStorage.setItem('rc.1.AB.7', JSON.stringify({ lastAnswerTime: 100, questions: [{ id: 1 }] }))
    await AsyncStorage.setItem('rb.1.AB.7', '{}')
    await settleBackup('rc.1.AB.7', 100, 'delivered', 'rb.1.AB.7')
    expect(await AsyncStorage.getAllKeys()).toEqual([])
  })

  it('keeps a newer backup written while the older one was in flight', async () => {
    await AsyncStorage.setItem('rc.1.AB.7', JSON.stringify({ lastAnswerTime: 200, questions: [{ id: 1 }] }))
    await settleBackup('rc.1.AB.7', 100, 'delivered')
    expect(JSON.parse((await AsyncStorage.getItem('rc.1.AB.7')) || '{}').lastAnswerTime).toBe(200)
  })

  it('marks a rejected backup and keeps its answers', async () => {
    await AsyncStorage.setItem('grc.AB.x', JSON.stringify({ lastAnswerTime: 100, questions: [{ id: 1 }] }))
    await settleBackup('grc.AB.x', 100, 'rejected')
    expect(JSON.parse((await AsyncStorage.getItem('grc.AB.x')) || '{}')).toEqual({ lastAnswerTime: 100, questions: [{ id: 1 }], rejected: true })
  })

  it('a rejected backup is stored without its history', async () => {
    const sheet = (t: number) => ({ lastAnswerTime: t, runningTime: 1, questions: [{ id: 1 }] })
    await AsyncStorage.setItem('grc.AB.x', JSON.stringify({ ...sheet(300), earlier: [sheet(100), sheet(200)] }))
    await settleBackup('grc.AB.x', 300, 'rejected')
    const after = JSON.parse((await AsyncStorage.getItem('grc.AB.x')) || '{}')
    expect(after.rejected).toBe(true)
    expect(after).not.toHaveProperty('earlier')
  })

  it('keeps the backup untouched on a temporary failure', async () => {
    const raw = JSON.stringify({ lastAnswerTime: 100, questions: [{ id: 1 }] })
    await AsyncStorage.setItem('grc.AB.x', raw)
    await settleBackup('grc.AB.x', 100, 'retry')
    expect(await AsyncStorage.getItem('grc.AB.x')).toBe(raw)
  })

  it('keeps a newer sheet written while it is between its read and its write', async () => {
    const key = 'rc.1.AB.7'
    await AsyncStorage.setItem(key, JSON.stringify({ lastAnswerTime: 1, questions: [{ id: 1 }] }))
    const originalGet = AsyncStorage.getItem
    let release: () => void = () => {}
    AsyncStorage.getItem = async (k: string) => {
      const value = await originalGet(k)
      await new Promise<void>(resolve => { release = resolve })
      return value
    }
    try {
      const settling = settleBackup(key, 1, 'delivered')
      await new Promise(resolve => setTimeout(resolve, 5))
      const writing = withBackupKeyLock(key, () => AsyncStorage.setItem(key, JSON.stringify({ lastAnswerTime: 2, questions: [{ id: 1 }] })))
      await new Promise(resolve => setTimeout(resolve, 5))
      release()
      await Promise.all([settling, writing])
    } finally {
      AsyncStorage.getItem = originalGet
    }
    expect(JSON.parse((await AsyncStorage.getItem(key)) || '{}').lastAnswerTime).toBe(2)
  })

  describe('refused because the exam is over', () => {
    const KEY = 'rc.1.AB.7'
    const question = (answer: number) => ({ id: 1, selectedAnswers: [answer], duration: 1000, answerTime: 100 })
    const refused = {
      lastAnswerTime: 200,
      runningTime: 2000,
      questions: [question(3)],
      earlier: [{ lastAnswerTime: 100, runningTime: 10, questions: [question(2)] }]
    }
    const stored = async () => JSON.parse((await AsyncStorage.getItem(KEY)) || 'null')

    it('gives way to the last sheet before the end (running time at least its durations)', async () => {
      await AsyncStorage.setItem(KEY, JSON.stringify(refused))
      expect(await settleBackup(KEY, 200, 'rejected', undefined, 150)).toBe(true)
      expect(await stored()).toEqual({ lastAnswerTime: 100, runningTime: 1000, questions: [question(2)] })
    })

    it('leaves a newer answer alone', async () => {
      const newer = { ...refused, lastAnswerTime: 300 }
      await AsyncStorage.setItem(KEY, JSON.stringify(newer))
      expect(await settleBackup(KEY, 200, 'rejected', undefined, 150)).toBe(false)
      expect(await stored()).toEqual(newer)
    })

    it('is marked rejected when nothing is in time', async () => {
      await AsyncStorage.setItem(KEY, JSON.stringify(refused))
      expect(await settleBackup(KEY, 200, 'rejected', undefined, 99)).toBe(false)
      expect((await stored()).rejected).toBe(true)
    })
  })
})

describe('sweep rules', () => {
  const now = Date.UTC(2026, 11, 8)
  const fresh = { lastAnswerTime: now - 1000, questions: [{ id: 1 }] }

  it('a fresh undelivered backup is pending and never swept', () => {
    expect(isPendingBackup(fresh, now)).toBe(true)
    expect(shouldSweepBackup(fresh, now)).toBe(false)
  })

  it('a rejected backup is not pending but stays until 30 days after its last write', () => {
    expect(isPendingBackup({ ...fresh, rejected: true }, now)).toBe(false)
    expect(shouldSweepBackup({ ...fresh, rejected: true }, now)).toBe(false)
    expect(shouldSweepBackup({ ...fresh, rejected: true, lastAnswerTime: now - BACKUP_MAX_AGE_MS - 1 }, now)).toBe(true)
  })

  it('anything older than 30 days after its last write is swept', () => {
    const old = { ...fresh, lastAnswerTime: now - BACKUP_MAX_AGE_MS - 1 }
    expect(isPendingBackup(old, now)).toBe(false)
    expect(shouldSweepBackup(old, now)).toBe(true)
  })

  it('ages by the local write time (writtenAt), not the server-adjusted lastAnswerTime', () => {
    // Device clock far ahead of the server: lastAnswerTime looks 40 days old, but it was written just now.
    const aheadNow = now + 40 * 24 * 3600 * 1000
    const writtenNow = { ...fresh, writtenAt: aheadNow - 1000 }
    expect(isPendingBackup(writtenNow, aheadNow)).toBe(true)
    expect(shouldSweepBackup(writtenNow, aheadNow)).toBe(false)
    expect(shouldSweepBackup({ ...fresh, writtenAt: now - BACKUP_MAX_AGE_MS - 1 }, now)).toBe(true)
  })

  it('falls back to lastAnswerTime for backups written before writtenAt existed', () => {
    expect(shouldSweepBackup({ ...fresh, lastAnswerTime: now - BACKUP_MAX_AGE_MS - 1 }, now)).toBe(true)
  })

  it('empty or unreadable backups are swept', () => {
    expect(shouldSweepBackup(null, now)).toBe(true)
    expect(shouldSweepBackup({ lastAnswerTime: now, questions: [] }, now)).toBe(true)
    expect(shouldSweepBackup({ questions: [{ id: 1 }] }, now)).toBe(true)
  })
})

describe('single flight', () => {
  it('shares one in-flight send per key', async () => {
    let finish: (v: 'delivered') => void = () => {}
    const send = jest.fn(() => new Promise<'delivered'>(r => (finish = r)))
    const first = runBackupFlight('grc.A', send)
    const second = runBackupFlight('grc.A', send)
    finish('delivered')
    await expect(Promise.all([first, second])).resolves.toEqual(['delivered', 'delivered'])
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('waitForBackupFlight resolves after the running send, also when it fails', async () => {
    let fail: (e: Error) => void = () => {}
    const flight = runBackupFlight('grc.B', () => new Promise((_, reject) => (fail = reject)))
    const order: string[] = []
    const waiting = waitForBackupFlight('grc.B').then(() => order.push('waited'))
    fail(new Error('x'))
    await expect(flight).rejects.toThrow('x')
    await waiting
    expect(order).toEqual(['waited'])
    await expect(waitForBackupFlight('grc.none')).resolves.toBeUndefined()
  })

  it('an exam screen marks its key active until it releases it', () => {
    const release = markBackupKeyActive('rc.1.AB.7')
    const releaseAgain = markBackupKeyActive('rc.1.AB.7')
    expect(isBackupKeyActive('rc.1.AB.7')).toBe(true)
    release()
    expect(isBackupKeyActive('rc.1.AB.7')).toBe(true)
    releaseAgain()
    expect(isBackupKeyActive('rc.1.AB.7')).toBe(false)
  })
})

describe('addActiveQuestion', () => {
  it('adds the question without duplicates', () => {
    expect(addActiveQuestion(undefined, 8)).toEqual([8])
    expect(addActiveQuestion([8], 8)).toEqual([8])
    expect(addActiveQuestion([8], 9)).toEqual([8, 9])
    expect(addActiveQuestion([8], undefined)).toEqual([8])
    expect(addActiveQuestion(undefined, undefined)).toBeUndefined()
  })
})

describe('dropDeliveredActiveQuestions', () => {
  beforeEach(() => AsyncStorage.clear())

  it('takes the delivered ids out of a newer backup, keeping the ones tapped since', async () => {
    await AsyncStorage.setItem('trc.k', JSON.stringify({ lastAnswerTime: 30, questions: [{ id: 8 }], activeQuestionIds: [8, 9, 10] }))
    await dropDeliveredActiveQuestions('trc.k', 20, [8, 9], [9])
    expect(JSON.parse((await AsyncStorage.getItem('trc.k'))!).activeQuestionIds).toEqual([9, 10])
  })

  it('keeps a screen write issued while the drop is between its read and its write', async () => {
    await AsyncStorage.setItem('trc.k', JSON.stringify({ lastAnswerTime: 30, questions: [{ id: 8 }], activeQuestionIds: [8, 9] }))
    // Only the drop's first read is slowed: it returns, then time passes before it writes.
    const originalGet = AsyncStorage.getItem
    let slowed = false
    AsyncStorage.getItem = async (k: string) => {
      const value = await originalGet(k)
      if (!slowed) {
        slowed = true
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      return value
    }
    // The screen's read-union-write, same shape as handleUpdateAnswer.
    const screenWrite = async () => {
      await new Promise(resolve => setTimeout(resolve, 5))
      await withBackupKeyLock('trc.k', async () => {
        const prev = JSON.parse((await AsyncStorage.getItem('trc.k')) || 'null')?.activeQuestionIds as number[] | undefined
        await AsyncStorage.setItem('trc.k', JSON.stringify({ lastAnswerTime: 40, questions: [{ id: 8 }, { id: 10 }], activeQuestionIds: [...(prev ?? []), 10] }))
      })
    }
    try {
      await Promise.all([dropDeliveredActiveQuestions('trc.k', 20, [8, 9]), screenWrite()])
    } finally {
      AsyncStorage.getItem = originalGet
    }
    const result = JSON.parse((await AsyncStorage.getItem('trc.k'))!)
    expect(result.lastAnswerTime).toBe(40)
    expect(result.questions).toEqual([{ id: 8 }, { id: 10 }])
    expect(result.activeQuestionIds).toEqual([10])
  })

  it('leaves the backup alone when it is the one that was sent (settleBackup removes it)', async () => {
    const same = { lastAnswerTime: 20, questions: [{ id: 8 }], activeQuestionIds: [8] }
    await AsyncStorage.setItem('trc.k', JSON.stringify(same))
    await dropDeliveredActiveQuestions('trc.k', 20, [8])
    expect(JSON.parse((await AsyncStorage.getItem('trc.k'))!)).toEqual(same)
  })
})
