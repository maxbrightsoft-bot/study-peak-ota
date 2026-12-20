// The real exam, guest delivery and guest result hooks together: what a guest sees of an answer made after the end.
import AsyncStorage from '@react-native-async-storage/async-storage'
import { createElement, useState } from 'react'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import useExam from '@/containers/DoExam/hooks/useExam'
import { triggerOfflineSync } from '@/services/offlineSync'
import { ConfidenceLevel, ExamStatus, ExamType, QuestionAnswerType } from '@/utils/enums'
import { forgetSentTimes, sentTimesKey } from '@/utils/helpers/answerSendPolicy'
import { forgetLateAnswers } from '@/utils/helpers/lateAnswers'
import useGuestResult from '../hooks/useGuestResult'
import { clearGuestSession, GuestSession, setGuestSession } from '../utils/guestSession'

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
const mockGet = jest.fn()
const mockFinish = jest.fn()
const mockRetake = jest.fn()
jest.mock('@/containers/DoExam/apiClients', () => ({
  answerQuestionExam: (_code: string, body: unknown) => mockPost(body),
  getQuestionExam: () => mockGet(),
  finishExam: () => mockFinish(),
  apiJoinExam: jest.fn()
}))
const mockResult = jest.fn()
jest.mock('../apiClients', () => ({
  flushGuestAnswersApi: (_session: unknown, body: unknown) => mockPost(body),
  lateGuestAnswersApi: (_target: unknown, body: unknown) => mockPost(body),
  endGuestExamApi: () => Promise.resolve(),
  getGuestResultApi: () => mockResult(),
  retakeGuestExamApi: () => mockRetake()
}))
jest.mock('../utils/guestDevice', () => ({ getGuestDeviceKey: () => Promise.resolve('device'), clearGuestResumePointer: () => Promise.resolve(), saveGuestResumePointer: () => Promise.resolve() }))
jest.mock('../utils/guestPendingEnd', () => ({ drainGuestEnds: () => Promise.resolve(), queueGuestEnd: jest.fn() }))
jest.mock('../utils/guestNavigation', () => ({
  forgetGuestAttempt: () => jest.requireActual('../utils/guestSession').clearGuestSession(),
  dropGuestState: () => Promise.resolve(),
  resetToGuestStart: () => mockShowStart()
}))
let mockShowStart: () => void = () => {}
const mockAuth: Record<string, unknown> = {}
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: Object.assign((pick: (state: object) => unknown) => pick(mockAuth), { getState: () => mockAuth })
}))
jest.mock('@/store/useAppStore', () => ({ __esModule: true, default: (pick: (state: object) => unknown) => pick({ isAutoNextQuestion: false }) }))
jest.mock('@/containers/DoTextbook/apiClients', () => ({ answerQuestionTextbook: jest.fn() }))
jest.mock('@/containers/Home/apiClients', () => ({ getExamInfoApi: () => Promise.resolve({}) }))
jest.mock('@/hooks/useServerTime', () => {
  const getServerNow = () => Date.now()
  const resync = () => Promise.resolve()
  return { __esModule: true, getServerNow, resyncServerTime: resync, default: () => ({ getServerNow, synced: true, syncing: false, syncAttempted: true, resync, retryNow: resync }) }
})
jest.mock('@/hooks/useActivityTracking', () => {
  const tracking = { track: jest.fn(), trackError: jest.fn() }
  return { useActivityTracking: () => tracking }
})
jest.mock('@/hooks/useScreenReader', () => ({ useScreenReader: () => false }))
jest.mock('@/hooks/useCountDownTimer', () => ({ __esModule: true, default: () => 60 }))
// Like the app: stopping the alarm hides whatever toast is showing, also with no alarm set.
jest.mock('@/layouts/hooks/useAlarm', () => ({ __esModule: true, default: () => ({ handleStopAlarm: () => jest.requireMock('@/utils/helpers').toast.dismiss() }) }))
jest.mock('@/navigators/NavigationHelpers', () => ({ navigate: jest.fn(), currentScreen: jest.fn() }))
const mockNavigation = { addListener: () => () => {}, dispatch: jest.fn(), replace: jest.fn() }
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useFocusEffect: (effect: () => void) => jest.requireActual('react').useEffect(effect, [effect])
}))
jest.mock('react-i18next', () => {
  const t = (key: string) => key
  return { useTranslation: () => ({ t }) }
})
jest.mock('@/utils/helpers/crashlyticsLogger', () => ({ logError: jest.fn() }))
jest.mock('@react-native-firebase/crashlytics', () => ({ __esModule: true, default: () => ({ setAttributes: jest.fn() }) }))
jest.mock('expo-keep-awake', () => ({ useKeepAwake: jest.fn() }))
/** The app's toast: one at a time, for 4 s. */
let mockToastNow: { text: string; until: number } | undefined
jest.mock('@/utils/helpers', () => {
  const show = (text: string) => { mockToastNow = { text, until: Date.now() + 4000 } }
  return {
    answerRefusedMessage: (_t: unknown, message: string) => message,
    isInvalidAnswerRequest: (message?: unknown) => typeof message === 'string' && message.startsWith('InvalidRequest'),
    isAnswerChangedElsewhere: () => false,
    diffFromNow: () => 0,
    formatMinutesToTime: () => '',
    getErrorMessage: () => 'error',
    toISOString: (time?: string) => (time ? new Date(time).toISOString() : ''),
    hasAnyTextualAnswer: () => false,
    toast: { error: jest.fn(show), info: jest.fn(show), success: jest.fn(show), dismiss: jest.fn(() => { mockToastNow = undefined }) }
  }
})
const { toast } = jest.requireMock('@/utils/helpers') as { toast: Record<string, jest.Mock> }
const visible = () => (mockToastNow && mockToastNow.until > Date.now() ? mockToastNow.text : undefined)

