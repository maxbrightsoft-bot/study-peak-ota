import { createElement, useState } from 'react'
import { AppState } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import moment from 'moment'
import { act, create } from 'react-test-renderer'
import { ExamStatus, QuestionAnswerType } from '@/utils/enums'
import { withBackupKeyLock } from '@/utils/helpers/answerBackup'
import { startOfflineSyncListener, triggerOfflineSync } from '@/services/offlineSync'
import useTextbookSolving from '../useTextbookSolving'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
const mockNetListeners: ((state: { isConnected: boolean; isInternetReachable: boolean }) => void)[] = []
jest.mock('@react-native-community/netinfo', () => ({
  addEventListener: jest.fn((listener: any) => {
    mockNetListeners.push(listener)
    return jest.fn()
  })
}))
// The wait after a reconnect without its spread.
jest.mock('@/utils/helpers/answerSendPolicy', () => ({
  ...jest.requireActual('@/utils/helpers/answerSendPolicy'),
  reconnectDelay: () => 0
}))
jest.mock('../../apiClients', () => ({ answerQuestionTextbook: jest.fn() }))
jest.mock('@/containers/DoExam/apiClients', () => ({ answerQuestionExam: jest.fn() }))
jest.mock('@/containers/GuestExam/utils/guestSession', () => ({ getGuestSession: () => undefined }))
jest.mock('@/containers/GuestExam/utils/guestBackup', () => ({ deliverGuestBackup: jest.fn() }))
jest.mock('@/containers/GuestExam/utils/guestPendingEnd', () => ({ drainGuestEnds: jest.fn(() => Promise.resolve()) }))
const { answerQuestionTextbook: mockAnswer } = jest.requireMock('../../apiClients')
const mockAuthState = { user: { id: 7, academyDomain: 'acme' }, selectedAcademy: { id: 1 } }
jest.mock('@/store/useAuthStore', () => {
  const useAuthStore: any = (selector: (s: typeof mockAuthState) => unknown) => selector(mockAuthState)
  useAuthStore.getState = () => mockAuthState
  return { __esModule: true, default: useAuthStore }
})
const mockAppState = { isAutoNextQuestion: false }
jest.mock('@/store/useAppStore', () => ({
  __esModule: true,
  default: (selector: (s: typeof mockAppState) => unknown) => selector(mockAppState)
}))
let mockNow = Date.now()
let mockSynced = true
let mockSyncAttempted = false
const mockResync = jest.fn(() => Promise.resolve())
const mockRetryNow = jest.fn(() => Promise.resolve())
jest.mock('@/hooks/useServerTime', () => ({
  __esModule: true,
  default: () => ({
    getServerNow: () => mockNow,
    synced: mockSynced,
    syncing: false,
    syncAttempted: mockSyncAttempted,
    resync: mockResync,
    retryNow: mockRetryNow
  })
}))
jest.mock('@/hooks/useActivityTracking', () => ({ useActivityTracking: () => ({ track: jest.fn(), trackError: jest.fn() }) }))
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('@/utils/helpers/crashlyticsLogger', () => ({ logError: jest.fn() }))
jest.mock('@/utils/helpers', () => ({
  answerRefusedMessage: (_t: unknown, message: string) => message,
  diffFromNow: jest.fn(() => 0),
  getErrorMessage: () => 'error',
  toast: { error: jest.fn(), info: jest.fn() },
  toISOString: (time?: string) => (time ? new Date(time).toISOString() : ''),
  hasAnyTextualAnswer: () => false
}))

const KEY = 'trc.1.99.5.7'
const NOW = Date.now()

type Props = Parameters<typeof useTextbookSolving>[0]
type Hook = ReturnType<typeof useTextbookSolving>

const question = { id: 1, questionAnswerType: QuestionAnswerType.SingleChoice, selectedAnswers: [], duration: 0 } as any
const textbook = {
  id: 99,
  studentTextbookId: 5,
  isMock: true,
  status: ExamStatus.InProgress,
  startTime: new Date(NOW - 60_000).toISOString(),
  lastAnswerTime: new Date(NOW - 30_000).toISOString(),
  totalAnswerTime: 0,
  totalPausedTime: 0
} as any

