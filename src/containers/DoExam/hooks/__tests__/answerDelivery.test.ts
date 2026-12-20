// The exam screen's hook with the real app flusher and the real guest delivery, against a server with the backend's rules.
import { createElement, useState } from 'react'
import { AppState } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, create } from 'react-test-renderer'
import { ExamStatus, ExamType, QuestionAnswerType } from '@/utils/enums'
import { ExamSessionResponse } from '@/utils/types'
import { triggerOfflineSync } from '@/services/offlineSync'
import { runBackupFlight } from '@/utils/helpers/answerBackup'
import { forgetSentTimes, getSentTime, sentTimesKey } from '@/utils/helpers/answerSendPolicy'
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
/** The guest on this device now. */
let mockGuestSession: object | undefined
jest.mock('@/containers/GuestExam/utils/guestSession', () => ({
  getGuestSession: () => mockGuestSession,
  guestBackupKeys: ({ backupScope }: { backupScope: string }) => ({ recoverKey: `grc.${backupScope}`, rollbackKey: `grb.${backupScope}` })
}))
jest.mock('@/containers/DoTextbook/apiClients', () => ({ answerQuestionTextbook: jest.fn() }))
const mockAuthState: { user?: { id: number; academyDomain: string }; selectedAcademy: { id: number } } = { user: { id: 7, academyDomain: 'acme' }, selectedAcademy: { id: 1 } }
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
/** The server never takes this choice. */
const REFUSED = 4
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
const hasRefusedChoice = (q: Body['questions'][number]) => !!q.selectedAnswers?.includes(REFUSED)
/** save, but a sheet with the choice the server never takes is refused as a whole. */
const saveOrRefuse = (body: Body): Reply =>
  body.questions.some(hasRefusedChoice)
    ? reply(0, 'InvalidRequest: QuestionAnswerIsInvalid', body.questions.filter(hasRefusedChoice).map(q => q.questionId))
    : save(body)
const saved = () => Object.fromEntries(Object.entries(server.rows).map(([id, row]) => [id, row.selectedAnswers]))

const OLDER = 'LastAnswerTimeMustBeGreaterThanOldLastAnswerTime'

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
    end: () => {},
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
    const [isEnding, setIsEnding] = useState(false)
    screen.end = () => act(() => setIsEnding(true))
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
      isEnding,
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
const flusherRuns = () =>
  act(async () => {
    triggerOfflineSync()
    await jest.advanceTimersByTimeAsync(1000)
  })
const answersOf = (questions: Question[]) => Object.fromEntries(questions.filter(q => q.selectedAnswers?.length).map(q => [q.id, q.selectedAnswers]))

beforeEach(async () => {
  jest.useFakeTimers()
  await AsyncStorage.clear()
  refusals = []
  ;[STUDENT_KEY, GUEST_KEY].forEach(backupKey => forgetSentTimes(sentTimesKey(backupKey, 3616)))
  mockClock.ahead = 0
  mockAuthState.user = { id: 7, academyDomain: 'acme' }
  mockGuestSession = undefined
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
])('quick taps of %s: each counts at least 1 s, more than the time that ran', (_, key, extra) => {
  const quickTaps = async () => {
    const screen = await openScreen(extra)
    for (const id of [1, 2, 3]) {
      await screen.tap(id)
      await advance(300)
    }
    return screen
  }

  it('made offline, are sent by the app after leaving', async () => {
    mockPost.mockImplementation(() => Promise.reject(networkError()))
    const screen = await quickTaps()
    await advance(5000)
    await screen.leave()
    await advance(1000)
    mockPost.mockImplementation(async body => save(body))
    await flusherRuns()
    expect(refusals).toEqual([])
    expect(saved()).toEqual({ 1: [2], 2: [2], 3: [2] })
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })

  it('saved with the answer of the server lost, are not refused when the app sends them again', async () => {
    mockPost.mockImplementation(async body => {
      save(body)
      throw networkError()
    })
    const screen = await quickTaps()
    await advance(5000)
    await screen.leave()
    mockPost.mockImplementation(async body => save(body))
    await flusherRuns()
    expect(refusals).toEqual([])
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })

  it('written by an older app with the time that ran, are repaired before they are sent', async () => {
    const at = Date.now() - 1000
    const questions = load().list.map(q => (q.id < 4 ? { ...q, selectedAnswers: [2], duration: 1000, answerTime: at } : q))
    await AsyncStorage.setItem(key, JSON.stringify({ lastAnswerTime: at, runningTime: 600, questions, writtenAt: at, studentExamSessionId: 3616, code: 'AB12C', domain: 'acme' }))
    await flusherRuns()
    expect(refusals).toEqual([])
    expect(saved()).toEqual({ 1: [2], 2: [2], 3: [2] })
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })
})

const goOnline = () =>
  act(async () => {
    mockNetListeners.forEach(listener => listener({ isConnected: false }))
    mockNetListeners.forEach(listener => listener({ isConnected: true, isInternetReachable: true }))
    triggerOfflineSync()
    await jest.advanceTimersByTimeAsync(0)
  })
/** The questions of every request from now on. */
const recordPosts = (respond: (body: Body) => Reply) => {
  const posts: number[][] = []
  mockPost.mockImplementation(async (body: Body) => {
    posts.push(body.questions.map(q => q.questionId))
    return respond(body)
  })
  return posts
}

