import { createElement, useState } from 'react'
import { AppState } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, create } from 'react-test-renderer'
import { ExamStatus, QuestionAnswerType } from '@/utils/enums'
import { startOfflineSyncListener, triggerOfflineSync } from '@/services/offlineSync'
import useTextbookSolving from '../useTextbookSolving'

// The real textbook api client, over a server that can leave a request without an answer.
const mockPost = jest.fn()
jest.mock('@/services/api/apiClient', () => ({ api: { post: (...args: unknown[]) => mockPost(...args) } }))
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
jest.mock('@/containers/DoExam/apiClients', () => ({ answerQuestionExam: jest.fn() }))
jest.mock('@/containers/GuestExam/utils/guestSession', () => ({ getGuestSession: () => undefined }))
jest.mock('@/containers/GuestExam/utils/guestBackup', () => ({ deliverGuestBackup: jest.fn() }))
jest.mock('@/containers/GuestExam/utils/guestPendingEnd', () => ({ drainGuestEnds: () => Promise.resolve() }))
const mockAuthState = { user: { id: 7, academyDomain: 'acme' }, selectedAcademy: { id: 1 } }
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: Object.assign((pick: (state: object) => unknown) => pick(mockAuthState), { getState: () => mockAuthState })
}))
const mockAppState = { isAutoNextQuestion: false }
jest.mock('@/store/useAppStore', () => ({ __esModule: true, default: (pick: (state: object) => unknown) => pick(mockAppState) }))
jest.mock('@/hooks/useServerTime', () => ({
  __esModule: true,
  default: () => ({ getServerNow: () => Date.now(), synced: true, syncing: false, syncAttempted: true, resync: jest.fn(), retryNow: jest.fn() })
}))
jest.mock('@/hooks/useActivityTracking', () => ({ useActivityTracking: () => ({ track: jest.fn(), trackError: jest.fn() }) }))
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('@/utils/helpers/crashlyticsLogger', () => ({ logError: jest.fn() }))
jest.mock('@/utils/helpers', () => ({
  answerRefusedMessage: (_t: unknown, message: string) => message,
  diffFromNow: () => 0,
  getErrorMessage: () => 'error',
  toast: { error: jest.fn(), info: jest.fn() },
  toISOString: (time?: string) => (time ? new Date(time).toISOString() : ''),
  hasAnyTextualAnswer: () => false
}))
const { toast: mockToast } = jest.requireMock('@/utils/helpers')

const KEY = 'trc.1.99.5.7'
const question = { id: 1, questionAnswerType: QuestionAnswerType.SingleChoice, selectedAnswers: [], duration: 0 } as any
const online = { isConnected: true, isInternetReachable: true }
const advance = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)))
const report = (...states: object[]) =>
  act(async () => {
    states.forEach(state => mockNetListeners.forEach(listener => listener(state)))
    await jest.advanceTimersByTimeAsync(0)
  })
const sent = () => mockPost.mock.calls.map(([, body]) => body.questions[0].selectedAnswers)
const save = async () => ({ data: { status: 1 } })
/** No answer ever: only the request's own limit ends it. */
const hang = (_url: string, _body: unknown, config?: { timeout?: number }) =>
  new Promise((_, reject) => {
    if (config?.timeout) setTimeout(() => reject({ code: 'ECONNABORTED', message: `timeout of ${config.timeout}ms exceeded` }), config.timeout)
  })

let unmount: (() => void) | undefined
let stopFlusher: () => void
let appListeners: ((state: string) => void)[]
const handleNextQuestion = jest.fn()
const open = async (isMock: boolean) => {
  const textbook = {
    id: 99, studentTextbookId: 5, isMock, status: ExamStatus.InProgress, totalAnswerTime: 0, totalPausedTime: 0,
    startTime: new Date(Date.now() - 60_000).toISOString(), lastAnswerTime: new Date(Date.now() - 30_000).toISOString()
  } as any
  const screen = { shown: [] as any[], hook: undefined as unknown as ReturnType<typeof useTextbookSolving>, timeUp: async () => {} }
  const Host = () => {
    const [questionList, setQuestionList] = useState([question])
    screen.shown = questionList
    const [isMockTimeOut, setIsMockTimeOut] = useState(false)
    screen.timeUp = async () => {
      await act(async () => setIsMockTimeOut(true))
    }
    screen.hook = useTextbookSolving({ isMockTimeOut, textbook, textbookId: 99, updateTextbook: jest.fn(), questionList, updateQuestionList: setQuestionList, handleNextQuestion })
    return null
  }
  act(() => {
    const root = create(createElement(Host))
    unmount = () => root.unmount()
  })
  await report(online)
  return screen
}
const tap = (screen: Awaited<ReturnType<typeof open>>, answer: number) =>
  act(async () => {
    screen.hook.updateQuestionAnswer({ questionId: 1, answer } as any)
    await jest.advanceTimersByTimeAsync(600)
  })

