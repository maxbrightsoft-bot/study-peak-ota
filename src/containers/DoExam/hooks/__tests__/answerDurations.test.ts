// The study time stored after a clock correction. The fake server is a copy of the one in answerDelivery.test.ts.
import { createElement, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, create } from 'react-test-renderer'
import { ExamStatus, ExamType, QuestionAnswerType } from '@/utils/enums'
import { ExamSessionResponse } from '@/utils/types'
import { triggerOfflineSync } from '@/services/offlineSync'
import { countSentSheets, forgetSentTimes, sendWithRightClock, sentTimesKey } from '@/utils/helpers/answerSendPolicy'
import { Question } from '../../config/types'
import useExamSolving from '../useExamSolving'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
const mockNetListeners = new Set<(state: object) => void>()
jest.mock('@react-native-community/netinfo', () => ({
  addEventListener: (listener: (state: object) => void) => {
    mockNetListeners.add(listener)
    return () => mockNetListeners.delete(listener)
  }
}))
const mockPost = jest.fn()
jest.mock('../../apiClients', () => ({ answerQuestionExam: (_code: string, body: unknown) => mockPost(body) }))
jest.mock('@/containers/GuestExam/apiClients', () => ({
  flushGuestAnswersApi: (_session: unknown, body: unknown) => mockPost(body),
  lateGuestAnswersApi: (_target: unknown, body: unknown) => mockPost(body)
}))
jest.mock('@/containers/GuestExam/utils/guestDevice', () => ({ getGuestDeviceKey: () => Promise.resolve('device') }))
jest.mock('@/containers/GuestExam/utils/guestPendingEnd', () => ({ drainGuestEnds: () => Promise.resolve() }))
jest.mock('@/containers/GuestExam/utils/guestSession', () => ({
  getGuestSession: () => undefined,
  guestBackupKeys: ({ backupScope }: { backupScope: string }) => ({ recoverKey: `grc.${backupScope}`, rollbackKey: `grb.${backupScope}` })
}))
jest.mock('@/containers/DoTextbook/apiClients', () => ({ answerQuestionTextbook: jest.fn() }))
const mockAuthState = { user: { id: 7, academyDomain: 'acme' }, selectedAcademy: { id: 1 } }
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: Object.assign((pick: (state: object) => unknown) => pick(mockAuthState), { getState: () => mockAuthState })
}))
jest.mock('@/store/useAppStore', () => ({
  __esModule: true,
  default: (pick: (state: object) => unknown) => pick({ isAutoNextQuestion: false })
}))
/** How far the app's clock runs ahead of the server (ms); a sync corrects it. */
const mockClock = { ahead: 0 }
jest.mock('@/hooks/useServerTime', () => {
  const resync = () => {
    mockClock.ahead = 0
    return Promise.resolve()
  }
  const getServerNow = () => Date.now() + mockClock.ahead
  return {
    __esModule: true,
    getServerNow,
    resyncServerTime: resync,
    default: () => ({ getServerNow, synced: true, syncing: false, syncAttempted: true, resync, retryNow: resync })
  }
})
jest.mock('@/hooks/useActivityTracking', () => {
  const tracking = { track: jest.fn(), trackError: jest.fn() }
  return { useActivityTracking: () => tracking }
})
jest.mock('react-i18next', () => {
  const t = (key: string) => key
  return { useTranslation: () => ({ t }) }
})
jest.mock('@/utils/helpers/crashlyticsLogger', () => ({ logError: jest.fn() }))
// The helpers barrel pulls in navigation/i18n: only what the hook uses, with the same rules.
jest.mock('@/utils/helpers', () => ({
  answerRefusedMessage: (_t: unknown, message: string) => message,
  isInvalidAnswerRequest: (message?: unknown) => typeof message === 'string' && message.startsWith('InvalidRequest'),
  isAnswerChangedElsewhere: (message?: string) =>
    /^InvalidRequest: (AnswerTimeIsInvalid|LastAnswerTimeMustBeGreaterThanOldLastAnswerTime|InvalidRunningTime: Less than old value|QuestionIdsDoNotMatch)$/.test(message ?? ''),
  diffFromNow: () => 0,
  getErrorMessage: () => 'error',
  toast: { error: jest.fn(), info: jest.fn() },
  toISOString: (time?: string) => (time ? new Date(time).toISOString() : ''),
  hasAnyTextualAnswer: () => false
}))