describe.each([
  ['a student', STUDENT_KEY, {}],
  ['a guest', GUEST_KEY, guest]
])('one answer of %s is refused', (_, key, extra) => {
  /** Five answers made offline, the third one a choice the server refuses; it took choice 1 for that question before. */
  const answerOffline = async () => {
    server.rows = { 3: { duration: 1000, answerTime: server.startTime + 1000, selectedAnswers: [1] } }
    server.lastAnswerTime = server.startTime + 1000
    server.runningTime = 1000
    mockPost.mockImplementation(() => Promise.reject(networkError()))
    const screen = await openScreen(extra)
    for (const id of IDS) {
      await screen.tap(id, id === 3 ? REFUSED : 2)
      await advance(200)
    }
    await advance(4000)
    return screen
  }
  const SAVED = { 1: [2], 2: [2], 3: [1], 4: [2], 5: [2] }

  it('five answers in one send: the other four are saved, that one goes back, with one message', async () => {
    const screen = await answerOffline()
    const posts = recordPosts(saveOrRefuse)
    await goOnline()
    await advance(60_000)
    expect(posts).toEqual([IDS, [1, 2, 4, 5]])
    expect(saved()).toEqual(SAVED)
    expect(answersOf(screen.shown)).toEqual(SAVED)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })

  it('five answers sent by the app: the other four are saved', async () => {
    const screen = await answerOffline()
    await screen.leave()
    await advance(1000)
    const posts = recordPosts(saveOrRefuse)
    await flusherRuns()
    await flusherRuns()
    expect(posts).toEqual([IDS, [1, 2, 4, 5]])
    expect(saved()).toEqual(SAVED)
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })

  it.each([['the screen', true], ['the app', false]])('a server without the field refuses the sheet of %s as a whole', async (_by, isOnScreen) => {
    isNaming = false
    const screen = await answerOffline()
    if (!isOnScreen) await screen.leave()
    await advance(1000)
    const posts = recordPosts(saveOrRefuse)
    if (isOnScreen) await goOnline()
    else await flusherRuns()
    await advance(60_000)
    expect(posts).toEqual([IDS])
    expect(saved()).toEqual({ 3: [1] })
    expect(JSON.parse((await AsyncStorage.getItem(key))!).rejected).toBe(true)
    if (!isOnScreen) return
    expect(answersOf(screen.shown)).toEqual({ 3: [1] })
    expect(mockToast.error).toHaveBeenCalledTimes(1)
  })

  it('every answer of the send named: nothing more is sent', async () => {
    const screen = await openScreen(extra)
    const posts = recordPosts(saveOrRefuse)
    await screen.tap(1, REFUSED)
    await screen.tap(2, REFUSED)
    await advance(60_000)
    expect(posts).toEqual([[1, 2]])
    expect(answersOf(screen.shown)).toEqual({})
    expect(mockToast.error).toHaveBeenCalledTimes(1)
  })

  it('every answer of a full sheet named: nothing more is sent', async () => {
    mockPost.mockImplementation(() => Promise.reject(networkError()))
    const screen = await openScreen(extra)
    await screen.tap(1, REFUSED)
    await advance(4000)
    await screen.leave()
    const posts = recordPosts(saveOrRefuse)
    await flusherRuns()
    expect(posts).toEqual([IDS])
    expect(JSON.parse((await AsyncStorage.getItem(key))!).rejected).toBe(true)
  })

  it('the send of the others fails: they are sent again without that one, with one message', async () => {
    const screen = await answerOffline()
    let isDown = false
    const posts = recordPosts(body => {
      if (isDown) throw networkError()
      isDown = body.questions.some(hasRefusedChoice)
      return saveOrRefuse(body)
    })
    await goOnline()
    await advance(3500)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(answersOf(screen.shown)).toEqual(SAVED)
    isDown = false
    await advance(60_000)
    expect(posts.length).toBe(3)
    expect(saved()).toEqual(SAVED)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })

  it('the second send is refused for another answer: all go back, with one message and no third send', async () => {
    const screen = await answerOffline()
    const posts = recordPosts(body => (body.questions.some(hasRefusedChoice) ? saveOrRefuse(body) : reply(0, 'InvalidRequest: AnswerTimeIsInvalid', [4])))
    await goOnline()
    await advance(60_000)
    expect(posts).toEqual([IDS, [1, 2, 4, 5]])
    expect(answersOf(screen.shown)).toEqual({ 3: [1] })
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(JSON.parse((await AsyncStorage.getItem(key))!).rejected).toBe(true)
  })

  it('changed while its send is out: the new choice is saved, with no message', async () => {
    const screen = await openScreen(extra)
    const posts: (number[] | undefined)[] = []
    mockPost.mockImplementation(async body => {
      posts.push(body.questions[0].selectedAnswers)
      await wait(3000)
      return saveOrRefuse(body)
    })
    await screen.tap(1, REFUSED)
    await advance(4500)
    expect(posts).toEqual([[REFUSED]])
    await screen.tap(1, 1)
    await advance(60_000)
    expect(posts).toEqual([[REFUSED], [1]])
    expect(saved()).toEqual({ 1: [1] })
    expect(answersOf(screen.shown)).toEqual({ 1: [1] })
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it('a server that takes only the full list gets the others with the accepted answer of that one', async () => {
    const screen = await answerOffline()
    const posts = recordPosts(body => (body.questions.length < IDS.length ? reply(0, 'InvalidRequest: QuestionIdsDoNotMatch', []) : saveOrRefuse(body)))
    await goOnline()
    await advance(60_000)
    expect(posts).toEqual([IDS, [1, 2, 4, 5], IDS])
    expect(saved()).toEqual(SAVED)
    expect(answersOf(screen.shown)).toEqual(SAVED)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
  })
})

describe('a refusal with HTTP 420', () => {
  const refuseWith = (data: unknown) =>
    mockPost.mockImplementation(async () => {
      throw Object.assign(new Error('Request failed with status code 420'), { response: { status: 420, data } })
    })

  it.each([
    // What the backend's ExceptionHandlingMiddleware writes for a CustomException.
    ['its title', { title: 'This exam has not started', status: 420, traceId: '00-4bf9-00f0-01' }, 'This exam has not started'],
    ['a text of the app when it has no title', { status: 420 }, 'answer_not_accepted'],
    ['a text of the app when the title is empty', { title: '', status: 420 }, 'answer_not_accepted'],
    ['a text of the app when it is not from the backend', '<html></html>', 'answer_not_accepted']
  ])('shows %s', async (_, data, message) => {
    const screen = await openScreen()
    refuseWith(data)
    await screen.tap(1)
    await advance(60_000)
    expect(mockToast.error.mock.calls).toEqual([[message]])
    expect(answersOf(screen.shown)).toEqual({})
  })
})

describe('an answer refused while the student hands in', () => {
  /** Two offline answers, refused by the send of Finish. */
  const handIn = async (respond: (body: Body) => Reply) => {
    const onAnswersRefused = jest.fn()
    mockPost.mockImplementation(() => Promise.reject(networkError()))
    const screen = await openScreen({ onAnswersRefused })
    await screen.tap(1, REFUSED)
    await screen.tap(2)
    await advance(4000)
    recordPosts(respond)
    await act(async () => {
      void screen.hook.flushAllAnswers()
      await jest.advanceTimersByTimeAsync(1000)
    })
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(onAnswersRefused).not.toHaveBeenCalled()
    return { screen, onAnswersRefused }
  }
  const throw420 = (): Reply => {
    throw { response: { status: 420, data: { title: 'This exam has not started', status: 420 } } }
  }

  it.each([
    ['named', true, saveOrRefuse, { 2: [2] }, 'InvalidRequest: QuestionAnswerIsInvalid'],
    ['refused with the whole sheet', false, saveOrRefuse, {}, 'InvalidRequest: QuestionAnswerIsInvalid'],
    ['refused with HTTP 420', true, throw420, {}, 'This exam has not started']
  ])('%s: goes back when Finish fails, with one message and one reload', async (_, names, respond, left, message) => {
    isNaming = names
    const { screen, onAnswersRefused } = await handIn(respond)
    await act(async () => screen.hook.settleQuietRefusal())
    expect(answersOf(screen.shown)).toEqual(left)
    expect(saved()).toEqual(left)
    expect(mockToast.error.mock.calls).toEqual([[message]])
    expect(onAnswersRefused).toHaveBeenCalledTimes(1)
    await act(async () => screen.hook.settleQuietRefusal())
    await advance(60_000)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(onAnswersRefused).toHaveBeenCalledTimes(1)
  })

  it('the others still wait: the reload comes after they are saved', async () => {
    let sends = 0
    const { screen, onAnswersRefused } = await handIn(body => {
      if (++sends === 2) throw networkError()
      return saveOrRefuse(body)
    })
    await act(async () => screen.hook.settleQuietRefusal())
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(onAnswersRefused).not.toHaveBeenCalled()
    await advance(60_000)
    expect(saved()).toEqual({ 2: [2] })
    expect(answersOf(screen.shown)).toEqual({ 2: [2] })
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(onAnswersRefused).toHaveBeenCalledTimes(1)
  })

  it('a restart forgets it', async () => {
    const { screen, onAnswersRefused } = await handIn(saveOrRefuse)
    await act(async () => screen.hook.handleClearStorage())
    await act(async () => screen.hook.settleQuietRefusal())
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(onAnswersRefused).not.toHaveBeenCalled()
  })
})

/** Saves the sheet without question 2 and says so (status 1). */
const saveInTime = (body: Body) => {
  save({ ...body, questions: body.questions.filter(q => q.questionId !== 2) })
  return reply(1, undefined, [2])
}

describe('a guest answer after the exam ended', () => {
  it('goes back with a message, and the others stay', async () => {
    const screen = await openScreen(guest)
    const posts = recordPosts(saveInTime)
    await screen.tap(1)
    await screen.tap(2)
    await advance(60_000)
    expect(posts).toEqual([[1, 2]])
    expect(answersOf(screen.shown)).toEqual({ 1: [2] })
    expect(mockToast.error.mock.calls).toEqual([['answer_after_exam_end']])
    expect(await AsyncStorage.getItem(GUEST_KEY)).toBeNull()
  })

  it('sent by the app: the backup is removed', async () => {
    mockPost.mockImplementation(() => Promise.reject(networkError()))
    const screen = await openScreen(guest)
    await screen.tap(1)
    await screen.tap(2)
    await advance(4000)
    await screen.leave()
    await advance(1000)
    const posts = recordPosts(saveInTime)
    await flusherRuns()
    expect(posts).toEqual([IDS])
    expect(saved()).toEqual({ 1: [2] })
    expect(await AsyncStorage.getItem(GUEST_KEY)).toBeNull()
  })
})

describe('a pop quiz', () => {
  const sheetRefused = () => reply(0, 'InvalidRequest: LastAnswerTimeMustBeGreaterThanOldLastAnswerTime', [])
  beforeEach(() => {
    examType = ExamType.PopQuiz
  })
  /** An answer made offline, sent by the reconnect. */
  const reconnectWith = async (respond: (body: Body) => Reply) => {
    const onAnswersRefused = jest.fn()
    mockPost.mockImplementation(() => Promise.reject(networkError()))
    const screen = await openScreen({ ...guest, onAnswersRefused })
    await screen.tap(1)
    await screen.tap(2)
    await advance(2000)
    const posts = recordPosts(respond)
    await goOnline()
    await advance(5000)
    expect(posts).toEqual([IDS])
    return { screen, onAnswersRefused }
  }

  it.each([['another question', 3, 1], ['the same question', 1, 3]])('a refused resend is forgotten once a later answer (%s) is saved', async (_, id, answer) => {
    const { screen, onAnswersRefused } = await reconnectWith(sheetRefused)
    mockPost.mockImplementation(async body => save(body))
    await screen.tap(id, answer)
    await advance(5000)
    const SAVED = { 1: [2], 2: [2], [id]: [answer] }
    expect(saved()).toEqual(SAVED)
    await act(async () => screen.hook.settleQuietRefusal())
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(onAnswersRefused).not.toHaveBeenCalled()
    expect(answersOf(screen.shown)).toEqual(SAVED)
  })

  it('a refused resend with nothing saved since is shown when Finish fails', async () => {
    const { screen, onAnswersRefused } = await reconnectWith(sheetRefused)
    await act(async () => screen.hook.settleQuietRefusal())
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(onAnswersRefused).toHaveBeenCalledTimes(1)
    expect(answersOf(screen.shown)).toEqual({})
  })

  it('an answer still unsaved after a refused resend goes back when the server names it later', async () => {
    const { screen } = await reconnectWith(sheetRefused)
    const posts = recordPosts(saveInTime)
    await screen.tap(3)
    await advance(60_000)
    expect(posts).toEqual([IDS])
    expect(saved()).toEqual({ 1: [2], 3: [2] })
    expect(answersOf(screen.shown)).toEqual({ 1: [2], 3: [2] })
    expect(mockToast.error.mock.calls).toEqual([['answer_after_exam_end']])
  })

  it('a refused sheet goes back as a whole, also when the server names the answer', async () => {
    const screen = await openScreen(guest)
    const posts = recordPosts(saveOrRefuse)
    await screen.tap(1, REFUSED)
    await advance(60_000)
    expect(posts).toEqual([IDS])
    expect(answersOf(screen.shown)).toEqual({})
    expect(mockToast.error).toHaveBeenCalledTimes(1)
  })

  describe('an answer made after its end', () => {
    it('goes back with a message, and the others stay', async () => {
      const screen = await openScreen(guest)
      const posts = recordPosts(saveInTime)
      await screen.tap(1)
      await screen.tap(2)
      await advance(60_000)
      expect(posts).toEqual([IDS])
      expect(answersOf(screen.shown)).toEqual({ 1: [2] })
      expect(mockToast.error.mock.calls).toEqual([['answer_after_exam_end']])
      expect(await AsyncStorage.getItem(GUEST_KEY)).toBeNull()
    })

    it('does so after a reconnect too', async () => {
      const { screen } = await reconnectWith(saveInTime)
      expect(answersOf(screen.shown)).toEqual({ 1: [2] })
      expect(mockToast.error.mock.calls).toEqual([['answer_after_exam_end']])
    })
  })
})

describe('an answer saved with the response lost, then changed to a refused one', () => {
  const loseResponses = () =>
    mockPost.mockImplementation(async body => {
      save(body)
      throw networkError()
    })
  const goOffline = () => mockPost.mockImplementation(() => Promise.reject(networkError()))
  /** The sheet refused first is a full one, and it takes 3 s. */
  const goOnlineSlowly = async () => {
    mockPost.mockImplementation(async body => {
      await wait(3000)
      return saveOrRefuse(body)
    })
    await goOnline()
    await advance(2000)
  }

  // Seed 488 of the random runs below.
  it.each([['names it', true], ['does not name it', false]])('the next answer is saved, the screen shows the saved one, with one message (a server that %s)', async (_, names) => {
    isNaming = names
    loseResponses()
    const screen = await openScreen()
    await screen.tap(1, 2)
    await advance(4000)
    expect(saved()).toEqual({ 1: [2] })
    goOffline()
    await screen.tap(1, REFUSED)
    await advance(4000)
    await goOnlineSlowly()
    await screen.tap(2, 1)
    await advance(60_000)
    expect(saved()).toEqual({ 1: [2], 2: [1] })
    expect(answersOf(screen.shown)).toEqual({ 1: [2], 2: [1] })
    expect(mockToast.error).toHaveBeenCalledTimes(1)
  })

  it('the send of the others fails: the resend saves them, still with one message', async () => {
    loseResponses()
    const screen = await openScreen()
    await screen.tap(1, 2)
    await advance(4000)
    goOffline()
    await screen.tap(1, REFUSED)
    await screen.tap(2, 1)
    await advance(4000)
    let sends = 0
    const posts = recordPosts(body => {
      if (++sends === 2) throw networkError()
      return saveOrRefuse(body)
    })
    await goOnline()
    await advance(60_000)
    // The resend has the older answer of question 1: named again, and left out again.
    expect(posts).toEqual([IDS, [2, 3, 4, 5], IDS, [2, 3, 4, 5]])
    expect(saved()).toEqual({ 1: [2], 2: [1] })
    expect(answersOf(screen.shown)).toEqual({ 1: [2], 2: [1] })
    expect(mockToast.error).toHaveBeenCalledTimes(1)
  })

  // Seed 30658: the same, and the send that is refused first holds a good answer too.
  it('a good answer sent beside it is saved as well', async () => {
    loseResponses()
    const screen = await openScreen()
    await screen.tap(1, 3)
    await screen.tap(4, 3)
    await advance(4000)
    expect(saved()).toEqual({ 1: [3], 4: [3] })
    goOffline()
    await screen.tap(4, 1)
    await screen.tap(1, REFUSED)
    await advance(4000)
    await goOnlineSlowly()
    await screen.tap(2, 3)
    await screen.tap(3, 2)
    await advance(60_000)
    const SAVED = { 1: [3], 2: [3], 3: [2], 4: [1] }
    expect(saved()).toEqual(SAVED)
    expect(answersOf(screen.shown)).toEqual(SAVED)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
  })
})

describe.each([
  ['a student', STUDENT_KEY, {}],
  ['a guest', GUEST_KEY, guest]
])('the clock of %s was ahead and is corrected', (_, key, extra) => {
  const correctClock = () => { mockClock.ahead = 0 }
  /** Every request from now on. */
  const record = (respond: (body: Body) => Reply | Promise<Reply>) => {
    const bodies: Body[] = []
    mockPost.mockImplementation(async (body: Body) => {
      bodies.push(JSON.parse(JSON.stringify(body)))
      return respond(body)
    })
    return bodies
  }
  /** Question 1 is saved with the fast clock and the response is lost; then the clock is right again. */
  const loseFirst = async (ahead: number) => {
    const first = record(body => {
      save(body)
      throw networkError()
    })
    mockClock.ahead = ahead
    const screen = await openScreen(extra)
    await screen.tap(1)
    await advance(3500)
    expect(saved()).toEqual({ 1: [2] })
    expect(first.length).toBe(1)
    correctClock()
    return { screen, first: first[0] }
  }

  it.each([[5, 1], [30, 2], [59, 2]])('by %s s: the next answer is saved in %s POST(s), with no message', async (seconds, count) => {
    const { screen } = await loseFirst(seconds * 1000)
    const posts = record(save)
    await screen.tap(2)
    await advance(60_000)
    expect(posts.length).toBe(count)
    expect(refusals.map(refusal => refusal.message)).toEqual(count === 2 ? [OLDER] : [])
    expect(saved()).toEqual({ 1: [2], 2: [2] })
    expect(answersOf(screen.shown)).toEqual({ 1: [2], 2: [2] })
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })

  it('the same answer changed again is saved, each time', async () => {
    const { screen, first } = await loseFirst(30_000)
    const posts = record(save)
    await screen.tap(1, 3)
    await advance(5000)
    expect(posts.length).toBe(2)
    expect(saved()).toEqual({ 1: [3] })
    expect(posts[1].lastAnswerTime).toBe(first.lastAnswerTime + 1)
    expect(posts[1].questions[0].answerTime).toBeGreaterThanOrEqual(first.questions[0].answerTime)
    expect(posts[1].questions[0].duration).toBeGreaterThanOrEqual(first.questions[0].duration)
    await screen.tap(1, 1)
    await advance(5000)
    expect(posts.length).toBe(3)
    expect(saved()).toEqual({ 1: [1] })
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it('an answer tapped while the raised one is on its way is saved', async () => {
    const { screen } = await loseFirst(30_000)
    record(async body => {
      await wait(4000)
      return save(body)
    })
    await screen.tap(2)
    await advance(8000)
    await screen.tap(3)
    await advance(60_000)
    expect(saved()).toEqual({ 1: [2], 2: [2], 3: [2] })
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })

  it('the next answer sent by the app after leaving is saved', async () => {
    const { screen } = await loseFirst(30_000)
    mockPost.mockImplementation(() => Promise.reject(networkError()))
    await screen.tap(2)
    await advance(4000)
    await screen.leave()
    await advance(1000)
    const posts = record(save)
    await flusherRuns()
    expect(posts.length).toBe(2)
    expect(saved()).toEqual({ 1: [2], 2: [2] })
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })

  it('an answer not sent before the student left is sent after the return', async () => {
    const { screen } = await loseFirst(30_000)
    mockPost.mockImplementation(() => Promise.reject(networkError()))
    await screen.tap(2)
    await advance(4000)
    await screen.leave()
    await advance(1000)
    // The exam loads, the answers do not go out yet.
    await screen.comeBack(200)
    expect(answersOf(screen.shown)).toEqual({ 1: [2], 2: [2] })
    record(save)
    await advance(60_000)
    expect(saved()).toEqual({ 1: [2], 2: [2] })
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })

  it('after a return, two taps get increasing times after the saved one', async () => {
    const { screen } = await loseFirst(30_000)
    await screen.leave()
    record(save)
    await flusherRuns()
    await screen.comeBack(200)
    const savedAt = server.lastAnswerTime
    const posts = record(save)
    await screen.tap(1, 3)
    const first = JSON.parse((await AsyncStorage.getItem(key))!).lastAnswerTime
    await screen.tap(2)
    const second = JSON.parse((await AsyncStorage.getItem(key))!).lastAnswerTime
    expect([first - savedAt, second - savedAt]).toEqual([1, 2])
    await advance(60_000)
    expect(posts.length).toBe(1)
    expect(refusals).toEqual([])
    expect(saved()).toEqual({ 1: [3], 2: [2] })
  })

  it('a refused change of the saved answer goes back, the next one is saved', async () => {
    const { screen } = await loseFirst(30_000)
    record(saveOrRefuse)
    await screen.tap(1, REFUSED)
    await screen.tap(2)
    await advance(60_000)
    expect(saved()).toEqual({ 1: [2], 2: [2] })
    expect(answersOf(screen.shown)).toEqual({ 1: [2], 2: [2] })
    expect(mockToast.error.mock.calls).toEqual([['InvalidRequest: QuestionAnswerIsInvalid']])
  })

  it('a server that takes only the full list gets it with the raised time', async () => {
    const { screen } = await loseFirst(30_000)
    const posts = record(body => (body.questions.length < IDS.length ? reply(0, 'InvalidRequest: QuestionIdsDoNotMatch', []) : save(body)))
    await screen.tap(2)
    await advance(60_000)
    expect(posts.map(body => body.questions.length)).toEqual([2, 5, 5])
    expect(saved()).toMatchObject({ 1: [2], 2: [2] })
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it('near the end, an answer not sent yet is sent in time after the correction', async () => {
    server = { lastAnswerTime: 0, runningTime: 0, startTime: Date.now(), endTime: Date.now() + 45_000, rows: {} }
    mockClock.ahead = 30_000
    const screen = await openScreen(extra)
    await screen.tap(1)
    await advance(18_000)
    expect(saved()).toEqual({ 1: [2] })
    mockPost.mockImplementation(() => Promise.reject(networkError()))
    await screen.tap(2)
    await advance(4000)
    correctClock()
    const posts = record(save)
    await screen.tap(3)
    await advance(60_000)
    expect(posts.length).toBe(1)
    expect(saved()).toEqual({ 1: [2], 2: [2], 3: [2] })
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it('near the end, also when the answer was made just after the saved one', async () => {
    server = { lastAnswerTime: 0, runningTime: 0, startTime: Date.now(), endTime: Date.now() + 34_000, rows: {} }
    mockClock.ahead = 30_000
    const screen = await openScreen(extra)
    await screen.tap(1)
    await advance(3500)
    expect(saved()).toEqual({ 1: [2] })
    await advance(1000)
    await screen.tap(2)
    correctClock()
    const posts = record(save)
    await screen.tap(3)
    await advance(60_000)
    expect(posts.length).toBe(1)
    expect(saved()).toEqual({ 1: [2], 2: [2], 3: [2] })
  })

  it.each([['a little ahead', 15_000, 21_000], ['on its way', 1000, 25_000]])('near the end, an answer gets no time after the end from an earlier one (%s)', async (kind, pause, length) => {
    const isOnItsWay = kind === 'on its way'
    server = { lastAnswerTime: 0, runningTime: 0, startTime: Date.now(), endTime: Date.now() + length, rows: {} }
    mockClock.ahead = isOnItsWay ? 30_000 : 22_000
    const screen = await openScreen(extra)
    mockPost.mockImplementation(async body => {
      await wait(isOnItsWay ? 5000 : 0)
      return save(body)
    })
    await screen.tap(1)
    await advance(3500)
    correctClock()
    await advance(pause)
    if (isOnItsWay) expect(saved()).toEqual({})
    mockPost.mockImplementation(async body => save(body))
    await screen.tap(2)
    expect(JSON.parse((await AsyncStorage.getItem(key))!).lastAnswerTime).toBeLessThanOrEqual(server.endTime!)
    await advance(60_000)
    expect(saved()).toEqual({ 1: [2], 2: [2] })
  })

  it('an answer changed while its older value waits to be sent: the newer one is saved after the correction', async () => {
    mockClock.ahead = 30_000
    const screen = await openScreen(extra)
    mockPost.mockImplementation(async body => {
      await wait(5000)
      return save(body)
    })
    await screen.tap(1)
    await advance(3500)
    await screen.tap(2)
    await advance(3500)
    await screen.tap(2, 1)
    correctClock()
    await screen.tap(3)
    await advance(60_000)
    expect(saved()).toEqual({ 1: [2], 2: [1], 3: [2] })
    expect(answersOf(screen.shown)).toEqual(saved())
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })

  it('changed twice after the correction, the first with a lost response: the second is not taken for saved', async () => {
    mockClock.ahead = 30_000
    const screen = await openScreen(extra)
    await screen.tap(1)
    await advance(5000)
    expect(saved()).toEqual({ 1: [2] })
    correctClock()
    mockPost.mockImplementation(async body => {
      save(body)
      throw networkError()
    })
    await screen.tap(1, 3)
    await advance(3500)
    expect(saved()).toEqual({ 1: [3] })
    mockPost.mockImplementation(() => Promise.reject(networkError()))
    await screen.tap(1, 1)
    await screen.leave()
    await advance(1000)
    mockPost.mockImplementation(async body => save(body))
    await screen.comeBack(100)
    await advance(60_000)
    expect(saved()).toEqual({ 1: [1] })
    expect(answersOf(screen.shown)).toEqual({ 1: [1] })
  })

  it('a clock that jumps further ahead than the server takes: the next answer is sent after the saved one', async () => {
    const { screen } = await loseFirst(30_000)
    mockClock.ahead = 90_000
    const posts = record(save)
    await screen.tap(2)
    await advance(60_000)
    expect(posts.length).toBe(2)
    expect(refusals.map(refusal => refusal.message)).toEqual(['LastAnswerTimeInFuture'])
    expect(saved()).toEqual({ 1: [2], 2: [2] })
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it('a send stopped by a restart leaves no time behind', async () => {
    const { screen } = await loseFirst(30_000)
    let release: (outcome: 'retry') => void = () => {}
    void runBackupFlight(key, () => new Promise(resolve => { release = resolve }))
    const posts = record(save)
    await screen.tap(2)
    await advance(5000)
    await act(async () => screen.hook.handleClearStorage())
    await act(async () => {
      release('retry')
      await jest.advanceTimersByTimeAsync(1000)
    })
    expect(posts).toEqual([])
    expect(getSentTime(sentTimesKey(key, 3616))).toBeUndefined()
  })

  it('in the last minute, a raised time after the end is not sent', async () => {
    server.endTime = Date.now() + 30_000
    const { screen } = await loseFirst(30_000)
    const posts = record(save)
    await screen.tap(2)
    await advance(10_000)
    expect(posts.length).toBe(1)
    expect(refusals.map(refusal => refusal.message)).toEqual([OLDER])
    expect(saved()).toEqual({ 1: [2] })
    expect(mockToast.error.mock.calls).toEqual([[`InvalidRequest: ${OLDER}`]])
  })

  it('a raised time the server takes for after the end leaves the first refusal', async () => {
    const { screen } = await loseFirst(30_000)
    // Ended early by the teacher: the app does not know it yet.
    server.endTime = server.lastAnswerTime
    const posts = record(save)
    await screen.tap(2)
    await advance(10_000)
    expect(posts.length).toBe(2)
    expect(mockToast.error.mock.calls).toEqual([[`InvalidRequest: ${OLDER}`]])
  })

  it('a time more than 60 s ahead of the server is not sent', async () => {
    const { screen } = await loseFirst(59_000)
    const posts = record(body => {
      // The clock of the app is now 10 s behind.
      mockClock.ahead = -10_000
      return save(body)
    })
    await screen.tap(2)
    await advance(5000)
    expect(posts.length).toBe(1)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
  })

  it('a clock that was right takes no other path', async () => {
    const { screen } = await loseFirst(0)
    const posts = record(save)
    await screen.tap(2)
    await advance(60_000)
    expect(posts.length).toBe(1)
    expect(refusals).toEqual([])
    // Another device answered later: refused once, not sent again.
    server.lastAnswerTime = Date.now() + 20_000
    await screen.tap(3)
    await advance(5000)
    expect(posts.length).toBe(2)
    expect(refusals.map(refusal => refusal.message)).toEqual([OLDER])
    expect(mockToast.error).toHaveBeenCalledTimes(1)
  })
})

describe.each([
  ['a student', STUDENT_KEY, {}],
  ['a guest', GUEST_KEY, guest]
])('the screen of %s shows the saved answers', (_, key, extra) => {
  const isSettled = async () => (await AsyncStorage.getItem(key)) === null || JSON.parse((await AsyncStorage.getItem(key))!).rejected

  it('a send from before the leave is refused while the same sheet waits, then that one gets no answer: the next tap sends all', async () => {
    const screen = await openScreen(extra)
    mockPost.mockImplementation(() => Promise.reject(networkError()))
    await screen.tap(3, REFUSED)
    await advance(3500)
    // As after a return from the background: from now on the sends have the whole sheet.
    await act(async () => { void screen.hook.handleRecoverExamAnswer(key, () => {}, true) })
    await advance(100)
    await screen.tap(1, REFUSED)
    mockPost.mockImplementation(async body => {
      await wait(5000)
      return saveOrRefuse(body)
    })
    await screen.leave()
    await advance(1000)
    await screen.comeBack(200)
    expect(answersOf(screen.shown)).toEqual({ 1: [REFUSED], 3: [REFUSED] })
    mockPost.mockImplementation(() => Promise.reject(networkError()))
    await advance(4000)
    mockPost.mockImplementation(async body => saveOrRefuse(body))
    await screen.tap(2)
    await advance(60_000)
    expect(saved()).toEqual({ 2: [2] })
    expect(answersOf(screen.shown)).toEqual({ 2: [2] })
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(await isSettled()).toBe(true)
  })

  it('the recovered sheet is refused while a send from before the leave waits: the answers go back, with a message', async () => {
    const takes = (ms: number) =>
      mockPost.mockImplementation(async body => {
        await wait(ms)
        if (body.questions.some(hasRefusedChoice)) throw { response: { status: 420, data: { title: 'Answer is not valid' } } }
        return save(body)
      })
    takes(5000)
    const screen = await openScreen(extra)
    await screen.tap(1, REFUSED)
    await advance(3200)
    await screen.tap(2)
    await advance(3300)
    await screen.tap(3, REFUSED)
    takes(3000)
    await screen.leave()
    await screen.comeBack(100)
    await advance(60_000)
    expect(answersOf(screen.shown)).toEqual(saved())
    expect(mockToast.error).toHaveBeenCalled()
    expect(await isSettled()).toBe(true)
  })

  it('a send from before the leave is saved after the return', async () => {
    const takes = (ms: number) =>
      mockPost.mockImplementation(async body => {
        await wait(ms)
        if (body.questions.some(hasRefusedChoice)) throw { response: { status: 420, data: { title: 'Answer is not valid' } } }
        return save(body)
      })
    takes(5000)
    const screen = await openScreen(extra)
    await screen.tap(1, REFUSED)
    await advance(3200)
    await screen.tap(2)
    await advance(3300)
    await screen.tap(3)
    takes(300)
    // One send is out and one waits: the last tap's send goes out after both.
    await screen.leave()
    await screen.comeBack(100)
    await advance(60_000)
    expect(saved()).toEqual({ 2: [2], 3: [2] })
    expect(answersOf(screen.shown)).toEqual(saved())
    expect(await isSettled()).toBe(true)
  })

  it('a tap waits for a flush while the sheet before it is refused, then is refused too: it goes back (a server that does not name it)', async () => {
    isNaming = false
    mockPost.mockImplementation(async body => {
      await wait(1000)
      return saveOrRefuse(body)
    })
    const resend = () => screen.hook.handleRecoverExamAnswer(key, () => {}, true)
    const screen = await openScreen(extra)
    await screen.tap(2)
    await advance(3500)
    await screen.tap(4, REFUSED)
    await act(async () => { void resend() })
    await screen.tap(1, 1)
    // As after a reconnect.
    await act(async () => { void screen.hook.flushPendingAnswers().finally(resend) })
    await advance(60_000)
    expect(answersOf(screen.shown)).toEqual(saved())
    expect(mockToast.error).toHaveBeenCalled()
    expect(await isSettled()).toBe(true)
  })

  it('an answer is taken back with a refused sheet, and a waiting send still saves it (a server that does not name it)', async () => {
    isNaming = false
    mockPost.mockImplementation(async body => {
      await wait(4000)
      return saveOrRefuse(body)
    })
    const screen = await openScreen(extra)
    await screen.tap(1, 1)
    await advance(10_000)
    await screen.tap(1, 3)
    await screen.tap(2, REFUSED)
    await advance(3500)
    await screen.tap(2, 3)
    await screen.tap(4, REFUSED)
    await advance(4000)
    await screen.tap(4, 1)
    // The whole sheet, as after a return from the background.
    await act(async () => { void screen.hook.handleRecoverExamAnswer(key, () => {}, true) })
    await advance(60_000)
    expect(saved()).toEqual({ 1: [3], 2: [3], 4: [1] })
    expect(answersOf(screen.shown)).toEqual(saved())
    expect(await isSettled()).toBe(true)
  })
})

describe.each([
  ['a student', {}],
  ['a guest', guest]
])('a question of %s whose saved answer is newer than the screen knows', (_, extra) => {
  let net: 'ok' | 'off' | 'lost'
  beforeEach(() => {
    net = 'ok'
    mockPost.mockImplementation(async body => {
      if (net === 'off') throw networkError()
      const response = saveOrRefuse(body)
      if (net === 'lost') throw networkError()
      return response
    })
  })
  /** Question 3 is saved, its response is lost; the next choice for it is refused, and the resend without it fails. */
  const loseResponseThenRefuse = async () => {
    const screen = await openScreen(extra)
    await advance(10_000)
    net = 'lost'
    await screen.tap(3, 3)
    await advance(4000)
    expect(saved()).toEqual({ 3: [3] })
    net = 'ok'
    await screen.tap(2, 1)
    await screen.tap(3, REFUSED)
    mockPost.mockImplementationOnce(async body => {
      net = 'off'
      return saveOrRefuse(body)
    })
    await advance(4000)
    expect(answersOf(screen.shown)).toEqual({ 2: [1] })
    return screen
  }

  it('the next answer to it is saved', async () => {
    const screen = await loseResponseThenRefuse()
    mockToast.error.mockClear()
    await screen.tap(3, 2)
    net = 'ok'
    await advance(60_000)
    expect(saved()).toEqual({ 2: [1], 3: [2] })
    expect(answersOf(screen.shown)).toEqual(saved())
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it('the next answer to it after a return is saved, also with another answer before it', async () => {
    const screen = await openScreen(extra)
    const older = load()
    await advance(10_000)
    await screen.tap(3, 3)
    await screen.leave()
    await advance(10_000)
    expect(saved()).toEqual({ 3: [3] })
    // The list is read before the save and shown after it.
    await act(async () => {
      screen.hook.setScreenLeft(false)
      screen.show(older)
      await jest.advanceTimersByTimeAsync(0)
    })
    await screen.tap(4, 2)
    await screen.tap(3, 2)
    await advance(60_000)
    expect(saved()).toEqual({ 3: [2], 4: [2] })
    expect(answersOf(screen.shown)).toEqual(saved())
    expect(mockToast.error).not.toHaveBeenCalled()
  })
})

describe('random taps, networks, leaves and returns', () => {
  const random = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
  /** How often one question may be named for its older value in one run. */
  const MAX_NAMED = 2
  /** How often the app may be told that a time is refused, for each clock that was ahead: once per sheet made before the app knew. */
  const MAX_CLOCK_REFUSALS = 3
  // More runs: FUZZ_N=500 FUZZ_FROM=1.
  const from = Number(process.env.FUZZ_FROM || 1)
  const count = Number(process.env.FUZZ_N || 40)

  it.each([['every choice is accepted', ''], ['one choice is refused', 'status 0'], ['one choice is refused by an older server', 'older'], ['one choice is refused with HTTP 420', '420'], ['a clock up to 59 s ahead is corrected', '', true], ['a clock up to 59 s ahead is corrected, and one choice is refused', 'status 0', true], ['a clock up to 59 s ahead is corrected, then jumps up to 90 s ahead', '', true, true], ['a clock up to 59 s ahead is corrected near the end of the exam', '', true, false, true]])('%s: the screen shows what is saved, no answer is lost or taken back without a message', async (_, refusedBy, isClockAhead = false, isJumpingAgain = false, isEnding = false) => {
    const appListeners = new Set<(state: string) => void>()
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: (state: string) => void) => {
      appListeners.add(listener)
      return { remove: () => appListeners.delete(listener) }
    }) as never)
    const bad: object[] = []
    for (let seed = from; seed < from + count; seed++) {
      const next = random(seed * 7919)
      for (let i = 0; i < 5; i++) next()
      // Its own numbers: the other modes keep the runs of their seeds.
      const nextClock = random(seed * 104729)
      mockClock.ahead = isClockAhead ? 5000 + Math.floor(nextClock() * 54_000) : 0
      const log: string[] = mockClock.ahead ? [`ahead:${mockClock.ahead}`] : []
      // The waits too: a run repeats by its seed.
      jest.spyOn(Math, 'random').mockImplementation(random(seed))
      await AsyncStorage.clear()
      forgetSentTimes(sentTimesKey(STUDENT_KEY, 3616))
      mockToast.error.mockClear()
      refusals = []
      isNaming = refusedBy !== 'older'
      server = { lastAnswerTime: 0, runningTime: 0, startTime: Date.now() - 1000, rows: {} }
      if (isEnding) server.endTime = server.startTime + 1000 * (20 + Math.floor(nextClock() * 60))
      let jumpsLeft = isJumpingAgain ? 1 : 0
      let net = 'ok'
      const refusedWith = new Set<string>()
      /** Every answer the student gave, in order; and the questions where a save put an earlier one over a later one. */
      const given: Record<number, string[]> = {}
      const overwritten = new Set<number>()
      /** The questions the last response named, when it refused that send. */
      let namedBefore: number[] = []
      const take = (body: Body): Reply => {
        if (refusedBy && body.questions.some(hasRefusedChoice)) {
          // Only the named ones may be lost: the others of that send go out again.
          body.questions.filter(q => refusedBy !== 'status 0' || hasRefusedChoice(q)).forEach(q => refusedWith.add(`${q.questionId}:${JSON.stringify(q.selectedAnswers ?? [])}`))
          if (refusedBy === '420') throw { response: { status: 420, data: { title: 'Answer is not valid' } } }
        }
        const before = saved()
        const response = refusedBy ? saveOrRefuse(body) : save(body)
        Object.entries(saved()).forEach(([id, answers]) => {
          const order = given[+id] ?? []
          if (before[id] && order.lastIndexOf(JSON.stringify(answers)) < order.indexOf(JSON.stringify(before[id]))) overwritten.add(+id)
        })
        // Sent again without the named ones and refused for others: the app takes all of it back, with a message.
        const named = (response.data.status === 0 && (response.data.data as { refusedQuestionIds?: number[] })?.refusedQuestionIds) || []
        if (named.length && namedBefore.length && !body.questions.some(q => namedBefore.includes(q.questionId))) body.questions.forEach(q => refusedWith.add(`${q.questionId}:${JSON.stringify(q.selectedAnswers ?? [])}`))
        namedBefore = named
        return response
      }
      mockPost.mockImplementation(async sent => {
        const mode = net
        const body = JSON.parse(JSON.stringify(sent))
        const x = next()
        if (mode === 'off') {
          await wait(50)
          throw networkError()
        }
        if (mode === '502') {
          await wait(100)
          throw { response: { status: 502, data: {} } }
        }
        if (mode === 'lost') {
          await wait(300)
          const before = refusals.length
          try {
            take(body)
          } catch {
            // The answer of the server is lost either way.
          }
          refusals.slice(before).forEach(refusal => (refusal.isLost = true))
          throw networkError()
        }
        await wait(mode === 'slow' ? x * 14_000 : 50 + x * 400)
        return take(body)
      })
      const tapped: Record<number, string> = {}
      /** Answered in time, with a time after the end: these may be lost. */
      const tooLate = new Set<number>()
      const screen = await openScreen()
      /** The tapped answers on the screen, with the number of messages shown before the tap. */
      const onShow = new Map<number, { before: number; takenBackAt?: number }>()
      const messages = () => mockToast.error.mock.calls.length
      const silent: number[] = []
      const isShownAsTapped = (id: number) => JSON.stringify(screen.shown.find(q => q.id === id)?.selectedAnswers) === tapped[id]
      const checkTakenBack = () =>
        Array.from(onShow).forEach(([id, shown]) => {
          if (!shown.takenBackAt && isShownAsTapped(id)) return
          shown.takenBackAt ??= Date.now()
          if (messages() > shown.before) onShow.delete(id)
          // The message may wait for the resend without the refused answer (one request, at most 15 s).
          else if (Date.now() - shown.takenBackAt > 15_000) {
            onShow.delete(id)
            silent.push(id)
          }
        })
      let isOpen = true
      const steps = 6 + Math.floor(next() * 14)
      for (let step = 0; step < steps; step++) {
        if (mockClock.ahead && nextClock() < 0.2) {
          log.push('correct')
          mockClock.ahead = 0
        } else if (!mockClock.ahead && jumpsLeft && nextClock() < 0.2) {
          jumpsLeft--
          mockClock.ahead = 5000 + Math.floor(nextClock() * 85_000)
          log.push(`ahead:${mockClock.ahead}`)
        }
        const x = next()
        if (x < 0.5 && isOpen && !(server.endTime && Date.now() > server.endTime)) {
          const id = 1 + Math.floor(next() * 4)
          const answer = 1 + Math.floor(next() * 4)
          log.push(`tap${id}=${answer}`)
          const before = messages()
          // The time the app gives this answer: by its clock, or just after the one the server holds.
          const at = Math.max(Date.now() + mockClock.ahead, server.lastAnswerTime + 1)
          await screen.tap(id, answer)
          if (server.endTime && at > server.endTime) tooLate.add(id)
          else tooLate.delete(id)
          tapped[id] = JSON.stringify(screen.shown.find(q => q.id === id)?.selectedAnswers)
          ;(given[id] ??= []).push(tapped[id])
          onShow.set(id, { before })
        } else if (x < 0.68) {
          const before = net
          net = ['ok', 'off', '502', 'slow', 'lost'][Math.floor(next() * 5)]
          log.push(`net:${net}`)
          if (before === 'off' && net !== 'off') {
            log.push('reconnect')
            await act(async () => {
              mockNetListeners.forEach(listener => listener({ isConnected: false }))
              mockNetListeners.forEach(listener => listener({ isConnected: true, isInternetReachable: true }))
              triggerOfflineSync()
              await jest.advanceTimersByTimeAsync(0)
            })
          }
        } else if (x < 0.8) {
          log.push(isOpen ? 'leave' : 'return')
          onShow.clear()
          if (isOpen) await screen.leave()
          else await screen.comeBack(Math.floor(next() * 300))
          isOpen = !isOpen
        } else if (x < 0.86 && isOpen) {
          log.push('background')
          await act(async () => {
            Array.from(appListeners).forEach(listener => listener('background'))
            await jest.advanceTimersByTimeAsync(Math.floor(next() * 3000))
            Array.from(appListeners).forEach(listener => listener('active'))
            await jest.advanceTimersByTimeAsync(0)
          })
        }
        const pause = Math.floor(next() * next() * 12_000)
        log.push(`+${pause}`)
        await advance(pause)
        checkTakenBack()
      }
      net = 'ok'
      mockClock.ahead = 0
      if (!isOpen) await screen.comeBack(200)
      for (let part = 0; part < 10; part++) {
        await advance(15_000)
        checkTakenBack()
      }
      // The exam is over: its screen closes, and the app sends what is left.
      if (isEnding) {
        await screen.leave()
        await flusherRuns()
        await flusherRuns()
      }
      const lost = Object.keys(tapped).filter(id => tapped[+id] !== JSON.stringify(server.rows[+id]?.selectedAnswers ?? []) && !refusedWith.has(`${id}:${tapped[+id]}`) && !tooLate.has(+id))
      const backup = JSON.parse((await AsyncStorage.getItem(STUDENT_KEY)) || 'null')
      const onScreen = answersOf(screen.shown)
      const onServer = Object.fromEntries(Object.entries(saved()).filter(([, answers]) => answers.length))
      // A refused question is back at its accepted value. When the server saved a newer one (its response was lost), a resend
      // of the sheet has that older value: the server names it, and the others are saved without it. Not over and over.
      // The same after a clock correction: an answer with a time after the exam's end is refused, the sheet before it is older.
      const timesNamed = (id: number) => refusals.filter(({ ids }) => ids.includes(id)).length
      // After a clock correction the first send may be refused for its time: it goes out once more with a later one.
      // When that refusal is lost, the app can only send the same again.
      const timesSeen = (text: string) => refusals.filter(refusal => refusal.message === text && !refusal.isLost).length
      const isClockRefusal = (message: string) => (isClockAhead && message === OLDER) || (isJumpingAgain && message === 'LastAnswerTimeInFuture')
      const isExpected = ({ message, ids, isLost }: typeof refusals[number]) =>
        (isClockRefusal(message) && (isLost || timesSeen(message) <= MAX_CLOCK_REFUSALS * (isJumpingAgain ? 2 : 1))) ||
        // An older server names none.
        (!isNaming && message === 'AnswerTimeIsInvalid' && refusedWith.size > 0 && timesSeen(message) <= MAX_NAMED) ||
        message === 'AnswerTimeIsInvalid' && ids.length > 0 &&
        ids.every(id => timesNamed(id) <= MAX_NAMED && (isClockAhead || Array.from(refusedWith).some(key => key.startsWith(`${id}:`))))
      const unexpected = refusals.filter(refusal => !isExpected(refusal))
      if (silent.length || lost.length || overwritten.size || unexpected.length || (backup && !backup.rejected) || (!isEnding && JSON.stringify(onScreen) !== JSON.stringify(onServer)))
        bad.push({ seed, silent, lost, overwritten: Array.from(overwritten), tapped, onScreen, onServer, refusals: unexpected, isBackupLeft: !!backup && !backup.rejected, log: log.join(' ') })
      act(() => unmountAll.splice(0).forEach(unmount => unmount()))
      await advance(40_000)
    }
    expect(bad).toEqual([])
  }, 600_000)
})

it('a restored sheet sent with a higher running time than it was stored with keeps the higher one', async () => {
  const at = Date.now() - 1000
  const questions = load().list.map(q => (q.id < 4 ? { ...q, selectedAnswers: [2], duration: 0, answerTime: at } : q))
  await AsyncStorage.setItem(STUDENT_KEY, JSON.stringify({ lastAnswerTime: at, runningTime: 600, questions, writtenAt: at }))
  mockPost.mockImplementation(async body => {
    save(body)
    throw networkError()
  })
  const screen = await openScreen()
  await advance(1000)
  expect(server.runningTime).toBe(3000)
  await screen.leave()
  expect(JSON.parse((await AsyncStorage.getItem(STUDENT_KEY))!).runningTime).toBe(3000)
})

describe.each([
  ['a student', STUDENT_KEY, {}],
  ['a guest', GUEST_KEY, guest]
])('the answers of %s after a pause', (_, key, extra) => {
  /** Question 1 tapped while the server already had the pause; the screen then shows the pause. */
  const pauseWithAnswer = async (secondsLeft?: number) => {
    if (secondsLeft) server.endTime = Math.ceil(Date.now() / 1000) * 1000 + secondsLeft * 1000
    if (secondsLeft) server.startTime = server.endTime! - 600_000
    mockPost.mockImplementation(async () => {
      throw { response: { status: 423, data: { errorKey: 'ExamHasPaused' } } }
    })
    const screen = await openScreen(extra)
    await screen.tap(1)
    await advance(4000)
    expect(mockPost).toHaveBeenCalledTimes(1)
    const show = (status: ExamStatus) =>
      act(async () => {
        const { exam } = load()
        screen.show({ exam: { ...exam, status }, list: screen.shown })
        await jest.advanceTimersByTimeAsync(0)
      })
    await show(ExamStatus.Paused)
    return { screen, posts: recordPosts(save), pause: () => show(ExamStatus.Paused), resume: () => show(ExamStatus.InProgress) }
  }

  // Math.random is 0.5 here: the wait after a reconnect is 1.5 s.
  it('are sent once, after a random wait', async () => {
    const { posts, resume } = await pauseWithAnswer()
    await resume()
    await advance(1400)
    expect(posts).toEqual([])
    await advance(200)
    expect(posts).toHaveLength(1)
    await advance(60_000)
    expect(posts).toHaveLength(1)
    expect(saved()).toEqual({ 1: [2] })
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })

  it('are sent at once with less than 10 s left', async () => {
    const { posts, resume } = await pauseWithAnswer(13)
    await resume()
    expect(posts).toHaveLength(1)
    expect(saved()).toEqual({ 1: [2] })
  })

  it('wait with more than 10 s left', async () => {
    const { posts, resume } = await pauseWithAnswer(16)
    await resume()
    expect(posts).toEqual([])
    await advance(1600)
    expect(posts).toHaveLength(1)
  })

  it('a new pause during the wait: nothing is sent', async () => {
    const { posts, pause, resume } = await pauseWithAnswer()
    await resume()
    await advance(1000)
    await pause()
    await advance(20_000)
    expect(posts).toEqual([])
    await resume()
    await advance(1600)
    expect(posts).toHaveLength(1)
  })

  it('are sent at once when the app goes to the background during the wait', async () => {
    const appStateListeners: ((state: string) => void)[] = []
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: (state: string) => void) => {
      appStateListeners.push(listener)
      return { remove: () => void appStateListeners.splice(appStateListeners.indexOf(listener), 1) }
    }) as any)
    const { posts, resume } = await pauseWithAnswer()
    await resume()
    await advance(500)
    expect(posts).toEqual([])
    await act(async () => {
      appStateListeners.forEach(listener => listener('background'))
      await jest.advanceTimersByTimeAsync(0)
    })
    expect(posts).toHaveLength(1)
    await advance(60_000)
    expect(posts).toHaveLength(1)
    expect(saved()).toEqual({ 1: [2] })
  })

  it('left during the wait: only the app sends them', async () => {
    const { screen, resume } = await pauseWithAnswer()
    mockPost.mockClear()
    mockPost.mockImplementation(() => Promise.reject(networkError()))
    await resume()
    await advance(1000)
    expect(mockPost).not.toHaveBeenCalled()
    await screen.leave()
    // Offline: the app tries, and tries again at its next trigger.
    const triesOfTheApp = mockPost.mock.calls.length
    expect(triesOfTheApp).toBeGreaterThan(0)
    await advance(20_000)
    expect(mockPost).toHaveBeenCalledTimes(triesOfTheApp)
  })

  it('a tap during the wait goes with them', async () => {
    const { screen, posts, resume } = await pauseWithAnswer()
    await resume()
    await advance(1000)
    await screen.tap(2, 3)
    await advance(60_000)
    expect(posts).toEqual([[1, 2]])
    expect(saved()).toEqual({ 1: [2], 2: [3] })
    expect(await AsyncStorage.getItem(key)).toBeNull()
  })
})

describe.each([
  ['an exam of a student', ExamType.Normal, {}],
  ['an exam of a guest', ExamType.Normal, guest],
  ['a pop quiz of a student', ExamType.PopQuiz, {}],
  ['a pop quiz of a guest', ExamType.PopQuiz, guest]
])('an answer refused while the student hands in %s, and Finish succeeds', (_, type, extra) => {
  beforeEach(() => {
    examType = type
  })
  const refusedText = 'InvalidRequest: QuestionAnswerIsInvalid'
  const handIn = (screen: Awaited<ReturnType<typeof openScreen>>) =>
    act(async () => {
      void screen.hook.flushAllAnswers()
      await jest.advanceTimersByTimeAsync(1000)
    })

  it.each([
    ['tapped just before', true],
    ['made offline', false]
  ])('%s: one message, only once Finish is done', async (__, isJustTapped) => {
    if (!isJustTapped) mockPost.mockImplementation(() => Promise.reject(networkError()))
    const screen = await openScreen(extra)
    await screen.tap(1, REFUSED)
    if (!isJustTapped) await advance(4000)
    recordPosts(saveOrRefuse)
    await handIn(screen)
    expect(mockToast.error).not.toHaveBeenCalled()
    await act(async () => screen.hook.showFinishRefusal(false))
    expect(mockToast.error.mock.calls).toEqual([[refusedText]])
    expect(answersOf(screen.shown)).toEqual({})
    await act(async () => screen.hook.showFinishRefusal(false))
    await act(async () => screen.hook.settleQuietRefusal())
    await advance(60_000)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
  })

  it('the screen closes before Finish is done: the message is still shown', async () => {
    const screen = await openScreen(extra)
    await screen.tap(1, REFUSED)
    recordPosts(saveOrRefuse)
    await handIn(screen)
    await screen.leave()
    expect(mockToast.error).not.toHaveBeenCalled()
    await act(async () => screen.hook.showFinishRefusal(false))
    expect(mockToast.error.mock.calls).toEqual([[refusedText]])
  })

  it('tapped just before, and Finish fails: one message after that of Finish, and the answer goes back', async () => {
    const screen = await openScreen(extra)
    await screen.tap(1, REFUSED)
    recordPosts(saveOrRefuse)
    await handIn(screen)
    expect(mockToast.error).not.toHaveBeenCalled()
    await act(async () => screen.hook.settleQuietRefusal())
    expect(mockToast.error.mock.calls).toEqual([[refusedText]])
    expect(answersOf(screen.shown)).toEqual({})
    // The exam goes on: the next refusal is shown at once.
    await screen.tap(2, REFUSED)
    await advance(10_000)
    expect(mockToast.error).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['tapped just before', true],
    ['made offline', false]
  ])('%s, and Finish hangs: shown meanwhile, and not again when it is done', async (__, isJustTapped) => {
    if (!isJustTapped) mockPost.mockImplementation(() => Promise.reject(networkError()))
    const screen = await openScreen(extra)
    await screen.tap(1, REFUSED)
    if (!isJustTapped) await advance(4000)
    recordPosts(saveOrRefuse)
    await handIn(screen)
    await advance(20_000)
    expect(mockToast.error).not.toHaveBeenCalled()
    await advance(20_000)
    expect(mockToast.error.mock.calls).toEqual([[refusedText]])
    expect(answersOf(screen.shown)).toEqual({})
    await act(async () => screen.hook.showFinishRefusal(false))
    expect(mockToast.error).toHaveBeenCalledTimes(1)
  })

  it('made offline, and Finish hangs, then fails: one message, and the reload', async () => {
    mockPost.mockImplementation(() => Promise.reject(networkError()))
    const onAnswersRefused = jest.fn()
    const screen = await openScreen({ ...extra, onAnswersRefused })
    await screen.tap(1, REFUSED)
    await advance(4000)
    recordPosts(saveOrRefuse)
    await handIn(screen)
    await advance(40_000)
    await act(async () => screen.hook.settleQuietRefusal())
    expect(mockToast.error.mock.calls).toEqual([[refusedText]])
    expect(onAnswersRefused).toHaveBeenCalledTimes(1)
  })

  it('refused because the exam is over, with the result shown: no message', async () => {
    const screen = await openScreen(extra)
    await screen.tap(1)
    mockPost.mockImplementation(async () => {
      throw { response: { status: 420, data: { title: 'Exam has finished', status: 420, errorKey: 'ExamHasFinished' } } }
    })
    await handIn(screen)
    await act(async () => screen.hook.showFinishRefusal(true))
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it('everything saved: no message', async () => {
    const screen = await openScreen(extra)
    await screen.tap(1)
    await handIn(screen)
    await act(async () => screen.hook.showFinishRefusal(false))
    expect(saved()).toEqual({ 1: [2] })
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it('a restart meanwhile forgets it', async () => {
    const screen = await openScreen(extra)
    await screen.tap(1, REFUSED)
    recordPosts(saveOrRefuse)
    await handIn(screen)
    await act(async () => screen.hook.handleClearStorage())
    await act(async () => screen.hook.showFinishRefusal(false))
    expect(mockToast.error).not.toHaveBeenCalled()
  })
})

// Not a pop quiz: its Finish waits for the answer, however slow.
describe.each([
  ['a student', {}],
  ['a guest', guest]
])('an answer of %s in an exam', (_, extra) => {
  it.each([
    ['tapped just before', true],
    ['made offline', false]
  ])('%s and refused only after Finish, by a slow server: one message then', async (__, isJustTapped) => {
    if (!isJustTapped) mockPost.mockImplementation(() => Promise.reject(networkError()))
    const screen = await openScreen(extra)
    await screen.tap(1, REFUSED)
    if (!isJustTapped) await advance(4000)
    recordPosts(saveOrRefuse)
    const refuseAtOnce = mockPost.getMockImplementation()!
    mockPost.mockImplementation(async (...args) => {
      await new Promise(r => setTimeout(r, 11_000))
      return refuseAtOnce(...args)
    })
    let isFlushed = false
    await act(async () => {
      void screen.hook.flushAllAnswers().then(() => (isFlushed = true))
      await jest.advanceTimersByTimeAsync(9000)
    })
    expect(isFlushed).toBe(true)
    await act(async () => screen.hook.showFinishRefusal(false))
    expect(mockToast.error).not.toHaveBeenCalled()
    screen.end()
    await advance(60_000)
    expect(mockToast.error.mock.calls).toEqual([['InvalidRequest: QuestionAnswerIsInvalid']])
    expect(answersOf(screen.shown)).toEqual({})
  })

  const examOver = () => {
    throw { response: { status: 420, data: { title: 'Exam has finished', status: 420, errorKey: 'ExamHasFinished' } } }
  }
  /** Handed in while the server takes 11 s for the answer, and left: after Finish (the result opens by itself), or before. */
  const leaveBeforeRefusal = async (isJustTapped: boolean, respond: (body: Body) => Reply, isLeftAfterFinish = true, afterLeave = () => {}) => {
    mockGuestSession = extra.guestSession
    if (!isJustTapped) mockPost.mockImplementation(() => Promise.reject(networkError()))
    const screen = await openScreen(extra)
    await screen.tap(1, REFUSED)
    if (!isJustTapped) await advance(4000)
    recordPosts(respond)
    const respondAtOnce = mockPost.getMockImplementation()!
    mockPost.mockImplementation(async (...args) => {
      await new Promise(r => setTimeout(r, 11_000))
      return respondAtOnce(...args)
    })
    await act(async () => {
      void screen.hook.flushAllAnswers()
      await jest.advanceTimersByTimeAsync(9000)
    })
    if (isLeftAfterFinish) await act(async () => screen.hook.showFinishRefusal(false))
    await screen.leave()
    afterLeave()
    expect(mockToast.error).not.toHaveBeenCalled()
    // Finish can end before or after the refusal.
    if (!isLeftAfterFinish) await advance(60_000)
    if (!isLeftAfterFinish) await act(async () => screen.hook.showFinishRefusal(false))
    await advance(60_000)
  }

  describe.each([
    ['after Finish', true],
    ['before Finish is done', false]
  ])('left %s', (__, isLeftAfterFinish) => {
    const nextPerson = (user: typeof mockAuthState.user, session: object | undefined) => () => {
      mockAuthState.user = user
      mockGuestSession = session
    }

    it.each([
      ['signed out', nextPerson(undefined, undefined)],
      ['another student or guest uses the device', nextPerson({ id: 8, academyDomain: 'acme' }, extra.guestSession && { ...extra.guestSession, token: 'tok-2', backupScope: 'AB12C.zzz' })]
    ])('%s: the refusal that comes then is not shown', async (___, afterLeave) => {
      await leaveBeforeRefusal(true, saveOrRefuse, isLeftAfterFinish, afterLeave)
      expect(mockToast.error).not.toHaveBeenCalled()
    })

    it('the same student, or guest with a new token, sees it', async () => {
      await leaveBeforeRefusal(true, saveOrRefuse, isLeftAfterFinish, nextPerson(mockAuthState.user, extra.guestSession && { ...extra.guestSession, token: 'tok-2' }))
      expect(mockToast.error).toHaveBeenCalledTimes(1)
    })
  })

  it.each([
    ['nobody', false],
    ['another person, with an exam open', true]
  ])('refused before the student left, and Finish is done when %s is signed in: not shown', async (__, isScreenOpen) => {
    const screen = await openScreen(extra)
    mockGuestSession = extra.guestSession
    await screen.tap(1, REFUSED)
    recordPosts(saveOrRefuse)
    await act(async () => {
      void screen.hook.flushAllAnswers()
      await jest.advanceTimersByTimeAsync(1000)
    })
    await screen.leave()
    mockAuthState.user = isScreenOpen ? { id: 8, academyDomain: 'acme' } : undefined
    mockGuestSession = undefined
    if (isScreenOpen) act(() => screen.hook.setScreenLeft(false))
    await act(async () => screen.hook.showFinishRefusal(false))
    await advance(60_000)
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it('a full storage keeps an old sheet, the newer ones are saved: coming back sends nothing and tells nothing', async () => {
    mockPost.mockImplementation(() => Promise.reject(networkError()))
    const screen = await openScreen(extra)
    await screen.tap(1, 2)
    await advance(1000)
    const write = jest.spyOn(AsyncStorage, 'setItem').mockRejectedValue(new Error('full'))
    mockPost.mockImplementation(async body => save(body))
    await screen.tap(1, 3)
    await advance(20_000)
    await screen.tap(2, 1)
    await advance(20_000)
    expect(saved()).toEqual({ 1: [3], 2: [1] })
    await screen.leave()
    write.mockRestore()
    await screen.comeBack(1000)
    await advance(60_000)
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(saved()).toEqual({ 1: [3], 2: [1] })
    expect(answersOf(screen.shown)).toEqual({ 1: [3], 2: [1] })
  })

  it('left after Finish, a refused send of answers the server holds already: no message', async () => {
    const screen = await openScreen(extra)
    mockGuestSession = extra.guestSession
    await screen.tap(1, 2)
    await advance(5000)
    expect(saved()).toEqual({ 1: [2] })
    // Another choice and back: nothing new, but it is sent.
    await screen.tap(1, 3)
    await screen.tap(1, 2)
    mockPost.mockImplementation(async (body: Body) => {
      await new Promise(r => setTimeout(r, 11_000))
      return reply(0, 'InvalidRequest: QuestionAnswerIsInvalid', body.questions.map(q => q.questionId))
    })
    await act(async () => {
      void screen.hook.flushAllAnswers()
      await jest.advanceTimersByTimeAsync(9000)
    })
    expect(mockPost).toHaveBeenCalledTimes(2)
    await act(async () => screen.hook.showFinishRefusal(false))
    await screen.leave()
    await advance(60_000)
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it.each([
    ['tapped just before, refused as a whole or by name, left after Finish', true, saveOrRefuse, true],
    ['made offline, left after Finish', false, saveOrRefuse, true],
    ['refused with HTTP 420, left after Finish', true, () => { throw { response: { status: 420, data: { title: 'InvalidRequest: QuestionAnswerIsInvalid' } } } }, true],
    ['tapped just before, left before Finish is done', true, saveOrRefuse, false]
  ])('%s: the refusal that comes then is told once', async (__, isJustTapped, respond, isLeftAfterFinish) => {
    await leaveBeforeRefusal(isJustTapped, respond as (body: Body) => Reply, isLeftAfterFinish)
    expect(mockToast.error.mock.calls).toEqual([['InvalidRequest: QuestionAnswerIsInvalid']])
  })

  it.each([
    ['the exam is over', examOver],
    ['it is saved', save]
  ])('left after Finish, and %s: no message', async (__, respond) => {
    await leaveBeforeRefusal(true, respond)
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it('left without handing in: no message for a refusal that comes then, as before', async () => {
    const screen = await openScreen(extra)
    await screen.tap(1, REFUSED)
    recordPosts(saveOrRefuse)
    await screen.leave()
    await advance(60_000)
    expect(mockToast.error).not.toHaveBeenCalled()
  })
})