const flush = async (ms = 0) => {
  for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, ms))
}
const mounted: ReturnType<typeof create>[] = []

const render = (props: Partial<Props> = {}) => {
  const ref: { current?: Hook; update: (next: Partial<Props>) => void } = {
    update: () => {}
  }
  let current: Props = {
    textbook,
    textbookId: 99,
    updateTextbook: jest.fn(),
    questionList: [question],
    updateQuestionList: jest.fn(),
    handleNextQuestion: jest.fn(),
    ...props
  }
  const Host = ({ p }: { p: Props }) => {
    ref.current = useTextbookSolving(p)
    return null
  }
  let root!: ReturnType<typeof create>
  act(() => {
    root = create(createElement(Host, { p: current }))
    mounted.push(root)
  })
  ref.update = next => {
    current = { ...current, ...next }
    act(() => root.update(createElement(Host, { p: current })))
  }
  return Object.assign(ref, { props: () => current })
}

const stored = async () => JSON.parse((await AsyncStorage.getItem(KEY)) || 'null')
const reconnect = async () => {
  await act(async () => {
    mockNetListeners.forEach(listener => listener({ isConnected: false, isInternetReachable: false }))
    mockNetListeners.forEach(listener => listener({ isConnected: true, isInternetReachable: true }))
    await flush(5)
  })
}
const tap = async (hook: { current?: Hook }, answer: number, at: number) => {
  mockNow = at
  await act(async () => {
    hook.current!.updateQuestionAnswer({ questionId: 1, answer } as any)
    await flush()
  })
}
const sentTimes = () => mockAnswer.mock.calls.map(([, body]: any) => body.lastAnswerTime)
const sentAnswers = () => mockAnswer.mock.calls.map(([, body]: any) => body.questions[0].selectedAnswers)

afterEach(async () => {
  act(() => mounted.splice(0).forEach(root => root.unmount()))
  await new Promise(r => setTimeout(r, 700))
  await flush()
})
beforeEach(async () => {
  jest.clearAllMocks()
  mockSynced = true
  mockSyncAttempted = false
  jest.requireMock('@/utils/helpers').diffFromNow.mockImplementation(() => 0)
  mockNetListeners.length = 0
  mockAuthState.selectedAcademy = { id: 1 }
  await AsyncStorage.clear()
})

const finished = (examEndTime: number) => ({ response: { status: 420, data: { errorKey: 'ExamHasFinished', examEndTime } } })
const paused = { response: { status: 423, data: { errorKey: 'ExamHasPaused' } } }
const offline = new Error('Network Error')