beforeEach(async () => {
  jest.useFakeTimers()
  jest.spyOn(Math, 'random').mockReturnValue(0.5)
  await AsyncStorage.clear()
  mockAppState.isAutoNextQuestion = false
  mockPost.mockReset()
  mockPost.mockImplementation(save)
  mockToast.error.mockClear()
  handleNextQuestion.mockClear()
  appListeners = []
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
    appListeners.push(listener)
    return { remove: () => {} }
  }) as any)
  stopFlusher = startOfflineSyncListener()
})
afterEach(async () => {
  act(() => unmount?.())
  unmount = undefined
  await advance(10_000)
  stopFlusher()
  jest.useRealTimers()
})

describe.each([['a mock', true], ['a normal', false]])('a request without an answer, in %s textbook', (_, isMock) => {
  it('does not hold the later answers back', async () => {
    mockPost.mockImplementationOnce(hang)
    const screen = await open(isMock)
    await tap(screen, 2)
    expect(sent()).toEqual([[2]])
    await report({ isConnected: false, isInternetReachable: false }, online)
    await tap(screen, 3)
    triggerOfflineSync()
    await advance(60_000)
    expect(sent()[sent().length - 1]).toEqual([3])
    expect(await AsyncStorage.getItem(KEY)).toBeNull()
    expect(screen.shown[0].selectedAnswers).toEqual([3])
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it('is like a lost network: the answer stays on the screen, and goes out again', async () => {
    mockPost.mockImplementationOnce(hang)
    const screen = await open(isMock)
    await tap(screen, 2)
    await advance(20_000)
    expect(screen.shown[0].selectedAnswers).toEqual([2])
    expect(mockToast.error).not.toHaveBeenCalled()
    await act(async () => {
      appListeners.forEach(listener => listener('active'))
      await jest.advanceTimersByTimeAsync(1000)
    })
    // The server may have saved the first one: it takes the same sheet again.
    expect(sent()).toEqual([[2], [2]])
    expect(mockPost.mock.calls[1][1].lastAnswerTime).toBe(mockPost.mock.calls[0][1].lastAnswerTime)
    expect(await AsyncStorage.getItem(KEY)).toBeNull()
  })
})

it('the app flusher does not wait for ever either', async () => {
  const at = Date.now() - 1000
  await AsyncStorage.setItem(KEY, JSON.stringify({ lastAnswerTime: at, questions: [{ ...question, selectedAnswers: [2], duration: 1000, answerTime: at }], writtenAt: at }))
  mockPost.mockImplementationOnce(hang)
  triggerOfflineSync()
  await advance(20_000)
  triggerOfflineSync()
  await advance(1000)
  expect(sent()).toEqual([[2], [2]])
  expect(await AsyncStorage.getItem(KEY)).toBeNull()
})

it('a resend leaves the student on the question, with auto next on', async () => {
  mockAppState.isAutoNextQuestion = true
  const at = Date.now() - 1000
  await AsyncStorage.setItem(KEY, JSON.stringify({ lastAnswerTime: at, questions: [{ ...question, selectedAnswers: [2], duration: 1000, answerTime: at }], writtenAt: at }))
  await open(true)
  await advance(1000)
  expect(sent()).toEqual([[2]])
  expect(handleNextQuestion).not.toHaveBeenCalled()
})

describe('an answer not saved, with the network up and nothing else that sends it', () => {
  const httpError = (status: number) => ({ response: { status, data: {} } })

  it.each([['a mock', true], ['a normal', false]])('in %s textbook goes out again by itself after a request that hung', async (_, isMock) => {
    mockPost.mockImplementationOnce(hang)
    const screen = await open(isMock)
    await tap(screen, 2)
    await advance(14_000)
    expect(sent()).toEqual([[2]])
    await advance(4000)
    expect(sent()).toEqual([[2], [2]])
    expect(await AsyncStorage.getItem(KEY)).toBeNull()
    await advance(60_000)
    expect(sent()).toHaveLength(2)
  })

  it('goes out again three times at most; a new tap starts anew', async () => {
    mockPost.mockRejectedValue(httpError(503))
    const screen = await open(true)
    await tap(screen, 2)
    await advance(300_000)
    expect(sent()).toHaveLength(4)
    await tap(screen, 3)
    await advance(300_000)
    expect(sent()).toHaveLength(8)
    expect(sent()[7]).toEqual([3])
  })

  it.each([['a pause', 423], ['an error that waiting does not change', 403]])('not after %s', async (_, status) => {
    mockPost.mockRejectedValue(httpError(status))
    const screen = await open(true)
    await tap(screen, 2)
    await advance(60_000)
    expect(sent()).toHaveLength(1)
  })

  it('a newer tap goes instead', async () => {
    mockPost.mockRejectedValueOnce(httpError(503))
    const screen = await open(true)
    await tap(screen, 2)
    await advance(1000)
    await tap(screen, 3)
    await advance(60_000)
    expect(sent()).toEqual([[2], [3]])
  })

  it('after leaving only the app sends it', async () => {
    mockPost.mockRejectedValueOnce(httpError(503))
    const screen = await open(true)
    await tap(screen, 2)
    act(() => unmount?.())
    unmount = undefined
    await advance(0)
    expect(sent()).toHaveLength(2)
    await advance(60_000)
    expect(sent()).toHaveLength(2)
  })

  it('not while the student finishes, nor after it', async () => {
    mockPost.mockRejectedValue(httpError(503))
    const screen = await open(true)
    await tap(screen, 2)
    await act(async () => void (await screen.hook.recoverAnswers()))
    expect(sent()).toHaveLength(2)
    await advance(60_000)
    expect(sent()).toHaveLength(2)
  })

  it('goes out at once when the time is up, not only after the wait', async () => {
    mockPost.mockRejectedValueOnce(httpError(503))
    const screen = await open(true)
    await tap(screen, 2)
    expect(sent()).toHaveLength(1)
    await screen.timeUp()
    await advance(0)
    expect(sent()).toEqual([[2], [2]])
    await advance(60_000)
    expect(sent()).toHaveLength(2)
  })

  it('a tap just before the end goes out once, as an answer of the student', async () => {
    const screen = await open(true)
    await act(async () => {
      screen.hook.updateQuestionAnswer({ questionId: 1, answer: 2 } as any)
      await jest.advanceTimersByTimeAsync(100)
    })
    await screen.timeUp()
    await advance(500)
    expect(sent()).toEqual([[2]])
    expect(mockPost.mock.calls[0][1].questions[0].isActivelyAnswered).toBe(true)
    await advance(60_000)
    expect(sent()).toHaveLength(1)
  })
})

describe('a reload after an answer that hangs', () => {
  const book = (id: number) =>
    ({
      id, studentTextbookId: id, isMock: true, status: ExamStatus.InProgress, totalAnswerTime: 0, totalPausedTime: 0,
      startTime: new Date(Date.now() - 60_000).toISOString(), lastAnswerTime: new Date(Date.now() - 30_000).toISOString()
    }) as any
  /** The server saved the answer without the choice, or refused it: both reload the sheet. */
  const replies = [
    ['a dropped choice', { status: 1, data: { questions: [{ questionId: 1, selectedAnswers: [] }] } }],
    ['a refusal', { status: 0, message: 'InvalidRequest: QuestionAnswerIsInvalid' }]
  ] as const

  it.each(replies)('(%s) does not stop the answers in the next textbook', async (_, reply) => {
    const screen = { hook: undefined as any, shown: [] as any[], show: (_next?: object) => {} }
    let endReload!: () => void
    const reloadQuestions = jest.fn(() => new Promise<boolean>(resolve => (endReload = () => resolve(false))))
    const Host = () => {
      const [textbook, setTextbook] = useState<any>(book(99))
      const [questionList, setQuestionList] = useState([question])
      screen.show = next => {
        setTextbook(next)
        setQuestionList([question])
      }
      screen.shown = questionList
      screen.hook = useTextbookSolving({ textbook, textbookId: textbook?.id, updateTextbook: jest.fn(), questionList, updateQuestionList: setQuestionList, handleNextQuestion, reloadQuestions })
      return null
    }
    act(() => {
      const root = create(createElement(Host))
      unmount = () => root.unmount()
    })
    await report(online)
    mockPost.mockImplementationOnce(async () => ({ data: reply }))
    await tap(screen as any, 2)
    expect(reloadQuestions).toHaveBeenCalledTimes(1)
    // Left, and the next one opened.
    await act(async () => {
      screen.hook.handleResetTextbookSolving()
      screen.show(undefined)
    })
    await act(async () => screen.show(book(100)))
    await advance(1000)
    mockPost.mockClear()
    await tap(screen as any, 3)
    expect(screen.shown[0].selectedAnswers).toEqual([3])
    expect(await AsyncStorage.getItem('trc.1.100.100.7')).not.toBeNull()
    // The request's own limit ends the reload.
    endReload()
    await advance(1000)
    expect(mockPost.mock.calls.map(([url]) => url)).toEqual([expect.stringContaining('/100/answer')])
    expect(sent()).toEqual([[3]])
  })

  it('refused after the next textbook was opened: the sheet of that one stays', async () => {
    let shown: any[] = []
    let next = () => {}
    let hook: any
    const Host = () => {
      const [textbook, setTextbook] = useState<any>({ ...book(99), isMock: false })
      const [questionList, setQuestionList] = useState([question])
      next = () => {
        setTextbook({ ...book(100), isMock: false })
        setQuestionList([{ ...question, id: 7 }])
      }
      shown = questionList
      hook = useTextbookSolving({ textbook, textbookId: textbook.id, updateTextbook: setTextbook, questionList, updateQuestionList: setQuestionList, handleNextQuestion })
      return null
    }
    act(() => {
      const root = create(createElement(Host))
      unmount = () => root.unmount()
    })
    await report(online)
    mockPost.mockImplementationOnce(async () => {
      await new Promise(resolve => setTimeout(resolve, 5000))
      return { data: { status: 0, message: 'InvalidRequest: QuestionAnswerIsInvalid' } }
    })
    await tap({ hook } as any, 2)
    act(() => next())
    await advance(10_000)
    expect(shown.map(q => q.id)).toEqual([7])
  })
})