type Hook = ReturnType<typeof useExamSolving>
type Props = Parameters<typeof useExamSolving>[0]
type Body = { lastAnswerTime: number; runningTime: number; questions: { questionId: number; selectedAnswers?: number[]; duration: number; answerTime: number }[] }
type Reply = { data: { status: number; message?: string; data?: object | null } }

const STUDENT_KEY = 'rc.1.AB12C.7'
const GUEST_KEY = 'grc.AB12C.k3x'
const guest: Partial<Props> = {
  isGuest: true,
  guestSession: { token: 'tok-1', code: 'AB12C', domain: 'acme', isLearningSpace: false, backupScope: 'AB12C.k3x' } as Props['guestSession'],
  guestBackupScope: 'AB12C.k3x',
  guestAcademy: { domain: 'acme', isLearningSpace: false }
}
const IDS = [1, 2, 3, 4, 5]
const networkError = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })
const { toast: mockToast } = jest.requireMock('@/utils/helpers')
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

let server: { lastAnswerTime: number; runningTime: number; startTime: number; endTime?: number; rows: Record<number, { duration: number; answerTime: number; selectedAnswers: number[] }> }
let refusals: { message: string; ids: number[]; isLost?: boolean }[]
let examType: ExamType
/** Off: a server from before refusedQuestionIds. */
let isNaming: boolean
/** The response with the questions it did not save; an older server sends the same without that field. */
const reply = (status: number, message: string | undefined, refusedQuestionIds: number[]): Reply => ({
  data: {
    status,
    message,
    data: {
      startTime: new Date(server.startTime).toISOString(),
      runningTime: server.runningTime,
      totalPausedTime: 0,
      ...(isNaming ? { refusedQuestionIds } : {})
    }
  }
})
/** ExamSessionService.AnswerQuestionOnce and ValidateStudentAnswers. */
const save = (body: Body): Reply => {
  const refuse = (message: string, isRefused: (q: Body['questions'][number]) => boolean = () => false) => {
    const ids = isNaming ? body.questions.filter(isRefused).map(q => q.questionId) : []
    refusals.push({ message, ids })
    return reply(0, `InvalidRequest: ${message}`, ids)
  }
  if (server.endTime && body.lastAnswerTime > server.endTime)
    throw { response: { status: 420, data: { status: 420, title: 'Exam has finished', errorKey: 'ExamHasFinished', examEndTime: server.endTime } } }
  const isLate = (q: Body['questions'][number]) => q.answerTime > body.lastAnswerTime
  const isUnmatched = (q: Body['questions'][number]) => !q.answerTime !== !q.duration
  const isOlder = (q: Body['questions'][number]) => {
    const row = server.rows[q.questionId]
    return !!row && (q.duration < row.duration || (!!q.answerTime && q.answerTime < row.answerTime))
  }
  const runningTime = Math.min(body.runningTime, Date.now() - server.startTime + 2000)
  const answered = body.questions.filter(q => q.answerTime && q.duration)
  const others = Object.keys(server.rows).map(Number).filter(id => !answered.some(q => q.questionId === id))
  const total = [...answered.map(q => q.duration), ...others.map(id => server.rows[id].duration)].reduce((sum, d) => sum + d, 0)
  if (body.questions.some(isLate)) return refuse('QuestionAnswerTimeMustBeLessThanOrEqualToLastAnswerTime', isLate)
  if (body.questions.some(isUnmatched)) return refuse('AnswerTimeAndDurationDoesNotMatch', isUnmatched)
  if (body.lastAnswerTime < server.startTime) return refuse('AnswerTimeIsLessThanStartTime')
  if (body.lastAnswerTime > Date.now() + 60_000) return refuse('LastAnswerTimeInFuture')
  if (body.lastAnswerTime < server.lastAnswerTime) return refuse('LastAnswerTimeMustBeGreaterThanOldLastAnswerTime')
  if (runningTime < server.runningTime) return refuse('InvalidRunningTime: Less than old value')
  if (total > body.runningTime) return refuse('InvalidRunningTime: Total answered time cannot be greater than running time')
  if (body.questions.some(isOlder)) return refuse('AnswerTimeIsInvalid', isOlder)
  server.lastAnswerTime = body.lastAnswerTime
  server.runningTime = runningTime
  answered.forEach(q => {
    server.rows[q.questionId] = { duration: q.duration, answerTime: q.answerTime, selectedAnswers: q.selectedAnswers ?? [] }
  })
  return { data: { status: 1, data: null } }
}
const saved = () => Object.fromEntries(Object.entries(server.rows).map(([id, row]) => [id, row.selectedAnswers]))