describe('a mock textbook with the screen open', () => {
  it('sends the in-time sheet when a late tap is refused on reconnect', async () => {
    mockAnswer.mockRejectedValue(offline)
    const hook = render()
    await tap(hook, 2, NOW - 2000)
    await act(async () => void (await new Promise(r => setTimeout(r, 650))))
    await tap(hook, 3, NOW - 1000)
    await act(async () => void (await new Promise(r => setTimeout(r, 650))))
    expect((await stored()).lastAnswerTime).toBe(NOW - 1000)
    mockAnswer.mockReset()
    mockAnswer.mockRejectedValueOnce(finished(NOW - 1500)).mockResolvedValue({ data: { status: 1 } })

    await reconnect()
    await flush(5)

    expect(sentTimes()).toEqual([NOW - 1000, NOW - 2000])
    expect(sentAnswers()[1]).toEqual([2])
    expect(await AsyncStorage.getItem(KEY)).toBeNull()
  })

  it('writes its backup after a run that holds the key', async () => {
    mockAnswer.mockRejectedValue(offline)
    const hook = render()
    let release: () => void = () => {}
    const holding = withBackupKeyLock(KEY, () => new Promise<void>(resolve => { release = resolve }))
    await tap(hook, 2, NOW - 1000)
    expect(await AsyncStorage.getItem(KEY)).toBeNull()
    release()
    await holding
    await flush()
    expect((await stored()).lastAnswerTime).toBe(NOW - 1000)
  })

  it('keeps the backup when the reconnect send is refused as paused, and a later run sends it', async () => {
    const backup = { lastAnswerTime: NOW - 1000, questions: [{ ...question, selectedAnswers: [2], duration: 1000, answerTime: NOW - 1000 }] }
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockRejectedValue(paused)
    render()
    await reconnect()
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(await stored()).toEqual(backup)
    // Resumed: the next trigger sends it.
    mockAnswer.mockReset()
    mockAnswer.mockResolvedValue({ data: { status: 1 } })
    await reconnect()
    expect(sentTimes()).toEqual([NOW - 1000])
    expect(await AsyncStorage.getItem(KEY)).toBeNull()
  })

  it('keeps the backup when the reconnect send fails on a server error', async () => {
    const backup = { lastAnswerTime: NOW - 1000, questions: [{ ...question, selectedAnswers: [2], duration: 1000, answerTime: NOW - 1000 }] }
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockRejectedValue({ response: { status: 500 } })
    render()
    await reconnect()
    expect(await stored()).toEqual(backup)
  })

  it('keeps a newer tap and its history when an older send succeeds', async () => {
    let resolveA!: (value: unknown) => void
    mockAnswer.mockImplementationOnce(() => new Promise(r => (resolveA = r)))
    const hook = render()
    await tap(hook, 2, NOW - 2000)
    await act(async () => void (await new Promise(r => setTimeout(r, 650))))
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    await tap(hook, 3, NOW - 1000)
    await act(async () => {
      resolveA({ data: { status: 1, data: { questions: [], lastAnswerTime: '', totalPausedTime: 0 } } })
      await flush()
    })
    const backup = await stored()
    expect(backup.lastAnswerTime).toBe(NOW - 1000)
    expect(backup.earlier).toHaveLength(1)
  })

  it('does not roll the sheet back on a pause, and sends the backup when the textbook is resumed', async () => {
    mockAnswer.mockRejectedValueOnce(paused)
    const hook = render()
    await tap(hook, 2, NOW - 1000)
    await act(async () => void (await new Promise(r => setTimeout(r, 650))))
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    // Only the tap's own sheet reached the screen: no rollback to the sheet before it.
    expect(hook.props().updateQuestionList).toHaveBeenCalledTimes(1)
    expect((await stored()).lastAnswerTime).toBe(NOW - 1000)

    mockAnswer.mockResolvedValue({ data: { status: 1 } })
    hook.update({ textbook: { ...textbook, status: ExamStatus.Paused } })
    hook.update({ textbook: { ...textbook, status: ExamStatus.InProgress } })
    await flush(5)
    expect(mockAnswer).toHaveBeenCalledTimes(2)
    expect(await AsyncStorage.getItem(KEY)).toBeNull()
  })
})

it('a restart waits for a run that holds the backup key', async () => {
  const hook = render()
  await AsyncStorage.setItem(KEY, JSON.stringify({ lastAnswerTime: 1, questions: [question] }))
  let release: () => void = () => {}
  void withBackupKeyLock(KEY, () => new Promise<void>(resolve => { release = resolve }))
  const cleared = hook.current!.handleClearStorage()
  await flush()
  expect(await stored()).not.toBeNull()
  release()
  await cleared
  expect(await stored()).toBeNull()
})

