import AsyncStorage from '@react-native-async-storage/async-storage'
import { forgetSentTimes, sentTimesKey } from '@/utils/helpers/answerSendPolicy'
import { api } from '@/services/api/apiClient'
import { ConfidenceLevel } from '@/utils/enums'
import { deliverGuestBackup, flushGuestBackup } from '../guestBackup'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('@/services/api/apiClient', () => ({ api: { post: jest.fn() } }))
jest.mock('@/utils/constants', () => ({
  BASE_URL: 'https://api.test',
  AcademyHeaders: 'Academy-Headers',
  NoAcademyHeaders: 'Accept-No-Academy'
}))
jest.mock('../guestDevice', () => ({ getGuestDeviceKey: jest.fn(() => Promise.resolve('device-key-0000000000000000000000000000')) }))

const mockDoSync = jest.fn(() => Promise.resolve())
let mockServerNow = 0
jest.mock('@/hooks/useServerTime', () => ({ resyncServerTime: () => mockDoSync(), getServerNow: () => mockServerNow }))

const mockPost = api.post as jest.Mock
beforeEach(() => forgetSentTimes(sentTimesKey('grc.ABCDE', 3616)))

const session = { token: 'tok', code: 'ABCDE', domain: 'acme', isLearningSpace: false }

const backup = {
  lastAnswerTime: 1796668458399,
  runningTime: 120,
  questions: [{ id: 7, selectedAnswers: [1], duration: 5, isStar: false, answerTime: 1796668458399 }]
}

// A backup written by this build: it can be delivered without a token.
const deliverable = { ...backup, studentExamSessionId: 3616, code: 'ABCDE', domain: 'acme', isLearningSpace: false }

const stored = async (key: string) => JSON.parse((await AsyncStorage.getItem(key)) || 'null')

