import AsyncStorage from '@react-native-async-storage/async-storage'

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('@react-native-community/netinfo', () => ({ addEventListener: jest.fn(() => jest.fn()) }))
jest.mock('react-native', () => ({ AppState: { addEventListener: jest.fn(() => ({ remove: jest.fn() })) } }))
jest.mock('@/containers/DoExam/apiClients', () => ({ answerQuestionExam: jest.fn() }))
jest.mock('@/containers/DoTextbook/apiClients', () => ({ answerQuestionTextbook: jest.fn() }))
let mockUserId: number | undefined
let mockAcademyId: number | undefined = 1
jest.mock('@/store/useAuthStore', () => ({ __esModule: true, default: { getState: () => ({ user: mockUserId ? { id: mockUserId } : undefined, selectedAcademy: mockAcademyId ? { id: mockAcademyId } : null }) } }))
jest.mock('@/containers/GuestExam/utils/guestSession', () => ({ getGuestSession: () => undefined }))
jest.mock('@/containers/GuestExam/utils/guestBackup', () => ({ deliverGuestBackup: jest.fn() }))
jest.mock('@/containers/GuestExam/utils/guestPendingEnd', () => ({ drainGuestEnds: jest.fn(() => Promise.resolve()) }))

const mockDoSync = jest.fn(() => Promise.resolve())
let mockServerNow = 0
jest.mock('@/hooks/useServerTime', () => ({ resyncServerTime: () => mockDoSync(), getServerNow: () => mockServerNow }))

import { answerQuestionExam } from '@/containers/DoExam/apiClients'
import { answerQuestionTextbook } from '@/containers/DoTextbook/apiClients'
import { deliverGuestBackup } from '@/containers/GuestExam/utils/guestBackup'
import { drainGuestEnds } from '@/containers/GuestExam/utils/guestPendingEnd'
import { markBackupKeyActive } from '@/utils/helpers/answerBackup'
import { deliverBackup, selectFlushTargets, shouldSyncRecoverKey, shouldSyncTextbookKey, syncOfflineAnswers } from '../offlineSync'

const mockAnswer = answerQuestionExam as jest.Mock
const mockDeliverGuest = deliverGuestBackup as jest.Mock
const mockTextbookAnswer = answerQuestionTextbook as jest.Mock

describe('shouldSyncRecoverKey', () => {
  it('skips every key while a guest session is active', () => {
    expect(shouldSyncRecoverKey('rc.1.AB12C.7', 7, true)).toBe(false)
  })

  it('skips the key of another user', () => {
    expect(shouldSyncRecoverKey('rc.1.AB12C.8', 7, false)).toBe(false)
  })

  it('skips every key when nobody is signed in', () => {
    expect(shouldSyncRecoverKey('rc.1.AB12C.7', undefined, false)).toBe(false)
  })

  it('accepts the key of the current user', () => {
    expect(shouldSyncRecoverKey('rc.1.AB12C.7', 7, false)).toBe(true)
  })
})

describe('shouldSyncTextbookKey', () => {
  it('accepts only the current user textbook backup', () => {
    expect(shouldSyncTextbookKey('trc.local.5.9.7', 7, false)).toBe(true)
    expect(shouldSyncTextbookKey('trc.local.5.9.8', 7, false)).toBe(false)
    expect(shouldSyncTextbookKey('trc.local.5.9.7', undefined, false)).toBe(false)
    expect(shouldSyncTextbookKey('trc.local.5.9.7', 7, true)).toBe(false)
  })
})