describe('a tap whose save failed', () => {
  const two = [question, { ...question, id: 2 }]
  const renderScreen = (isMock: boolean) => {
    const hook: { current?: Hook } = {}
    const Host = () => {
      const [questionList, setQuestionList] = useState<any[]>(two)
      hook.current = useTextbookSolving({
        textbook: { ...textbook, isMock }, textbookId: 99, updateTextbook: jest.fn(), questionList, updateQuestionList: setQuestionList, handleNextQuestion: jest.fn()
      })
      return null
    }
    act(() => {
      mounted.push(create(createElement(Host)))
    })
    return hook
  }
  const tapQuestion = async (hook: { current?: Hook }, questionId: number, at: number) => {
    mockNow = at
    await act(async () => {
      hook.current!.updateQuestionAnswer({ questionId, answer: 2 } as any)
      await flush(70)
    })
  }
  const secondSheet = () => mockAnswer.mock.calls[1][1].questions.map((q: any) => q.selectedAnswers)
  const { toast: mockToast } = jest.requireMock('@/utils/helpers')

  it.each([502, 409, 429, 423])('stays on a mock textbook sheet after a temporary %i, so the next tap sends it too', async status => {
    mockAnswer.mockRejectedValueOnce({ response: { status, data: {} } }).mockResolvedValue({ data: { status: 1 } })
    const hook = renderScreen(true)
    await tapQuestion(hook, 1, NOW - 2000)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    await tapQuestion(hook, 2, NOW - 1000)
    expect(secondSheet()).toEqual([[2], [2]])
  })

  it('leaves a mock textbook sheet when the server refused it', async () => {
    mockAnswer.mockResolvedValueOnce({ data: { status: 0, message: 'no' } }).mockResolvedValue({ data: { status: 1 } })
    const hook = renderScreen(true)
    await tapQuestion(hook, 1, NOW - 2000)
    await tapQuestion(hook, 2, NOW - 1000)
    expect(secondSheet()).toEqual([[], [2]])
  })

  it('leaves a normal textbook sheet, as before', async () => {
    mockAnswer.mockRejectedValueOnce({ response: { status: 502 } }).mockResolvedValue({ data: { status: 1 } })
    const hook = renderScreen(false)
    await tapQuestion(hook, 1, NOW - 2000)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    await tapQuestion(hook, 2, NOW - 1000)
    expect(secondSheet()).toEqual([[], [2]])
  })
})