describe('flushGuestBackup', () => {
  beforeEach(async () => {
    mockPost.mockReset()
    await AsyncStorage.clear()
  })

  it('returns true and sends nothing when there is no backup', async () => {
    await expect(flushGuestBackup(session)).resolves.toBe(true)
    expect(mockPost).not.toHaveBeenCalled()
  })

  it('sends the backup with the session and a short timeout, then removes the key', async () => {
    await AsyncStorage.setItem('grc.ABCDE', JSON.stringify(backup))
    mockPost.mockResolvedValue({ data: { status: 1 } })

    await expect(flushGuestBackup(session)).resolves.toBe(true)

    expect(mockPost).toHaveBeenCalledTimes(1)
    const [url, body, config] = mockPost.mock.calls[0]
    expect(url).toBe('https://api.test/api/examSession/ABCDE/answer')
    expect(body).toEqual(
      expect.objectContaining({
        lastAnswerTime: backup.lastAnswerTime,
        runningTime: 120,
        questions: [expect.objectContaining({ questionId: 7, selectedAnswers: [1], duration: 5 })]
      })
    )
    expect(config).toEqual({ guestSession: session, guestIgnoreUnauthorized: true, timeout: 5000 })
    expect(await AsyncStorage.getItem('grc.ABCDE')).toBeNull()
  })

  it('keeps each answer\'s confidence when sending the backup', async () => {
    const withConfidence = {
      ...backup,
      questions: [
        { ...backup.questions[0], confidence: ConfidenceLevel.Sure },
        { id: 8, selectedAnswers: [2], duration: 3, isStar: false, answerTime: 1796668458399, confidence: ConfidenceLevel.Random }
      ]
    }
    await AsyncStorage.setItem('grc.ABCDE', JSON.stringify(withConfidence))
    mockPost.mockResolvedValue({ data: { status: 1 } })

    await expect(flushGuestBackup(session)).resolves.toBe(true)

    const [, body] = mockPost.mock.calls[0]
    expect(body.questions).toEqual([
      expect.objectContaining({ questionId: 7, confidence: ConfidenceLevel.Sure }),
      expect.objectContaining({ questionId: 8, confidence: ConfidenceLevel.Random })
    ])
  })

  it('keeps the backup marked rejected and returns false when the server rejects it (status 0)', async () => {
    await AsyncStorage.setItem('grc.ABCDE', JSON.stringify(backup))
    mockPost.mockResolvedValue({ data: { status: 0, message: 'invalid' } })

    await expect(flushGuestBackup(session)).resolves.toBe(false)
    expect(await stored('grc.ABCDE')).toEqual({ ...backup, rejected: true })
  })

  it('does not resend a rejected backup', async () => {
    await AsyncStorage.setItem('grc.ABCDE', JSON.stringify({ ...backup, rejected: true }))
    await expect(flushGuestBackup(session)).resolves.toBe(false)
    expect(mockPost).not.toHaveBeenCalled()
  })

  it('returns false and keeps the key on a network error or timeout', async () => {
    await AsyncStorage.setItem('grc.ABCDE', JSON.stringify(backup))
    mockPost.mockRejectedValue(new Error('timeout of 5000ms exceeded'))

    await expect(flushGuestBackup(session)).resolves.toBe(false)
    expect(await stored('grc.ABCDE')).toEqual(backup)
  })

  it('keeps the key on a server error (5xx) or rate limit', async () => {
    await AsyncStorage.setItem('grc.ABCDE', JSON.stringify(backup))
    mockPost.mockRejectedValueOnce({ response: { status: 503 } })
    await expect(flushGuestBackup(session)).resolves.toBe(false)
    mockPost.mockRejectedValueOnce({ response: { status: 429 } })
    await expect(flushGuestBackup(session)).resolves.toBe(false)
    expect(await stored('grc.ABCDE')).toEqual(backup)
  })

  it('keeps a newer backup written while the older one was in flight', async () => {
    await AsyncStorage.setItem('grc.ABCDE', JSON.stringify(backup))
    mockPost.mockImplementation(async () => {
      await AsyncStorage.setItem('grc.ABCDE', JSON.stringify({ ...backup, lastAnswerTime: backup.lastAnswerTime + 1 }))
      return { data: { status: 1 } }
    })
    await flushGuestBackup(session)
    expect((await stored('grc.ABCDE')).lastAnswerTime).toBe(backup.lastAnswerTime + 1)
  })

  it('shares one in-flight flush per exam code', async () => {
    await AsyncStorage.setItem('grc.ABCDE', JSON.stringify(backup))
    let resolvePost: (v: unknown) => void = () => {}
    mockPost.mockReturnValue(new Promise(r => (resolvePost = r)))

    const first = flushGuestBackup(session)
    const second = flushGuestBackup(session)
    await new Promise(r => setTimeout(r, 0))
    resolvePost({ data: { status: 1 } })

    await expect(Promise.all([first, second])).resolves.toEqual([true, true])
    expect(mockPost).toHaveBeenCalledTimes(1)
  })
})