describe('selectFlushTargets', () => {
  const keys = ['rc.1.AB.7', 'rc.1.AB.8', 'rb.1.AB.7', 'grc.AB.x', 'grb.AB.x', 'trc.1.5.9.7', 'trc.2.5.9.7', 'trc.1.5.9.8', 'TS_GUEST_RESUME']
  const none = () => false

  it('picks the signed-in student\'s exam and textbook backups and every guest backup', () => {
    expect(selectFlushTargets(keys, { userId: 7, academyId: 1, hasGuestSession: false, isActive: none })).toEqual([
      { key: 'rc.1.AB.7', kind: 'student' },
      { key: 'grc.AB.x', kind: 'guest' },
      { key: 'trc.1.5.9.7', kind: 'textbook' }
    ])
  })

  it('still picks guest backups when nobody is signed in', () => {
    expect(selectFlushTargets(keys, { userId: undefined, academyId: undefined, hasGuestSession: false, isActive: none })).toEqual([{ key: 'grc.AB.x', kind: 'guest' }])
  })

  it('sends a student exam backup only in the academy it was written in', () => {
    const multi = ['rc.1.AB.7', 'rc.2.CD.7']
    expect(selectFlushTargets(multi, { userId: 7, academyId: 2, hasGuestSession: false, isActive: none })).toEqual([{ key: 'rc.2.CD.7', kind: 'student' }])
    expect(selectFlushTargets(multi, { userId: 7, academyId: undefined, hasGuestSession: false, isActive: none })).toEqual([])
  })

  it('sends a textbook backup only in the academy it was written in', () => {
    const multi = ['trc.1.5.9.7', 'trc.2.5.9.7', 'trc.local.5.9.7']
    expect(selectFlushTargets(multi, { userId: 7, academyId: 2, hasGuestSession: false, isActive: none })).toEqual([{ key: 'trc.2.5.9.7', kind: 'textbook' }])
    // "My study space": no academy selected, only the local ones.
    expect(selectFlushTargets(multi, { userId: 7, academyId: undefined, hasGuestSession: false, isActive: none })).toEqual([{ key: 'trc.local.5.9.7', kind: 'textbook' }])
  })

  it('leaves a backup alone while its exam screen is open', () => {
    expect(selectFlushTargets(keys, { userId: 7, academyId: 1, hasGuestSession: true, isActive: key => key === 'grc.AB.x' })).toEqual([])
  })
})

describe('deliverBackup', () => {
  it('keeps a backup of another academy until the student is back there', async () => {
    mockAnswer.mockReset()
    mockUserId = 7
    mockAcademyId = 2
    const key = 'rc.1.AB.7'
    await AsyncStorage.setItem(key, JSON.stringify({ lastAnswerTime: 10, questions: [{ id: 1 }] }))
    expect(await deliverBackup(key)).toBe('retry')
    expect(mockAnswer).not.toHaveBeenCalled()
    expect(JSON.parse((await AsyncStorage.getItem(key))!).rejected).toBeUndefined()
    mockAcademyId = 1
    mockAnswer.mockResolvedValue({ data: { status: 1 } })
    expect(await deliverBackup(key)).toBe('delivered')
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })
})