describe('refusals, restores and the server time', () => {
  const { toast: mockToast, diffFromNow: mockDiffFromNow } = jest.requireMock('@/utils/helpers')
  const wait = async () => act(async () => void (await new Promise(r => setTimeout(r, 650))))

  it('reloads from the server and resets its refs after AnswerTimeIsInvalid', async () => {
    // Running time 10s: the next diff is the running time minus the answered time the hook knows.
    mockDiffFromNow.mockImplementation(() => 10_000)
    mockAnswer
      .mockResolvedValueOnce({ data: { status: 0, message: 'InvalidRequest: AnswerTimeIsInvalid' } })
      .mockResolvedValue({ data: { status: 1 } })
    const reloadQuestions = jest.fn(() => Promise.resolve())
    const hook = render({ reloadQuestions } as Partial<Props>)
    await tap(hook, 2, NOW - 2000)
    await wait()
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(reloadQuestions).toHaveBeenCalledTimes(1)
    // The refused sheet is not kept for a later resend.
    expect(await AsyncStorage.getItem(KEY)).toBeNull()
    expect(await AsyncStorage.getItem(KEY.replace('trc.', 'trb.'))).toBeNull()

    // What the server sent back on the reload.
    hook.update({
      questionList: [{ ...question, selectedAnswers: [4], duration: 5000, answerTime: NOW - 1500 }],
      textbook: { ...textbook, totalAnswerTime: 4000, lastAnswerTime: new Date(NOW - 1500).toISOString() }
    })
    await tap(hook, 3, NOW - 1000)
    await wait()
    await reconnect()

    expect(mockAnswer).toHaveBeenCalledTimes(2)
    const body = mockAnswer.mock.calls[1][1]
    expect(body.lastAnswerTime).toBe(NOW - 1000)
    expect(body.questions[0].selectedAnswers).toEqual([3])
    // The server's totalAnswerTime (4000), not the 10000 the refused tap counted: 5000 + (10000 - 4000).
    expect(body.questions[0].duration).toBe(11_000)
  })

  it('reloads from the server and resets its refs after AnswerTimeIsInvalid (normal textbook)', async () => {
    // Elapsed time since the reference the hook picks (its last answer time or the screen's start time).
    mockDiffFromNow.mockImplementation((from: string, nowTime: number) => Math.max(0, nowTime - new Date(from).getTime()))
    mockAnswer
      .mockResolvedValueOnce({ data: { status: 0, message: 'InvalidRequest: AnswerTimeIsInvalid' } })
      .mockResolvedValue({ data: { status: 1 } })
    const reloadQuestions = jest.fn(() => Promise.resolve())
    const normal = { ...textbook, isMock: false }
    const hook = render({ reloadQuestions, textbook: normal, startTime: moment(NOW - 60_000) } as Partial<Props>)
    await tap(hook, 2, NOW - 2000)
    await wait()
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(reloadQuestions).toHaveBeenCalledTimes(1)
    expect(await AsyncStorage.getItem(KEY)).toBeNull()
    expect(await AsyncStorage.getItem(KEY.replace('trc.', 'trb.'))).toBeNull()

    // The reload: the server's sheet, and the screen's start time is the server time of the reload.
    hook.update({
      questionList: [{ ...question, selectedAnswers: [4], duration: 5000, answerTime: NOW - 1500 }],
      textbook: { ...normal, lastAnswerTime: new Date(NOW - 1500).toISOString() },
      startTime: moment(NOW - 1500)
    } as Partial<Props>)
    await tap(hook, 3, NOW - 1000)
    await wait()
    await reconnect()

    expect(mockAnswer).toHaveBeenCalledTimes(2)
    const body = mockAnswer.mock.calls[1][1]
    expect(body.questions[0].selectedAnswers).toEqual([3])
    expect(body.questions[0].duration).toBe(5500)
  })

  it('ignores a tap made while the refusal reload is running, so the stale list is not sent', async () => {
    mockAnswer
      .mockResolvedValueOnce({ data: { status: 0, message: 'InvalidRequest: AnswerTimeIsInvalid' } })
      .mockResolvedValue({ data: { status: 1 } })
    let finishReload!: () => void
    const reloadQuestions = jest.fn(() => new Promise<void>(r => (finishReload = r)))
    const hook = render({ reloadQuestions } as Partial<Props>)
    await tap(hook, 2, NOW - 2000)
    await wait()
    expect(reloadQuestions).toHaveBeenCalledTimes(1)

    // Reload still running: this tap is built on the old list.
    await tap(hook, 5, NOW - 1500)
    await wait()
    await act(async () => {
      finishReload()
      await flush(5)
    })
    await wait()
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(await AsyncStorage.getItem(KEY)).toBeNull()

    hook.update({ questionList: [{ ...question, selectedAnswers: [4], duration: 5000, answerTime: NOW - 1500 }] })
    await tap(hook, 3, NOW - 1000)
    await wait()
    expect(mockAnswer).toHaveBeenCalledTimes(2)
    expect(mockAnswer.mock.calls[1][1].questions[0].selectedAnswers).toEqual([3])
  })

  it('sends isActivelyAnswered false when it restores a backup', async () => {
    const backup = {
      lastAnswerTime: NOW - 1000,
      questions: [
        { ...question, selectedAnswers: [2], duration: 1000, answerTime: NOW - 1000 },
        { ...question, id: 2, selectedAnswers: [3], duration: 1000, answerTime: NOW - 1000 }
      ]
    }
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockResolvedValue({ data: { status: 1 } })
    render()
    await reconnect()
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    const sent = mockAnswer.mock.calls[0][1].questions.map((q: { isActivelyAnswered?: boolean }) => q.isActivelyAnswered)
    expect(sent).toEqual([false, false])
  })

  it('does not take an answer before the server time is synced', async () => {
    mockSynced = false
    mockAnswer.mockResolvedValue({ data: { status: 1 } })
    const hook = render()
    // The first sync run is still going and nothing was tapped: no banner yet.
    expect(hook.current!.serverTimeLock.visible).toBe(false)
    await tap(hook, 2, NOW - 2000)
    // The banner replaces the toast, and the tap retries the sync at once.
    expect(hook.current!.serverTimeLock.visible).toBe(true)
    expect(mockRetryNow).toHaveBeenCalledTimes(1)
    await act(async () => {
      hook.current!.updateQuestionStar(1, true)
      hook.current!.updateQuestionConfidence(1, 1 as never)
      await flush()
    })
    await wait()
    expect(mockAnswer).not.toHaveBeenCalled()
    expect(hook.props().updateQuestionList).not.toHaveBeenCalled()
    expect(await AsyncStorage.getItem(KEY)).toBeNull()
    expect(mockToast.error).not.toHaveBeenCalled()

    mockSynced = true
    hook.update({})
    expect(hook.current!.serverTimeLock.visible).toBe(false)
    await tap(hook, 2, NOW - 1000)
    await wait()
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(mockAnswer.mock.calls[0][1].questions[0].selectedAnswers).toEqual([2])
  })

  it('shows the lock banner without a tap once the first sync run failed', async () => {
    mockSynced = false
    mockSyncAttempted = true
    const hook = render()
    await act(async () => {
      await flush()
    })
    expect(hook.current!.serverTimeLock.visible).toBe(true)
    expect(mockRetryNow).not.toHaveBeenCalled()
  })

  it('hides the lock banner once synced', async () => {
    mockSyncAttempted = true
    const hook = render()
    await act(async () => {
      await flush()
    })
    expect(hook.current!.serverTimeLock.visible).toBe(false)
  })
})