/** What the screen loads from the server. */
const load = () => ({
  exam: {
    id: 5,
    code: 'AB12C',
    examType,
    status: ExamStatus.InProgress,
    startTime: new Date(server.startTime).toISOString(),
    totalPausedTime: 0,
    duration: server.endTime && new Date(server.endTime - server.startTime).toISOString().slice(11, 19),
    studentExamSessionId: 3616,
    runningTime: server.runningTime,
    lastAnswerTime: server.lastAnswerTime ? new Date(server.lastAnswerTime).toISOString() : undefined
  } as unknown as ExamSessionResponse,
  list: IDS.map(
    id => ({ id, questionAnswerType: QuestionAnswerType.SingleChoice, selectedAnswers: server.rows[id]?.selectedAnswers ?? [], duration: server.rows[id]?.duration ?? 0, answerTime: server.rows[id]?.answerTime ?? 0 }) as unknown as Question
  )
})

const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })
let unmountAll: (() => void)[] = []
const openScreen = async (extra: Partial<Props> = {}) => {
  const screen = {
    hook: undefined as unknown as Hook,
    shown: [] as Question[],
    show: (_next: ReturnType<typeof load> | undefined) => {},
    tap: (questionId: number, answer = 2) =>
      act(async () => {
        void screen.hook.updateQuestionAnswer({ questionId, answer })
        await jest.advanceTimersByTimeAsync(0)
      }),
    leave: () =>
      act(async () => {
        screen.hook.setScreenLeft(true)
        screen.hook.flushPendingAnswers().catch(() => {})
        screen.hook.handleResetExamSolving()
        triggerOfflineSync()
        screen.show(undefined)
        await jest.advanceTimersByTimeAsync(0)
      }),
    comeBack: (loadMs: number) =>
      act(async () => {
        screen.hook.setScreenLeft(false)
        await jest.advanceTimersByTimeAsync(loadMs)
        screen.show(load())
        await jest.advanceTimersByTimeAsync(0)
      })
  }
  const first = load()
  const Host = () => {
    const [questionList, setQuestionList] = useState(first.list)
    const [exam, setExam] = useState<ExamSessionResponse | undefined>(first.exam)
    screen.shown = questionList
    screen.show = next => {
      setQuestionList(next?.list ?? [])
      setExam(next?.exam)
    }
    screen.hook = useExamSolving({
      examCode: 'AB12C',
      exam,
      examId: exam?.id,
      questionList,
      updateQuestionList: setQuestionList,
      updateExam: setExam,
      updateExamLastTimeAnswer: lastAnswerTime => setExam(prev => prev && { ...prev, lastAnswerTime }),
      onAnswersRefused: () => {
        const next = load()
        if (!screen.hook.hasPendingAnswers(next.exam.lastAnswerTime)) screen.show(next)
      },
      handleNextQuestion: jest.fn(),
      ...extra
    })
    return null
  }
  act(() => {
    const root = create(createElement(Host))
    unmountAll.push(() => root.unmount())
  })
  await advance(0)
  return screen
}
const answersOf = (questions: Question[]) => Object.fromEntries(questions.filter(q => q.selectedAnswers?.length).map(q => [q.id, q.selectedAnswers]))