describe('syncOfflineAnswers', () => {
  const now = Date.now()
  const backup = { lastAnswerTime: now - 1000, runningTime: 3, questions: [{ id: 1, selectedAnswers: [2], duration: 5, isStar: false, answerTime: now - 1000 }] }

  beforeEach(async () => {
    jest.clearAllMocks()
    await AsyncStorage.clear()
    mockUserId = 7
  })

  it('removes a student backup only after a confirmed save', async () => {
    await AsyncStorage.setItem('rc.1.AB.7', JSON.stringify(backup))
    mockAnswer.mockResolvedValue({ data: { status: 1 } })
    await syncOfflineAnswers()
    expect(mockAnswer).toHaveBeenCalledWith('AB', expect.objectContaining({ lastAnswerTime: backup.lastAnswerTime }), undefined, undefined, { timeout: 15000 })
    expect(await AsyncStorage.getItem('rc.1.AB.7')).toBeNull()
  })

  describe('stamped by a clock that was ahead', () => {
    const refusal = { data: { status: 0, message: 'InvalidRequest: LastAnswerTimeInFuture' } }
    beforeEach(async () => {
      mockAnswer.mockReset()
      mockServerNow = backup.lastAnswerTime - 60_000
      await AsyncStorage.setItem('rc.1.AB.7', JSON.stringify(backup))
    })

    it('is sent once more at the server time, then removed', async () => {
      mockAnswer.mockResolvedValueOnce(refusal).mockResolvedValueOnce({ data: { status: 1 } })
      await syncOfflineAnswers()
      expect(mockDoSync).toHaveBeenCalledTimes(1)
      expect(mockAnswer).toHaveBeenCalledTimes(2)
      expect(mockAnswer.mock.calls[1][4]).toEqual({ timeout: 15000 })
      expect(mockAnswer.mock.calls[1][1]).toMatchObject({ lastAnswerTime: mockServerNow, questions: [{ questionId: 1, selectedAnswers: [2], answerTime: mockServerNow }] })
      expect(await AsyncStorage.getItem('rc.1.AB.7')).toBeNull()
    })

    it('stays while the server time is not known, and goes with the next run', async () => {
      mockAnswer.mockResolvedValueOnce(refusal)
      mockDoSync.mockRejectedValueOnce(new Error('Server time not confirmed'))
      await syncOfflineAnswers()
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      expect(JSON.parse((await AsyncStorage.getItem('rc.1.AB.7'))!)).toEqual(backup)
      mockAnswer.mockResolvedValueOnce(refusal).mockResolvedValueOnce({ data: { status: 1 } })
      await syncOfflineAnswers()
      expect(await AsyncStorage.getItem('rc.1.AB.7')).toBeNull()
    })

    it('a second refusal is final', async () => {
      mockAnswer.mockResolvedValue(refusal)
      await syncOfflineAnswers()
      expect(mockAnswer).toHaveBeenCalledTimes(2)
      expect(JSON.parse((await AsyncStorage.getItem('rc.1.AB.7'))!).rejected).toBe(true)
    })
  })

  it.each([
    ['a server error', { response: { status: 500 } }],
    ['a failed token refresh / no response', new Error('Network Error')]
  ])('keeps a student backup on %s', async (_name, error) => {
    await AsyncStorage.setItem('rc.1.AB.7', JSON.stringify(backup))
    mockAnswer.mockRejectedValue(error)
    await syncOfflineAnswers()
    expect(JSON.parse((await AsyncStorage.getItem('rc.1.AB.7')) || 'null')).toEqual(backup)
  })

  it('marks a student backup rejected on status 0 and does not resend it', async () => {
    await AsyncStorage.setItem('rc.1.AB.7', JSON.stringify(backup))
    mockAnswer.mockResolvedValue({ data: { status: 0 } })
    await syncOfflineAnswers()
    await syncOfflineAnswers()
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(JSON.parse((await AsyncStorage.getItem('rc.1.AB.7')) || 'null')).toEqual({ ...backup, rejected: true })
  })

  describe('an answer after the end took the in-time ones with it', () => {
    const question = (answer: number) => ({ id: 1, selectedAnswers: [answer], duration: 5, isStar: false, answerTime: now - 2000 })
    const inTime = { lastAnswerTime: now - 2000, runningTime: 5, questions: [question(2)] }
    const late = { lastAnswerTime: now - 1000, runningTime: 9, questions: [question(3)], earlier: [inTime] }
    const finished = { response: { status: 420, data: { status: 420, errorKey: 'ExamHasFinished', examEndTime: now - 1500 } } }
    const sent = () => mockAnswer.mock.calls.map(([, body]) => [body.lastAnswerTime, body.questions[0].selectedAnswers])

    beforeEach(() => {
      // After the end: the late answer was not stamped ahead.
      mockServerNow = now
      return AsyncStorage.setItem('rc.1.AB.7', JSON.stringify(late))
    })

    it('sends the in-time sheet next', async () => {
      mockAnswer.mockRejectedValueOnce(finished).mockResolvedValueOnce({ data: { status: 1 } })
      await syncOfflineAnswers()
      expect(sent()).toEqual([[now - 1000, [3]], [now - 2000, [2]]])
      expect(await AsyncStorage.getItem('rc.1.AB.7')).toBeNull()
    })

    it('goes further back when the end moved earlier again', async () => {
      const older = { lastAnswerTime: now - 3000, runningTime: 5, questions: [{ ...question(1), answerTime: now - 3000 }] }
      await AsyncStorage.setItem('rc.1.AB.7', JSON.stringify({ ...late, earlier: [older, inTime] }))
      const refusedAt = (end: number) => ({ response: { status: 420, data: { errorKey: 'ExamHasFinished', examEndTime: end } } })
      mockAnswer
        .mockRejectedValueOnce(refusedAt(now - 1500))
        .mockRejectedValueOnce(refusedAt(now - 2500))
        .mockResolvedValueOnce({ data: { status: 1 } })
      await syncOfflineAnswers()
      expect(sent()).toEqual([[now - 1000, [3]], [now - 2000, [2]], [now - 3000, [1]]])
      expect(await AsyncStorage.getItem('rc.1.AB.7')).toBeNull()
    })

    it('keeps the in-time sheet for a retry when that send fails', async () => {
      mockAnswer.mockRejectedValueOnce(finished).mockRejectedValueOnce({ response: { status: 502 } })
      await syncOfflineAnswers()
      expect(JSON.parse((await AsyncStorage.getItem('rc.1.AB.7')) || 'null')).toEqual(inTime)
    })
  })

  describe('a textbook backup', () => {
    const key = 'trc.1.5.9.7'
    // writtenAt: the 30-day sweep ages a backup by its local write time.
    const textbookBackup = {
      writtenAt: Date.now(),
      lastAnswerTime: 20,
      questions: [{ id: 1, selectedAnswers: [3] }],
      earlier: [{ lastAnswerTime: 10, questions: [{ id: 1, selectedAnswers: [2] }] }]
    }
    const stored = async () => JSON.parse((await AsyncStorage.getItem(key)) || 'null')

    beforeEach(() => AsyncStorage.setItem(key, JSON.stringify(textbookBackup)))

    it('keeps a textbook backup while paused or on a server error', async () => {
      mockTextbookAnswer.mockRejectedValueOnce({ response: { status: 423, data: { errorKey: 'ExamHasPaused' } } })
      await syncOfflineAnswers()
      expect(await stored()).toEqual(textbookBackup)
      mockTextbookAnswer.mockRejectedValueOnce({ response: { status: 500 } })
      await syncOfflineAnswers()
      expect(await stored()).toEqual(textbookBackup)
      // A later run (after the resume) sends it.
      mockTextbookAnswer.mockResolvedValueOnce({ data: { status: 1 } })
      await syncOfflineAnswers()
      expect(mockTextbookAnswer).toHaveBeenCalledTimes(3)
      expect(await AsyncStorage.getItem(key)).toBeNull()
    })

    it('keeps the backup of another academy, untouched and unsent', async () => {
      mockAcademyId = 2
      try {
        await syncOfflineAnswers()
      } finally {
        mockAcademyId = 1
      }
      expect(mockTextbookAnswer).not.toHaveBeenCalled()
      expect(await stored()).toEqual(textbookBackup)
    })

    it('sends a local backup (My study space, no academy selected) there and not in an academy', async () => {
      const localKey = 'trc.local.5.9.7'
      await AsyncStorage.setItem(localKey, JSON.stringify(textbookBackup))
      mockTextbookAnswer.mockResolvedValue({ data: { status: 1 } })
      await syncOfflineAnswers()
      expect(await AsyncStorage.getItem(localKey)).not.toBeNull()
      mockAcademyId = undefined
      try {
        await syncOfflineAnswers()
      } finally {
        mockAcademyId = 1
      }
      expect(await AsyncStorage.getItem(localKey)).toBeNull()
    })

    it('sends what the screen sends: confidence included, so the flush clears no mark', async () => {
      await AsyncStorage.setItem(key, JSON.stringify({ ...textbookBackup, questions: [{ id: 1, selectedAnswers: [3], confidence: 2, isStar: true }] }))
      mockTextbookAnswer.mockResolvedValue({ data: { status: 1 } })
      await syncOfflineAnswers()
      const sent = mockTextbookAnswer.mock.calls[0][1].questions[0]
      expect(sent).toMatchObject({ questionId: 1, confidence: 2, isStar: true })
      // Never flagged as actively answered (explicitly false): the server would log every question as studied that day.
      expect(sent).toHaveProperty('isActivelyAnswered', false)
    })

    it('marks the questions answered offline as actively answered', async () => {
      await AsyncStorage.setItem(key, JSON.stringify({ ...textbookBackup, questions: [{ id: 7 }, { id: 8 }], activeQuestionIds: [8] }))
      mockTextbookAnswer.mockResolvedValue({ data: { status: 1 } })
      await syncOfflineAnswers()
      const body = mockTextbookAnswer.mock.calls[0][1]
      expect(body.questions.find((q: { questionId: number }) => q.questionId === 8)).toHaveProperty('isActivelyAnswered', true)
      expect(body.questions.find((q: { questionId: number }) => q.questionId === 7)).toHaveProperty('isActivelyAnswered', false)
      expect(typeof body.timezoneOffset).toBe('number')
    })

    it('sends an old backup without activeQuestionIds as before', async () => {
      mockTextbookAnswer.mockResolvedValue({ data: { status: 1 } })
      await syncOfflineAnswers()
      const body = mockTextbookAnswer.mock.calls[0][1]
      expect(body.questions.every((q: { isActivelyAnswered: boolean }) => q.isActivelyAnswered === false)).toBe(true)
    })

    it('does not carry a delivered question into the backup written during the send', async () => {
      await AsyncStorage.setItem(key, JSON.stringify({ ...textbookBackup, questions: [{ id: 8 }], activeQuestionIds: [8] }))
      mockTextbookAnswer.mockImplementationOnce(async () => {
        // The student answers question 9 while the send is in flight: the screen unions with the unsent backup.
        await AsyncStorage.setItem(key, JSON.stringify({ lastAnswerTime: 99, writtenAt: Date.now(), questions: [{ id: 8 }, { id: 9 }], activeQuestionIds: [8, 9] }))
        return { data: { status: 1 } }
      })
      await syncOfflineAnswers()
      expect((await stored()).activeQuestionIds).toEqual([9])
    })

    it('keeps the backup on 426 (upgrade required)', async () => {
      mockTextbookAnswer.mockRejectedValueOnce({ response: { status: 426 } })
      await syncOfflineAnswers()
      expect(await stored()).toEqual(textbookBackup)
    })

    it('keeps the backup on 409 (another save at the same moment), and a later run sends it', async () => {
      mockTextbookAnswer.mockRejectedValueOnce({ response: { status: 409 } })
      await syncOfflineAnswers()
      expect(await stored()).toEqual(textbookBackup)
      mockTextbookAnswer.mockResolvedValueOnce({ data: { status: 1 } })
      await syncOfflineAnswers()
      expect(await AsyncStorage.getItem(key)).toBeNull()
    })

    it('ends the run on a 429, so the next backups wait', async () => {
      await AsyncStorage.setItem('trc.1.6.9.7', JSON.stringify(textbookBackup))
      mockTextbookAnswer.mockRejectedValue({ response: { status: 429 } })
      await syncOfflineAnswers()
      expect(mockTextbookAnswer).toHaveBeenCalledTimes(1)
      expect(await stored()).toEqual(textbookBackup)
    })

    it('sweeps a textbook backup older than 30 days without sending it', async () => {
      const old = { ...textbookBackup, writtenAt: Date.now() - 31 * 24 * 60 * 60 * 1000 }
      await AsyncStorage.setItem(key, JSON.stringify(old))
      await syncOfflineAnswers()
      expect(mockTextbookAnswer).not.toHaveBeenCalled()
      expect(await AsyncStorage.getItem(key)).toBeNull()
    })

    it('sends the in-time textbook answers after a late tap', async () => {
      await AsyncStorage.setItem('trb.1.5.9.7', '{}')
      mockTextbookAnswer
        .mockRejectedValueOnce({ response: { status: 420, data: { errorKey: 'ExamHasFinished', examEndTime: 15 } } })
        .mockResolvedValueOnce({ data: { status: 1 } })
      await syncOfflineAnswers()
      expect(mockTextbookAnswer).toHaveBeenCalledTimes(2)
      const second = mockTextbookAnswer.mock.calls[1][1]
      expect(second.lastAnswerTime).toBe(10)
      expect(second.questions[0].selectedAnswers).toEqual([2])
      expect(second).not.toHaveProperty('earlier')
      expect(await AsyncStorage.getItem(key)).toBeNull()
      expect(await AsyncStorage.getItem('trb.1.5.9.7')).toBeNull()
    })

    it('drops a textbook backup refused for good', async () => {
      await AsyncStorage.setItem('trb.1.5.9.7', '{}')
      mockTextbookAnswer.mockRejectedValueOnce({ response: { status: 420, data: { errorKey: 'ExamHasFinished' } } })
      await syncOfflineAnswers()
      expect(mockTextbookAnswer).toHaveBeenCalledTimes(1)
      expect(await AsyncStorage.getItem(key)).toBeNull()
      expect(await AsyncStorage.getItem('trb.1.5.9.7')).toBeNull()
    })

    it.each([0, -62135596800000])('drops the backup when nothing was in time (examEndTime %s)', async endTime => {
      mockTextbookAnswer.mockRejectedValueOnce({ response: { status: 420, data: { errorKey: 'ExamHasFinished', examEndTime: endTime } } })
      await syncOfflineAnswers()
      expect(mockTextbookAnswer).toHaveBeenCalledTimes(1)
      expect(await AsyncStorage.getItem(key)).toBeNull()
    })

    it('does not resend again when the in-time sheet is refused too', async () => {
      const finished = { response: { status: 420, data: { errorKey: 'ExamHasFinished', examEndTime: 15 } } }
      mockTextbookAnswer.mockRejectedValue(finished)
      await syncOfflineAnswers()
      expect(mockTextbookAnswer).toHaveBeenCalledTimes(2)
      expect(await AsyncStorage.getItem(key)).toBeNull()
    })

    it('drops the backup on a refusal with status 0, as before', async () => {
      mockTextbookAnswer.mockResolvedValueOnce({ data: { status: 0, message: 'no' } })
      await syncOfflineAnswers()
      expect(await AsyncStorage.getItem(key)).toBeNull()
    })

    it('drops the backup on a plain 4xx refusal, as before', async () => {
      mockTextbookAnswer.mockRejectedValueOnce({ response: { status: 400 } })
      await syncOfflineAnswers()
      expect(await AsyncStorage.getItem(key)).toBeNull()
    })

    it('keeps the backup when offline', async () => {
      mockTextbookAnswer.mockRejectedValueOnce(new Error('Network Error'))
      await syncOfflineAnswers()
      expect(await stored()).toEqual(textbookBackup)
    })
  })

  it('delivers guest backups one at a time, also when nobody is signed in, and stops the run on 429', async () => {
    mockUserId = undefined
    await AsyncStorage.setItem('grc.AB.a', JSON.stringify(backup))
    await AsyncStorage.setItem('grc.AB.b', JSON.stringify(backup))
    await AsyncStorage.setItem('grc.AB.c', JSON.stringify(backup))
    let running = 0
    let maxRunning = 0
    mockDeliverGuest.mockImplementation(async (key: string) => {
      running++
      maxRunning = Math.max(maxRunning, running)
      await new Promise(r => setTimeout(r, 0))
      running--
      return key === 'grc.AB.b' ? 'throttled' : 'delivered'
    })
    await syncOfflineAnswers()
    expect(maxRunning).toBe(1)
    expect(mockDeliverGuest.mock.calls.map(call => call[0])).toEqual(['grc.AB.a', 'grc.AB.b'])
    expect(drainGuestEnds).toHaveBeenCalled()
  })

  it('sweeps backups older than 30 days (rejected included) without sending them', async () => {
    const old = { ...backup, lastAnswerTime: now - 31 * 24 * 3600 * 1000 }
    await AsyncStorage.setItem('rc.1.AB.7', JSON.stringify(old))
    await AsyncStorage.setItem('grc.AB.x', JSON.stringify({ ...old, rejected: true }))
    await syncOfflineAnswers()
    expect(mockAnswer).not.toHaveBeenCalled()
    expect(mockDeliverGuest).not.toHaveBeenCalled()
    expect(await AsyncStorage.getAllKeys()).toEqual([])
  })

  it('leaves another academy\'s student backup pending and untouched', async () => {
    const raw = JSON.stringify(backup)
    await AsyncStorage.setItem('rc.2.CD.7', raw)
    mockAnswer.mockResolvedValue({ data: { status: 1 } })
    await syncOfflineAnswers()
    expect(mockAnswer).not.toHaveBeenCalled()
    expect(await AsyncStorage.getItem('rc.2.CD.7')).toBe(raw)
  })

  it('ages backups by their local write time: a device clock far ahead does not sweep a fresh one', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(now + 40 * 24 * 3600 * 1000)
    const written = JSON.stringify({ ...backup, writtenAt: now + 40 * 24 * 3600 * 1000 - 1000 })
    await AsyncStorage.setItem('rc.2.CD.7', written)
    await syncOfflineAnswers()
    ;(Date.now as jest.Mock).mockRestore()
    expect(await AsyncStorage.getItem('rc.2.CD.7')).toBe(written)
  })

  it('sweeps orphan rollback copies whose backup is gone or older than 30 days, and keeps the others', async () => {
    const old = { ...backup, lastAnswerTime: now - 31 * 24 * 3600 * 1000 }
    await AsyncStorage.setItem('rb.1.GONE.7', '{}')
    await AsyncStorage.setItem('rc.2.OLD.7', JSON.stringify(old))
    await AsyncStorage.setItem('rb.2.OLD.7', '{}')
    await AsyncStorage.setItem('rc.2.KEEP.7', JSON.stringify(backup))
    await AsyncStorage.setItem('rb.2.KEEP.7', '{}')
    await AsyncStorage.setItem('grb.AB.gone', '{}')
    const release = markBackupKeyActive('rc.1.OPEN.7')
    await AsyncStorage.setItem('rb.1.OPEN.7', '{}')

    await syncOfflineAnswers()
    release()

    expect([...(await AsyncStorage.getAllKeys())].sort()).toEqual(['rb.1.OPEN.7', 'rb.2.KEEP.7', 'rc.2.KEEP.7'])
  })

  it('does not touch a backup whose exam screen is open', async () => {
    await AsyncStorage.setItem('rc.1.AB.7', JSON.stringify(backup))
    const release = markBackupKeyActive('rc.1.AB.7')
    await syncOfflineAnswers()
    release()
    expect(mockAnswer).not.toHaveBeenCalled()
  })
})