describe('finishing a mock textbook', () => {
  it('answer in flight: the finish call happens only after the answer request resolves', async () => {
    let resolveA!: (value: unknown) => void
    mockAnswer.mockImplementationOnce(() => new Promise(r => (resolveA = r)))
    mockAnswer.mockResolvedValue({ data: { status: 1, data: { questions: [], lastAnswerTime: '', totalPausedTime: 0 } } })
    const hook = render()
    await tap(hook, 2, NOW - 2000)
    await act(async () => void (await new Promise(r => setTimeout(r, 650))))
    expect(mockAnswer).toHaveBeenCalledTimes(1)

    // Finish: recoverAnswers() then the pause-or-terminate call (useTextbook.onFinishedTextbook).
    const finishCall = jest.fn()
    let finishing!: Promise<void>
    await act(async () => {
      finishing = hook.current!.recoverAnswers().then(finishCall)
      await flush()
    })
    expect(finishCall).not.toHaveBeenCalled()

    await act(async () => {
      resolveA({ data: { status: 1, data: { questions: [], lastAnswerTime: '', totalPausedTime: 0 } } })
      await flush(5)
      await finishing
    })
    expect(finishCall).toHaveBeenCalledTimes(1)
    const lastAnswerCall = Math.max(...mockAnswer.mock.invocationCallOrder)
    expect(finishCall.mock.invocationCallOrder[0]).toBeGreaterThan(lastAnswerCall)
    expect(await AsyncStorage.getItem(KEY)).toBeNull()
  })

  it('answer request that never settles: the finish call still happens after the 5 s cap', async () => {
    mockAnswer.mockImplementation(() => new Promise(() => {}))
    const hook = render()
    await tap(hook, 2, NOW - 2000)
    await act(async () => void (await new Promise(r => setTimeout(r, 650))))
    expect(mockAnswer).toHaveBeenCalledTimes(1)

    jest.useFakeTimers()
    try {
      const finishCall = jest.fn()
      await act(async () => {
        void hook.current!.recoverAnswers().then(finishCall)
        for (let i = 0; i < 50; i++) await Promise.resolve()
      })
      await act(async () => void (await jest.advanceTimersByTimeAsync(4900)))
      expect(finishCall).not.toHaveBeenCalled()
      await act(async () => void (await jest.advanceTimersByTimeAsync(200)))
      expect(finishCall).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
  })
})

it('two quick taps on a multiple choice question keep both choices', async () => {
  await AsyncStorage.clear()
  const updateQuestionList = jest.fn()
  const multiple = { ...question, questionAnswerType: QuestionAnswerType.MultipleChoice, answerCount: 5 }
  const hook = render({ questionList: [multiple], updateQuestionList })
  await act(async () => {
    await Promise.all([1, 3].map(answer => hook.current?.updateQuestionAnswer({ questionId: 1, answer })))
  })
  expect(updateQuestionList.mock.calls.map(([list]) => list[0].selectedAnswers)).toEqual([[1], [1, 3]])
})

describe('one send of a waiting sheet, with the app flusher running', () => {
  const waiting = { lastAnswerTime: NOW - 1000, questions: [{ ...question, selectedAnswers: [2], duration: 1000, answerTime: NOW - 1000 }], writtenAt: NOW }
  const online = { isConnected: true, isInternetReachable: true }
  const offlineState = { isConnected: false, isInternetReachable: false }
  let stopFlusher: () => void = () => {}
  let conflicts = 0
  let running = 0
  /** A server that answers 409 to a save beside another one. */
  const serve = (ms = 20) => {
    running = 0
    conflicts = 0
    mockAnswer.mockReset()
    mockAnswer.mockImplementation(async () => {
      if (running) {
        conflicts++
        throw { response: { status: 409, data: {} } }
      }
      running++
      await new Promise(r => setTimeout(r, ms))
      running--
      return { data: { status: 1 } }
    })
  }
  const report = (...states: object[]) =>
    act(async () => {
      states.forEach(state => mockNetListeners.forEach(listener => listener(state as typeof online)))
      await flush(20)
    })
  const openWith = async (backup?: object) => {
    const hook = render()
    stopFlusher = startOfflineSyncListener()
    await act(async () => void (await flush()))
    if (backup) await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    return hook
  }
  /** The screen open, a tap that could not be sent, and then a server that takes it. */
  const openWithFailedTap = async () => {
    mockAnswer.mockRejectedValue(offline)
    const hook = await openWith()
    await report(online)
    await tap(hook, 2, NOW - 1000)
    await act(async () => void (await new Promise(r => setTimeout(r, 650))))
    expect((await stored()).lastAnswerTime).toBe(NOW - 1000)
    serve()
    return hook
  }
  afterEach(() => stopFlusher())

  it('at the opening: three network events, one request', async () => {
    serve()
    await openWith(waiting)
    await report(online, online, online)
    expect(sentTimes()).toEqual([NOW - 1000])
    expect(conflicts).toBe(0)
    expect(await stored()).toBeNull()
  })

  it('after a reconnect: three network events, one request', async () => {
    await openWithFailedTap()
    await report(offlineState, online, online, online)
    expect(sentTimes()).toEqual([NOW - 1000])
    expect(conflicts).toBe(0)
    expect(await stored()).toBeNull()
  })

  it('while a tap is on its way: not a second time', async () => {
    serve(1000)
    const hook = await openWith()
    await report(online)
    await tap(hook, 2, NOW - 1000)
    await act(async () => void (await new Promise(r => setTimeout(r, 505))))
    expect(running).toBe(1)
    await report(offlineState, online)
    await act(async () => void (await new Promise(r => setTimeout(r, 1200))))
    expect(sentTimes()).toEqual([NOW - 1000])
  })

  it('the app flusher leaves the open textbook alone, and gets the sheet when it is left', async () => {
    const hook = await openWithFailedTap()
    await act(async () => {
      triggerOfflineSync()
      await flush(10)
    })
    expect(mockAnswer).not.toHaveBeenCalled()
    hook.update({ textbook: undefined })
    await act(async () => void (await flush(10)))
    expect(sentTimes()).toEqual([NOW - 1000])
    expect(await stored()).toBeNull()
  })

  it('left while its answer is on its way: the app does not send it beside that', async () => {
    serve(1000)
    const hook = await openWith()
    await tap(hook, 2, NOW - 1000)
    await act(async () => void (await new Promise(r => setTimeout(r, 505))))
    expect(running).toBe(1)
    hook.update({ textbook: undefined })
    triggerOfflineSync()
    await act(async () => void (await new Promise(r => setTimeout(r, 1200))))
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(await stored()).toBeNull()
  })

  it('goes out when the app returns to the foreground', async () => {
    const listeners: ((state: string) => void)[] = []
    const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
      listeners.push(listener)
      return { remove: () => {} }
    }) as any)
    try {
      await openWithFailedTap()
      await act(async () => {
        listeners.forEach(listener => listener('active'))
        await flush(10)
      })
      expect(sentTimes()).toEqual([NOW - 1000])
      expect(await stored()).toBeNull()
    } finally {
      // It is a jest.fn of React Native's own setup: mockRestore would leave it returning undefined.
      spy.mockImplementation((() => ({ remove: () => {} })) as any)
    }
  })
})