beforeEach(async () => {
  jest.useFakeTimers()
  await AsyncStorage.clear()
  refusals = []
  ;[STUDENT_KEY, GUEST_KEY].forEach(backupKey => forgetSentTimes(sentTimesKey(backupKey, 3616)))
  mockClock.ahead = 0
  isNaming = true
  examType = ExamType.Normal
  // The waits: the same in every run.
  jest.spyOn(Math, 'random').mockReturnValue(0.5)
  mockToast.error.mockClear()
  server = { lastAnswerTime: 0, runningTime: 0, startTime: Date.now() - 60_000, rows: {} }
  mockPost.mockReset()
  mockPost.mockImplementation(async body => save(body))
})
afterEach(() => {
  jest.restoreAllMocks()
  act(() => unmountAll.splice(0).forEach(unmount => unmount()))
  jest.useRealTimers()
})

describe.each([
  ['a student', STUDENT_KEY, {}],
  ['a guest', GUEST_KEY, guest]
])('the study time of %s after a clock correction', (_, _key, extra) => {
  /** Refused for a time in the future once, so the app knows that its clock was ahead. */
  const tapWithFastClock = async (screen: Awaited<ReturnType<typeof openScreen>>, ahead: number) => {
    mockClock.ahead = ahead
    await screen.tap(1, 1)
    await advance(60_000)
  }

  it.each([['1 h', 3_600_000], ['90 s', 90_000]])('a clock %s ahead, the first send without network: the error is not stored', async (_name, ahead) => {
    mockPost.mockImplementationOnce(() => Promise.reject(networkError()))
    const start = Date.now()
    const screen = await openScreen(extra)
    await tapWithFastClock(screen, ahead)
    expect(refusals.map(refusal => refusal.message)).toEqual(['LastAnswerTimeInFuture'])
    expect(saved()).toEqual({ 1: [1] })
    // Opened 60 s after the start, tapped at once, saved within some seconds.
    expect(start - server.startTime).toBe(60_000)
    expect(server.rows[1].duration).toBeLessThanOrEqual(75_000)
    expect(server.runningTime).toBeLessThanOrEqual(75_000)
  })

  /** Q1 at 30 s (when asked), Q3 at 70 s; back on a list read before the save of Q3 (or of both); Q3 again at 80 s. */
  it.each([
    ['only Q3 answered', false, false],
    ['Q1 answered before it and in the list', true, true],
    ['Q1 answered before it and not in the list', true, false]
  ])('the same question again after a return on an older list: its time is counted once (%s)', async (_name, hasQ1, isQ1Listed) => {
    server.startTime = Date.now()
    const screen = await openScreen(extra)
    let older = load()
    await advance(30_000)
    if (hasQ1) await screen.tap(1, 1)
    await advance(20_000)
    if (isQ1Listed) older = load()
    await advance(20_000)
    await screen.tap(3, 3)
    await screen.leave()
    await advance(5000)
    expect(saved()[3]).toEqual([3])
    await act(async () => {
      screen.hook.setScreenLeft(false)
      screen.show(older)
      await jest.advanceTimersByTimeAsync(0)
    })
    await advance(5000)
    await screen.tap(3, 2)
    await advance(60_000)
    const sent = mockPost.mock.calls[mockPost.mock.calls.length - 1][0] as Body
    const total = Object.values(server.rows).reduce((sum, row) => sum + row.duration, 0)
    expect({ saved: saved()[3], refusals, total, q3: server.rows[3].duration, runningTime: sent.runningTime }).toEqual({ saved: [2], refusals: [], total: 80_000, q3: hasQ1 ? 50_000 : 80_000, runningTime: 80_000 })
  })

  it('an older answer on the screen does not replace the saved one', async () => {
    const screen = await openScreen(extra)
    await tapWithFastClock(screen, 90_000)
    expect(saved()).toEqual({ 1: [1] })
    await screen.tap(1, 3)
    await screen.leave()
    // The list is read before the save and shown after it.
    const older = load()
    older.list[0].selectedAnswers = [1]
    older.list[0].duration -= 1000
    await advance(10_000)
    expect(saved()).toEqual({ 1: [3] })
    await act(async () => {
      screen.hook.setScreenLeft(false)
      screen.show(older)
      await jest.advanceTimersByTimeAsync(0)
    })
    expect(answersOf(screen.shown)).toEqual({ 1: [1] })
    mockPost.mockImplementationOnce(() => Promise.reject(networkError()))
    await screen.tap(4)
    await advance(60_000)
    expect(saved()).toEqual({ 1: [3], 4: [2] })
    expect(answersOf(screen.shown)).toEqual({ 1: [3], 4: [2] })
  })
})