const MESSAGE = 'answer_after_exam_end'
/** The title of the backend's 420 ExamHasFinished. */
const OVER = 'Exam has finished'
const KEY = 'grc.AB12C.k3x'
const session: GuestSession = { token: 'tok-1', code: 'AB12C', domain: 'acme', isLearningSpace: false, backupScope: 'AB12C.k3x' }
type Body = { lastAnswerTime: number; questions: { questionId: number; selectedAnswers?: number[]; answerTime: number; duration: number }[] }

let server: { startTime: number; endedAt?: number; rows: Record<number, number[]>; isClosed: boolean }
/**
 * As the backend does. Guest: the first sheet after the end is saved without the late answers; then the attempt is closed.
 * Student: a sheet with a late answer is refused as a whole, with the end time.
 */
const answer = (body: Body): { data: object } => {
  if (mockAuth.user && server.endedAt && body.lastAnswerTime > server.endedAt)
    throw { response: { status: 420, data: { status: 420, title: OVER, errorKey: 'ExamHasFinished', examEndTime: server.endedAt } } }
  if (server.isClosed) throw { response: { status: 420, data: { status: 420, title: OVER, errorKey: 'ExamHasFinished' } } }
  const given = body.questions.filter(q => q.answerTime && q.duration)
  const late = given.filter(q => server.endedAt && q.answerTime > server.endedAt)
  given.filter(q => !late.includes(q)).forEach(q => { server.rows[q.questionId] = q.selectedAnswers ?? [] })
  if (server.endedAt && !mockAuth.user) server.isClosed = true
  return { data: { status: 1, data: { refusedQuestionIds: late.map(q => q.questionId) } } }
}
const exam = () => ({
  id: 5,
  code: 'AB12C',
  examType: ExamType.Normal,
  status: server.endedAt ? ExamStatus.Completed : ExamStatus.InProgress,
  startTime: new Date(server.startTime).toISOString(),
  totalPausedTime: 0,
  duration: '00:30:00',
  studentExamSessionId: 3616,
  questionGroups: [{ questions: [1, 2, 3].map(id => ({ id, questionAnswerType: QuestionAnswerType.SingleChoice, confidence: ConfidenceLevel.Sure, selectedAnswers: server.rows[id] ?? [], duration: server.rows[id] ? 1000 : 0, answerTime: 0 })) }]
})

let isOnline: boolean
const delays = { post: 0, get: 0 }
const overNetwork = async <T>(ms: number, run: () => T): Promise<T> => {
  if (!isOnline) throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })
  if (ms) await new Promise(resolve => setTimeout(resolve, ms))
  return run()
}
const advance = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)))
const setOnline = (online: boolean) =>
  act(async () => {
    isOnline = online
    mockNetListeners.forEach(listener => listener({ isConnected: online, isInternetReachable: online }))
    await jest.advanceTimersByTimeAsync(0)
  })