describe('a choice the server dropped, because the teacher deleted that option', () => {
  const { toast: mockToast } = jest.requireMock('@/utils/helpers')
  const wait = async (ms = 650) => act(async () => void (await new Promise(r => setTimeout(r, ms))))
  /** The server saved question 1 with these choices. */
  const savedWith = (selectedAnswers: number[]) => ({
    data: { status: 1, data: { questions: [{ questionId: 1, selectedAnswers, textualAnswers: [] }], lastAnswerTime: new Date(NOW - 2000).toISOString(), totalPausedTime: 0 } }
  })

  it.each([['a mock', true], ['a normal', false]])('%s textbook is loaded again once, with one message', async (_, isMock) => {
    mockAnswer.mockResolvedValueOnce(savedWith([])).mockResolvedValue(savedWith([3]))
    const reloadQuestions = jest.fn(() => Promise.resolve(true))
    const hook = render({ reloadQuestions, textbook: { ...textbook, isMock } })
    await tap(hook, 5, NOW - 2000)
    await wait()
    expect(reloadQuestions).toHaveBeenCalledTimes(1)
    expect(mockToast.info.mock.calls).toEqual([['exam_questions_updated']])
    expect(mockToast.error).not.toHaveBeenCalled()

    await tap(hook, 3, NOW - 1000)
    await wait()
    expect(mockAnswer).toHaveBeenCalledTimes(2)
    expect(reloadQuestions).toHaveBeenCalledTimes(1)
    expect(mockToast.info).toHaveBeenCalledTimes(1)
  })

  it('a normal save loads nothing', async () => {
    mockAnswer.mockResolvedValue(savedWith([5]))
    const reloadQuestions = jest.fn(() => Promise.resolve(true))
    const hook = render({ reloadQuestions })
    await tap(hook, 5, NOW - 2000)
    await wait()
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(reloadQuestions).not.toHaveBeenCalled()
    expect(mockToast.info).not.toHaveBeenCalled()
  })

  it('a question the server skips (no time) was not dropped', async () => {
    mockAnswer.mockResolvedValue({
      data: { status: 1, data: { questions: [{ questionId: 1, selectedAnswers: [5] }, { questionId: 2, selectedAnswers: [] }], lastAnswerTime: '', totalPausedTime: 0 } }
    })
    const reloadQuestions = jest.fn(() => Promise.resolve(true))
    const hook = render({ reloadQuestions, questionList: [question, { ...question, id: 2, selectedAnswers: [1] }] })
    await tap(hook, 5, NOW - 2000)
    await wait()
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(reloadQuestions).not.toHaveBeenCalled()
  })

  it('a failed load says nothing', async () => {
    mockAnswer.mockResolvedValue(savedWith([]))
    const reloadQuestions = jest.fn(() => Promise.resolve(false))
    const hook = render({ reloadQuestions })
    await tap(hook, 5, NOW - 2000)
    await wait()
    expect(reloadQuestions).toHaveBeenCalledTimes(1)
    expect(mockToast.info).not.toHaveBeenCalled()
  })

  it('a newer tap that waits is sent first: its own save asks for the load', async () => {
    let answerFirst!: (value: unknown) => void
    mockAnswer.mockImplementationOnce(() => new Promise(r => (answerFirst = r))).mockResolvedValue(savedWith([]))
    const reloadQuestions = jest.fn(() => Promise.resolve(true))
    const hook = render({ reloadQuestions })
    await tap(hook, 5, NOW - 2000)
    await wait()
    await tap(hook, 4, NOW - 1000)
    await act(async () => {
      answerFirst(savedWith([]))
      await flush()
    })
    expect(reloadQuestions).not.toHaveBeenCalled()
    await wait()
    expect(sentAnswers()).toEqual([[5], [4]])
    expect(reloadQuestions).toHaveBeenCalledTimes(1)
    expect(mockToast.info).toHaveBeenCalledTimes(1)
  })

  it('Finish does not wait for a load', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify({ lastAnswerTime: NOW - 1000, questions: [{ ...question, selectedAnswers: [5], duration: 1000, answerTime: NOW - 1000 }] }))
    mockAnswer.mockResolvedValue(savedWith([]))
    const reloadQuestions = jest.fn(() => Promise.resolve(true))
    const hook = render({ reloadQuestions })
    await act(async () => hook.current!.recoverAnswers())
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(reloadQuestions).not.toHaveBeenCalled()
  })
})