describe('the duration of an answer sent before', () => {
  const key = 'rc.durations~1'
  const NOW = 1_000_000
  let ahead = 0
  let startedAt = 0
  const getNow = () => NOW + ahead + performance.now() - startedAt
  const answer = (choice: number, duration: number, isActivelyAnswered = false, questionId = 1) => ({ questionId, selectedAnswers: [choice], answerTime: NOW - 80_000, duration, isActivelyAnswered })
  type Sent = { lastAnswerTime: number; runningTime: number; questions: ReturnType<typeof answer>[] }
  const send = async (questions: Sent['questions'], post: (sheet: Sent) => Promise<Reply> = async () => ({ data: { status: 1 } }), lastAnswerTime = Math.round(getNow())) => {
    const posts: Sent[] = []
    await sendWithRightClock({ lastAnswerTime, runningTime: 90_000, questions }, async (sheet: Sent) => {
      posts.push(sheet)
      return post(sheet)
    }, async () => { ahead = 0 }, getNow, { key }).catch(() => undefined)
    return posts[posts.length - 1].questions.map(q => q.duration)
  }
  const fail = () => Promise.reject(networkError())
  const refuseFuture = async (sheet: Sent): Promise<Reply> => ({ data: sheet.lastAnswerTime > getNow() + 60_000 - ahead ? { status: 0, message: 'InvalidRequest: LastAnswerTimeInFuture' } : { status: 1 } })
  /** The app learns that its clock was ahead. */
  const correct = async () => {
    ahead = 90_000
    await send([answer(1, 1000, true, 9)], refuseFuture)
    expect(ahead).toBe(0)
  }
  beforeEach(() => {
    forgetSentTimes(key)
    ahead = 0
    startedAt = performance.now()
  })

  it('is kept for the same answer and for one the student changed since', async () => {
    await send([answer(1, 30_000, true)])
    await correct()
    expect(await send([answer(1, 10_000)])).toEqual([30_000])
    expect(await send([answer(2, 10_000, true)], fail)).toEqual([30_000])
    // Sent again with another question's tap: still the newest answer.
    expect(await send([answer(2, 10_000), answer(1, 1000, true, 4)])).toEqual([30_000, 1000])
  })

  it('is kept for an answer changed with the fast clock, also with another tap after it', async () => {
    await send([answer(1, 30_000, true)])
    ahead = 90_000
    const changed = { ...answer(2, 95_000), answerTime: NOW + 89_000 }
    expect(await send([changed, answer(1, 1000, true, 4)], refuseFuture)).toEqual([30_000, 1000])
  })

  it('is kept for a new answer with more time than an earlier send, not for one from before the first send', async () => {
    await send([answer(1, 10_000, true)])
    await send([answer(1, 30_000, true)])
    await correct()
    expect(await send([answer(4, 8000)], fail)).toEqual([8000])
    expect(await send([answer(2, 12_000)], fail)).toEqual([30_000])
  })

  it('is kept for the newest answer, also when its last send was refused', async () => {
    await send([answer(2, 20_000, true)])
    await send([answer(3, 30_000, true)])
    await correct()
    await send([answer(2, 35_000, true)], async () => ({ data: { status: 0, message: 'Exam has finished' } }))
    expect(await send([answer(2, 20_000)], fail)).toEqual([30_000])
  })

  it('is not given to another answer, also when that one is sent more than once', async () => {
    await send([answer(1, 10_000, true)])
    await send([answer(3, 30_000, true)])
    await correct()
    expect(await send([answer(1, 10_000)], fail)).toEqual([10_000])
    expect(await send([answer(1, 10_000)], fail)).toEqual([10_000])
  })

  it('is not taken from a send the server would have refused when it was made, also later', async () => {
    ahead = 90_000
    await send([answer(1, 89_000, true)], fail)
    await jest.advanceTimersByTimeAsync(40_000)
    ahead = 0
    await correct()
    expect(await send([answer(1, 10_000)])).toEqual([10_000])
  })

  it('is taken from a slow send the server may hold by the time it ended', async () => {
    ahead = 65_000
    const slow = send([answer(1, 30_000, true)], async () => {
      await wait(10_000)
      throw networkError()
    })
    await jest.advanceTimersByTimeAsync(10_000)
    await slow
    ahead = 0
    await correct()
    expect(await send([answer(1, 10_000)])).toEqual([30_000])
  })
})