const app = {
  page: '' as 'exam' | 'result' | 'start',
  exam: undefined as unknown as ReturnType<typeof useExam>,
  result: undefined as unknown as ReturnType<typeof useGuestResult>,
  go: (_page: 'exam' | 'result' | 'start') => {}
}
let root: ReactTestRenderer | undefined
const Exam = ({ guest }: { guest?: GuestSession }) => {
  app.exam = useExam({ examCode: 'AB12C', guest, onGuestExamEnded: () => app.go('result') })
  return null
}
const Result = () => {
  app.result = useGuestResult()
  return null
}
const App = ({ guest }: { guest?: GuestSession }) => {
  const [page, setPage] = useState<'exam' | 'result' | 'start'>('exam')
  app.page = page
  app.go = setPage
  mockShowStart = () => setPage('start')
  return page === 'exam' ? createElement(Exam, { guest }) : page === 'result' ? createElement(Result) : null
}
const openExam = async (guest?: GuestSession) => {
  if (guest) setGuestSession(guest)
  act(() => {
    root = create(createElement(App, { guest }))
  })
  await setOnline(true)
  await advance(100)
  expect(app.exam.questionList).toHaveLength(3)
}
const tap = (questionId: number) =>
  act(async () => {
    void app.exam.updateQuestionAnswer({ questionId, answer: 2 })
    await jest.advanceTimersByTimeAsync(0)
  })
/** Offline: Q1, the teacher ends the exam, Q2. */
const answerAroundTheEnd = async () => {
  await setOnline(false)
  await tap(1)
  await advance(5000)
  server.endedAt = Date.now()
  await advance(5000)
  await tap(2)
  await advance(5000)
}
/** Every question is answered, as the Finish button needs: Q3 is the first one, in time. */
const answerAllAroundTheEnd = async () => {
  await setOnline(false)
  await tap(3)
  await answerAroundTheEnd()
}
/** Presses Finish on the network, without a reconnect event. */
const pressFinish = async (online = true) => {
  isOnline = online
  mockFinish.mockClear()
  await act(async () => void app.exam.handleFinishExam())
}
const untilPage = async (page: string, maxMs = 40_000) => {
  for (let ms = 0; app.page !== page && ms < maxMs; ms += 100) await advance(100)
  expect(app.page).toBe(page)
}
const timesTold = (message = MESSAGE) => toast.error.mock.calls.filter(([text]) => text === message).length
const sync = () =>
  act(async () => {
    triggerOfflineSync()
    await jest.advanceTimersByTimeAsync(2000)
  })

beforeEach(async () => {
  jest.useFakeTimers()
  jest.spyOn(Math, 'random').mockReturnValue(0.5)
  await AsyncStorage.clear()
  ;[KEY, 'rc.1.AB12C.7'].forEach(key => {
    forgetSentTimes(sentTimesKey(key, 3616))
    forgetLateAnswers(key)
  })
  Object.keys(mockAuth).forEach(key => delete mockAuth[key])
  Object.assign(mockAuth, { setLoading: jest.fn(), setLoadingWithoutOverlay: jest.fn() })
  mockToastNow = undefined
  Object.values(toast).forEach(mock => mock.mockClear())
  server = { startTime: Date.now() - 60_000, rows: {}, isClosed: false }
  Object.assign(delays, { post: 0, get: 0 })
  mockPost.mockReset().mockImplementation((body: Body): Promise<unknown> => overNetwork(delays.post, () => answer(body)))
  mockFinish.mockReset().mockResolvedValue({ data: { status: 1 } })
  mockRetake.mockReset().mockRejectedValue({ response: { status: 503 } })
  mockGet.mockReset().mockImplementation(() => overNetwork(delays.get, () => ({ data: { data: exam() } })))
  mockResult.mockReset().mockImplementation(() => overNetwork(100, () => ({ data: { attemptNumber: 1, attempts: [] } })))
})
afterEach(async () => {
  act(() => root?.unmount())
  root = undefined
  await advance(40_000)
  await clearGuestSession()
  jest.restoreAllMocks()
  jest.useRealTimers()
})