describe('deliverGuestBackup without a live token', () => {
  beforeEach(async () => {
    mockPost.mockReset()
    await AsyncStorage.clear()
  })

  it('sends late-answers with the device key and the attempt id, anonymous, with the academy header', async () => {
    await AsyncStorage.setItem('grc.ABCDE.x', JSON.stringify(deliverable))
    mockPost.mockResolvedValue({ data: { status: 1 } })

    await expect(deliverGuestBackup('grc.ABCDE.x')).resolves.toBe('delivered')

    const [url, body, config] = mockPost.mock.calls[0]
    expect(url).toBe('https://api.test/api/guest-exams/ABCDE/late-answers')
    expect(body).toEqual(
      expect.objectContaining({
        deviceKey: 'device-key-0000000000000000000000000000',
        studentExamSessionId: 3616,
        lastAnswerTime: backup.lastAnswerTime,
        questions: [expect.objectContaining({ questionId: 7 })]
      })
    )
    expect(config).toEqual(expect.objectContaining({ guestPublic: true, headers: { 'Academy-Headers': 'acme' } }))
    expect(await AsyncStorage.getItem('grc.ABCDE.x')).toBeNull()
  })

  it('falls back to late-answers when the live token gets 401', async () => {
    await AsyncStorage.setItem('grc.ABCDE', JSON.stringify(deliverable))
    mockPost.mockRejectedValueOnce({ response: { status: 401 } }).mockResolvedValueOnce({ data: { status: 1 } })

    await expect(deliverGuestBackup('grc.ABCDE', { ...session, studentExamSessionId: 3616 })).resolves.toBe('delivered')
    expect(mockPost.mock.calls.map(call => call[0])).toEqual([
      'https://api.test/api/examSession/ABCDE/answer',
      'https://api.test/api/guest-exams/ABCDE/late-answers'
    ])
  })

  it("sends attempt 1's backup through late-answers while attempt 2 is live", async () => {
    await AsyncStorage.setItem('grc.AB12.k3x', JSON.stringify({ ...deliverable, studentExamSessionId: 11 }))
    mockPost.mockResolvedValue({ data: { status: 1 } })

    await expect(deliverGuestBackup('grc.AB12.k3x', { ...session, backupScope: 'AB12.k3x#2' })).resolves.toBe('delivered')

    expect(mockPost).toHaveBeenCalledTimes(1)
    const [url, body] = mockPost.mock.calls[0]
    expect(url).toBe('https://api.test/api/guest-exams/ABCDE/late-answers')
    expect(body).toEqual(expect.objectContaining({ studentExamSessionId: 11 }))
  })

  it("sends attempt 2's own backup on its live token and drops its own rollback only", async () => {
    await AsyncStorage.setItem('grc.AB12.k3x#2', JSON.stringify({ ...deliverable, studentExamSessionId: 12 }))
    await AsyncStorage.setItem('grb.AB12.k3x#2', '{}')
    await AsyncStorage.setItem('grb.AB12.k3x', '{}')
    mockPost.mockResolvedValue({ data: { status: 1 } })

    await expect(flushGuestBackup({ ...session, backupScope: 'AB12.k3x#2', studentExamSessionId: 12 })).resolves.toBe(true)

    expect(mockPost.mock.calls[0][0]).toBe('https://api.test/api/examSession/ABCDE/answer')
    expect(await AsyncStorage.getAllKeys()).toEqual(['grb.AB12.k3x'])
  })

  it.each([
    ['the live attempt is another one', 99],
    ['the live attempt is not known yet (resumed, exam not open)', undefined]
  ])('never uses the live token for a backup under its own key when %s', async (_, studentExamSessionId) => {
    await AsyncStorage.setItem('grc.ABCDE', JSON.stringify(deliverable))
    mockPost.mockResolvedValue({ data: { status: 1 } })

    await expect(deliverGuestBackup('grc.ABCDE', { ...session, studentExamSessionId })).resolves.toBe('delivered')

    expect(mockPost).toHaveBeenCalledTimes(1)
    const [url, body, config] = mockPost.mock.calls[0]
    expect(url).toBe('https://api.test/api/guest-exams/ABCDE/late-answers')
    expect(body).toEqual(expect.objectContaining({ studentExamSessionId: 3616 }))
    expect(config).not.toHaveProperty('guestSession')
    expect(await AsyncStorage.getItem('grc.ABCDE')).toBeNull()
  })

  it('a backup without an attempt id (older app) uses the live token on a first attempt only', async () => {
    mockPost.mockResolvedValue({ data: { status: 1 } })
    await AsyncStorage.setItem('grc.ABCDE', JSON.stringify(backup))
    await AsyncStorage.setItem('grc.ABCDE#2', JSON.stringify(backup))

    await expect(deliverGuestBackup('grc.ABCDE#2', { ...session, backupScope: 'ABCDE#2' })).resolves.toBe('retry')
    expect(mockPost).not.toHaveBeenCalled()
    await expect(deliverGuestBackup('grc.ABCDE', session)).resolves.toBe('delivered')
    expect(mockPost.mock.calls[0][0]).toBe('https://api.test/api/examSession/ABCDE/answer')
  })

  it.each([404, 410, 420])('marks the backup rejected on %i and keeps it', async status => {
    await AsyncStorage.setItem('grc.ABCDE.x', JSON.stringify(deliverable))
    mockPost.mockRejectedValue({ response: { status } })
    await expect(deliverGuestBackup('grc.ABCDE.x')).resolves.toBe('rejected')
    expect(await stored('grc.ABCDE.x')).toEqual({ ...deliverable, rejected: true })
  })

  it('sends the in-time sheet next when an answer after the end got the backup refused', async () => {
    const key = 'grc.ABCDE'
    const end = deliverable.lastAnswerTime
    mockServerNow = end
    const inTime = { lastAnswerTime: end - 1000, runningTime: 60, questions: [{ ...backup.questions[0], selectedAnswers: [4], answerTime: end - 1000 }] }
    await AsyncStorage.setItem(key, JSON.stringify({ ...deliverable, earlier: [inTime] }))
    mockPost
      .mockRejectedValueOnce({ response: { status: 420, data: { errorKey: 'ExamHasFinished', examEndTime: end - 1 } } })
      .mockResolvedValueOnce({ data: { status: 1 } })

    await expect(deliverGuestBackup(key)).resolves.toBe('delivered')
    expect(mockPost).toHaveBeenCalledTimes(2)
    expect(mockPost.mock.calls[1][1]).toMatchObject({ lastAnswerTime: end - 1000, studentExamSessionId: 3616, questions: [{ selectedAnswers: [4] }] })
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })

  it.each([
    ['late', undefined, 'late-answers'],
    ['on the live token', { ...session, studentExamSessionId: 3616 }, '/answer']
  ])('a backup stamped by a clock that was ahead is sent once more at the server time (%s)', async (_, live, route) => {
    const key = 'grc.ABCDE'
    mockServerNow = deliverable.lastAnswerTime - 60_000
    mockDoSync.mockClear()
    await AsyncStorage.setItem(key, JSON.stringify(deliverable))
    mockPost
      .mockResolvedValueOnce({ data: { status: 0, message: 'InvalidRequest: LastAnswerTimeInFuture' } })
      .mockResolvedValueOnce({ data: { status: 1 } })

    await expect(deliverGuestBackup(key, live)).resolves.toBe('delivered')
    expect(mockDoSync).toHaveBeenCalledTimes(1)
    expect(mockPost).toHaveBeenCalledTimes(2)
    expect(mockPost.mock.calls[1][0]).toContain(route)
    expect(mockPost.mock.calls[1][1]).toMatchObject({ lastAnswerTime: mockServerNow, questions: [{ questionId: 7, answerTime: mockServerNow }] })
    expect(mockPost.mock.calls[1][2]).toEqual(mockPost.mock.calls[0][2])
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })

  it.each([
    ['late', undefined],
    ['on the live token', { ...session, studentExamSessionId: 3616 }]
  ])('a backup refused as ahead stays while the server time is not known, and goes with the next run (%s)', async (_, live) => {
    const key = 'grc.ABCDE'
    const refusal = { data: { status: 0, message: 'InvalidRequest: LastAnswerTimeInFuture' } }
    mockServerNow = deliverable.lastAnswerTime - 60_000
    await AsyncStorage.setItem(key, JSON.stringify(deliverable))
    mockPost.mockResolvedValueOnce(refusal)
    mockDoSync.mockRejectedValueOnce(new Error('Server time not confirmed'))
    await expect(deliverGuestBackup(key, live)).resolves.toBe('retry')
    expect(mockPost).toHaveBeenCalledTimes(1)
    expect(await stored(key)).toEqual(deliverable)
    mockPost.mockResolvedValueOnce(refusal).mockResolvedValueOnce({ data: { status: 1 } })
    await expect(deliverGuestBackup(key, live)).resolves.toBe('delivered')
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })

  it('keeps an older backup without the attempt id and sends nothing', async () => {
    await AsyncStorage.setItem('grc.ABCDE.x', JSON.stringify(backup))
    await expect(deliverGuestBackup('grc.ABCDE.x')).resolves.toBe('retry')
    expect(mockPost).not.toHaveBeenCalled()
    expect(await stored('grc.ABCDE.x')).toEqual(backup)
  })
})