describe('the sends kept for an attempt', () => {
  const key = 'rc.kept~1'
  const start = 1_000_000
  const ids = Array.from({ length: 100 }, (_, i) => i + 1)
  const send = (n: number, post: (sheet: object) => Promise<Reply>, isFull = true, endTime?: number) =>
    sendWithRightClock(
      {
        lastAnswerTime: Date.now(),
        runningTime: 200_000 + n * 1000,
        questions: (isFull ? ids : [1 + (n % 100)]).map(questionId => ({ questionId, selectedAnswers: [1 + (n % 3)], answerTime: start, duration: 1000 + n }))
      },
      post, async () => {}, () => Date.now(), { key, endTime }
    ).catch(() => undefined)
  const take = async () => ({ data: { status: 1 } })
  const fail = async () => Promise.reject(networkError())
  beforeEach(() => {
    jest.setSystemTime(start)
    forgetSentTimes(key)
  })
  const sendMany = async (count: number, post: (n: number) => () => Promise<Reply>, isFull = true, endTime?: number) => {
    let most = 0
    for (let n = 0; n < count; n++) {
      await jest.advanceTimersByTimeAsync(1000)
      await send(n, post(n), isFull, endTime)
      most = Math.max(most, countSentSheets(key))
    }
    return most
  }

  it('600 confirmed sends are one entry', async () => {
    expect(await sendMany(600, () => take)).toBe(1)
  })

  it('600 confirmed sends of one question each are one entry', async () => {
    expect(await sendMany(600, () => take, false)).toBe(1)
  })

  it('a confirmed send covers the failed ones before it', async () => {
    expect(await sendMany(600, n => (n % 10 === 9 ? take : fail))).toBeLessThanOrEqual(10)
    expect(countSentSheets(key)).toBe(1)
  })

  it('600 failed sends are one entry while the exam runs', async () => {
    expect(await sendMany(600, () => fail, true, start + 3_600_000)).toBe(1)
  })

  it('a failed send with a longer duration stays, and the next answer keeps that duration', async () => {
    await send(50, fail)
    await jest.advanceTimersByTimeAsync(1000)
    await send(10, take)
    expect(countSentSheets(key)).toBe(2)
  })
})