describe('a guest answers offline after the teacher ended the exam', () => {
  it.each([
    ['at once', 0, 0],
    ['slowly', 500, 100],
    ['after the result opened', 4000, 0],
    ['shortly before the app knows of the end', 0, 3000, 2],
    ['long before the app knows of the end', 0, 6000]
  ])('the server answers the send %s: told once, and gone at the next start', async (_, post, get, times = 1) => {
    await openExam(session)
    await answerAroundTheEnd()
    Object.assign(delays, { post, get })
    await setOnline(true)
    // The longest time (ms) it was visible: a message the end of the exam hid too soon shows again.
    let seen = 0
    let longest = 0
    for (let ms = 0; ms < 12_000; ms += 100) {
      await advance(100)
      seen = visible() === MESSAGE ? seen + 100 : 0
      longest = Math.max(longest, seen)
    }
    expect(server.rows).toEqual({ 1: [2] })
    expect(longest).toBeGreaterThan(2000)
    await untilPage('start')
    expect(visible()).toBeUndefined()
    await advance(30_000)
    expect(timesTold()).toBe(times)
  })

  it('the send of the exam screen is kept back: the result screen sends it and tells', async () => {
    await openExam(session)
    await answerAroundTheEnd()
    const stored = (await AsyncStorage.getItem(KEY))!
    act(() => app.go('result'))
    await advance(100)
    expect(await AsyncStorage.getItem(KEY)).toBe(stored)
    await setOnline(true)
    act(() => app.result.handleRetry())
    await advance(1000)
    expect(app.result.result).toBeDefined()
    expect(visible()).toBe(MESSAGE)
    expect(timesTold()).toBe(1)
  })

  it('the app sends it while the result is open (late-answers)', async () => {
    await openExam(session)
    await answerAroundTheEnd()
    mockPost.mockImplementation(() => Promise.reject({ response: { status: 503 } }))
    await setOnline(true)
    await untilPage('result')
    await advance(1000)
    expect(timesTold()).toBe(0)
    mockPost.mockImplementation((body: Body) => overNetwork(0, () => answer(body)))
    await act(async () => {
      triggerOfflineSync()
      await jest.advanceTimersByTimeAsync(2000)
    })
    expect(server.rows).toEqual({ 1: [2] })
    expect(visible()).toBe(MESSAGE)
    expect(timesTold()).toBe(1)
  })

  it('told on the exam screen, and seen there: the result does not repeat it', async () => {
    await openExam(session)
    await answerAroundTheEnd()
    // The read that tells the app of the end fails for a while.
    mockGet.mockImplementation(() => Promise.reject({ response: { status: 503 } }))
    await setOnline(true)
    await advance(10_000)
    expect(app.page).toBe('exam')
    expect(timesTold()).toBe(1)
    mockGet.mockImplementation(() => overNetwork(0, () => ({ data: { data: exam() } })))
    await setOnline(false)
    await setOnline(true)
    await untilPage('result')
    await untilPage('start')
    expect(timesTold()).toBe(1)
  })

  it.each([['with a live channel', { on: () => {} }], ['without one', undefined]])('the guest presses Finish %s: told once', async (_, pusher) => {
    Object.assign(mockAuth, { pusher, subscribeChannel: () => Promise.resolve({}), unsubscribeChannelSafe: () => {} })
    await openExam(session)
    await answerAllAroundTheEnd()
    mockGet.mockImplementation(() => Promise.reject({ response: { status: 503 } }))
    let wasVisible = false
    await pressFinish()
    for (let ms = 0; ms < 9000; ms += 100) {
      await advance(100)
      wasVisible ||= visible() === MESSAGE
    }
    expect(mockFinish).toHaveBeenCalledTimes(1)
    expect(server.rows).toEqual({ 1: [2], 3: [2] })
    expect(wasVisible).toBe(true)
    expect(timesTold()).toBe(1)
  })

  it('a whole sheet refused because the exam is over: no message', async () => {
    await openExam(session)
    await answerAroundTheEnd()
    server.isClosed = true
    await setOnline(true)
    await untilPage('result')
    await advance(5000)
    expect(timesTold()).toBe(0)
  })

  it.each([
    ['another guest is on the result', (): void => setGuestSession({ ...session, token: 'tok-2', backupScope: 'AB12C.zzz' }), 'result' as const],
    ['a student signs in', (): void => void Object.assign(mockAuth, { user: { id: 8, academyDomain: 'acme' } }), 'start' as const]
  ])('sent after the guest left, when %s: nobody is told', async (_, nextPerson, page) => {
    await openExam(session)
    await answerAroundTheEnd()
    mockPost.mockImplementation(() => Promise.reject({ response: { status: 503 } }))
    await setOnline(true)
    await untilPage('result')
    await untilPage('start')
    nextPerson()
    act(() => app.go(page))
    mockPost.mockImplementation((body: Body) => overNetwork(0, () => answer(body)))
    await act(async () => {
      triggerOfflineSync()
      await jest.advanceTimersByTimeAsync(5000)
    })
    expect(server.rows).toEqual({ 1: [2] })
    expect(timesTold()).toBe(0)
  })

  it('Take again sends it, and fails: told on the result that stays', async () => {
    await openExam(session)
    await answerAroundTheEnd()
    mockPost.mockImplementation(() => Promise.reject({ response: { status: 503 } }))
    await setOnline(true)
    await untilPage('result')
    await advance(1000)
    act(() => app.result.openRetakeConfirm())
    mockPost.mockImplementation((body: Body) => overNetwork(0, () => answer(body)))
    await act(async () => {
      void app.result.confirmRetake()
      await jest.advanceTimersByTimeAsync(3000)
    })
    expect(server.rows).toEqual({ 1: [2] })
    expect(app.result.retakeError).toBeDefined()
    expect(visible()).toBe(MESSAGE)
    expect(timesTold()).toBe(1)
  })

  it('Finish shows the refusal of another answer: the result still tells the late one', async () => {
    Object.assign(mockAuth, { pusher: { on: () => {} }, subscribeChannel: () => Promise.resolve({}), unsubscribeChannelSafe: () => {} })
    await openExam(session)
    await setOnline(false)
    await tap(1)
    await tap(3)
    await advance(5000)
    server.endedAt = Date.now()
    await advance(5000)
    await tap(2)
    await advance(5000)
    mockPost.mockImplementation((body: Body) =>
      overNetwork(0, () => (body.questions.some(q => q.questionId === 3 && q.selectedAnswers?.length) ? { data: { status: 0, message: 'Other refusal', data: { refusedQuestionIds: [3] } } } : answer(body)))
    )
    mockGet.mockImplementation(() => Promise.reject({ response: { status: 503 } }))
    await pressFinish()
    await advance(9000)
    expect(mockFinish).toHaveBeenCalledTimes(1)
    expect(server.rows).toEqual({ 1: [2] })
    expect(timesTold('Other refusal')).toBe(1)
    expect(timesTold()).toBe(0)
    act(() => app.go('result'))
    await advance(1000)
    expect(visible()).toBe(MESSAGE)
    expect(timesTold()).toBe(1)
  })

  it('leaves the result at once: the message does not stay for the next guest', async () => {
    await openExam(session)
    await answerAroundTheEnd()
    await setOnline(true)
    await untilPage('result')
    await advance(1000)
    await act(async () => {
      void app.result.handleLeave()
      await jest.advanceTimersByTimeAsync(200)
    })
    expect(app.page).toBe('start')
    expect(visible()).toBeUndefined()
  })
})

describe('a signed-in student answers offline after the teacher ended the exam', () => {
  const signIn = (id = 7) => Object.assign(mockAuth, { user: { id, academyDomain: 'acme' }, selectedAcademy: { id: 1 } })
  /** The time (ms) the message was visible on the ended exam. */
  const watchEnded = async (ms: number) => {
    let seen = 0
    for (; ms > 0; ms -= 100) {
      await advance(100)
      if (app.exam.isEnding && visible() === MESSAGE) seen += 100
    }
    return seen
  }

  it.each([
    ['at once', 0, 0],
    ['slowly', 500, 100],
    ['after the app knows of the end', 4000, 0],
    ['before the app knows of the end', 0, 3000, 2],
    ['long before the app knows of the end', 0, 6000]
  ])('the server refuses the send %s: told that the answer was not saved', async (_, post, get, times = 1) => {
    signIn()
    await openExam()
    await answerAroundTheEnd()
    Object.assign(delays, { post, get })
    await setOnline(true)
    let seen = 0
    let longest = 0
    for (let ms = 0; ms < 30_000; ms += 100) {
      await advance(100)
      seen = visible() === MESSAGE ? seen + 100 : 0
      longest = Math.max(longest, seen)
    }
    expect(app.exam.isEnding).toBe(true)
    expect(server.rows).toEqual({ 1: [2] })
    expect(timesTold(OVER)).toBe(0)
    expect(longest).toBeGreaterThan(2000)
    expect(timesTold()).toBe(times)
  })

  it('told on the exam screen, and seen there: not repeated', async () => {
    signIn()
    await openExam()
    await answerAroundTheEnd()
    mockGet.mockImplementation(() => Promise.reject({ response: { status: 503 } }))
    await setOnline(true)
    await advance(10_000)
    expect(timesTold()).toBe(1)
    mockGet.mockImplementation(() => overNetwork(0, () => ({ data: { data: exam() } })))
    await setOnline(false)
    await setOnline(true)
    expect(await watchEnded(20_000)).toBe(0)
    expect(app.exam.isEnding).toBe(true)
    expect(timesTold()).toBe(1)
    expect(timesTold(OVER)).toBe(0)
    expect(server.rows).toEqual({ 1: [2] })
  })

  it.each([
    ['saved', () => mockFinish.mockResolvedValue({ data: { status: 1 } })],
    ['refused: the exam is over', () => mockFinish.mockRejectedValue({ response: { status: 420, data: { status: 420, title: OVER, errorKey: 'ExamHasFinished' } } })]
  ])('presses Finish, which is %s: told once', async (_, setFinish) => {
    signIn()
    await openExam()
    await answerAllAroundTheEnd()
    setFinish()
    await pressFinish()
    await advance(8000)
    expect(mockFinish).toHaveBeenCalledTimes(1)
    expect(server.rows).toEqual({ 1: [2], 3: [2] })
    await setOnline(false)
    await setOnline(true)
    await advance(20_000)
    expect(app.exam.isEnding).toBe(true)
    expect(timesTold()).toBe(1)
    expect(timesTold(OVER)).toBe(0)
  })

  it('the exam ends while Finish still sends: told once', async () => {
    signIn()
    await openExam()
    await answerAllAroundTheEnd()
    mockFinish.mockImplementation(() => overNetwork(3000, () => { throw { response: { status: 420, data: { status: 420, title: OVER, errorKey: 'ExamHasFinished' } } } }))
    delays.post = 4000
    await pressFinish()
    await setOnline(true)
    const seen = await watchEnded(30_000)
    expect(mockFinish).toHaveBeenCalledTimes(1)
    expect(app.exam.isEnding).toBe(true)
    expect(server.rows).toEqual({ 1: [2], 3: [2] })
    expect(seen).toBeGreaterThan(2000)
    expect(timesTold()).toBe(1)
    expect(timesTold(OVER)).toBe(0)
  })

  const leaveAndSync = async () => {
    signIn()
    await openExam()
    await answerAroundTheEnd()
    act(() => app.go('start'))
    isOnline = true
    await sync()
    await advance(10_000)
    expect(server.rows).toEqual({ 1: [2] })
    expect(timesTold()).toBe(0)
  }

  it('left the exam, and the app sent the answers: told once when the exam is opened again', async () => {
    await leaveAndSync()
    act(() => app.go('exam'))
    expect(await watchEnded(10_000)).toBeGreaterThan(2000)
    act(() => app.go('start'))
    await advance(5000)
    act(() => app.go('exam'))
    await advance(10_000)
    expect(timesTold()).toBe(1)
  })

  it('another student opens the same exam on this device: not told', async () => {
    await leaveAndSync()
    signIn(8)
    act(() => app.go('exam'))
    await advance(10_000)
    expect(app.exam.isEnding).toBe(true)
    expect(timesTold()).toBe(0)
  })

  it('no answer was made before the end: the one message of the refusal says it too', async () => {
    signIn()
    await openExam()
    await setOnline(false)
    server.endedAt = Date.now()
    await advance(5000)
    await tap(2)
    await advance(5000)
    Object.assign(delays, { post: 500, get: 100 })
    await setOnline(true)
    await advance(20_000)
    expect(app.exam.isEnding).toBe(true)
    expect(server.rows).toEqual({})
    expect(toast.error.mock.calls).toEqual([[MESSAGE]])
  })
})
