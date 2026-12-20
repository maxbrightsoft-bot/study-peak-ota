import { createElement, useState } from 'react'
import { AppState } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, create } from 'react-test-renderer'
import { ExamStatus, ExamType, QuestionAnswerType } from '@/utils/enums'
import { ExamSessionResponse } from '@/utils/types'
import { Question } from '../../config/types'
import { isBackupKeyActive, runBackupFlight, withBackupKeyLock } from '@/utils/helpers/answerBackup'
import { forgetSentTimes, sentTimesKey } from '@/utils/helpers/answerSendPolicy'
import useExamSolving, { POP_QUIZ_WAIT_MS } from '../useExamSolving'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('@/containers/GuestExam/utils/guestBackup', () => ({ deliverGuestBackup: jest.fn(() => Promise.resolve('retry')) }))
const { deliverGuestBackup: mockDeliverGuest } = jest.requireMock('@/containers/GuestExam/utils/guestBackup')
jest.mock('@react-native-community/netinfo', () => ({ addEventListener: jest.fn(() => jest.fn()) }))
jest.mock('../../apiClients', () => ({ answerQuestionExam: jest.fn() }))
const { answerQuestionExam: mockAnswer } = jest.requireMock('../../apiClients')
const mockAuthState = { user: { id: 7, academyDomain: 'acme' }, selectedAcademy: { id: 1 } }
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: Object.assign((selector: (s: typeof mockAuthState) => unknown) => selector(mockAuthState), { getState: () => mockAuthState })
}))
const mockAppState = { isAutoNextQuestion: false }
jest.mock('@/store/useAppStore', () => ({
  __esModule: true,
  default: (selector: (s: typeof mockAppState) => unknown) => selector(mockAppState)
}))
// A test can pin the server clock (to repeat a millisecond or step back); otherwise it follows Date.
let mockServerClock: number | undefined
const mockGetServerNow = () => mockServerClock ?? Date.now()
const mockServerTime = {
  synced: true,
  syncing: false,
  syncAttempted: false,
  resync: jest.fn(() => Promise.resolve()),
  retryNow: jest.fn(() => Promise.resolve())
}
jest.mock('@/hooks/useServerTime', () => ({
  __esModule: true,
  default: () => ({
    getServerNow: mockGetServerNow,
    synced: mockServerTime.synced,
    syncing: mockServerTime.syncing,
    syncAttempted: mockServerTime.syncAttempted,
    resync: mockServerTime.resync,
    retryNow: mockServerTime.retryNow
  })
}))
const mockTracking = { track: jest.fn(), trackError: jest.fn() }
jest.mock('@/services/offlineSync', () => ({ deliverBackup: jest.fn(() => Promise.resolve('delivered')), triggerOfflineSync: jest.fn() }))
const { deliverBackup: mockDeliver, triggerOfflineSync: mockTriggerSync } = jest.requireMock('@/services/offlineSync')
jest.mock('@/hooks/useActivityTracking', () => ({ useActivityTracking: () => mockTracking }))
const mockT = (key: string) => key
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }))
jest.mock('@/utils/helpers/crashlyticsLogger', () => ({ logError: jest.fn() }))
// The helpers barrel pulls in navigation/i18n: only what the hook uses.
jest.mock('@/utils/helpers', () => ({
  answerRefusedMessage: (_t: unknown, message: string) => message,
  // Same rule as the real helpers (src/utils/helpers): the barrel can't be loaded here.
  isInvalidAnswerRequest: (message?: unknown) => typeof message === 'string' && message.startsWith('InvalidRequest'),
  isAnswerChangedElsewhere: (message?: unknown) =>
    typeof message === 'string' &&
    message.startsWith('InvalidRequest') &&
    ['AnswerTimeIsInvalid', 'LastAnswerTimeMustBeGreaterThanOldLastAnswerTime', 'InvalidRunningTime: Less than old value',
      'QuestionIdsDoNotMatch'].includes(message.slice('InvalidRequest:'.length).trim()),
  diffFromNow: () => 0,
  getErrorMessage: () => 'error',
  toast: { error: jest.fn(), info: jest.fn() },
  toISOString: (time?: string) => (time ? new Date(time).toISOString() : ''),
  hasAnyTextualAnswer: () => false
}))

// The jitter is 0 in every test (as if Math.random returned 0). Most tests are about something else than pacing, so a
// send waits a short fixed time there (deliberately the old 500 ms debounce); the 'send pacing' tests switch to the real nextSendAt.
const FAST_SEND_MS = 500
const SEND_WAIT_MS = FAST_SEND_MS + 100
jest.mock('@/utils/helpers/answerSendPolicy', () => ({
  ...jest.requireActual('@/utils/helpers/answerSendPolicy'),
  pickJitter: jest.fn(() => 0),
  nextSendAt: jest.fn(),
  // Automatic resends come fast in the tests (the real waits are 2-6 s); still at most 3, never on a pause.
  autoResendDelay: jest.fn((attempt: number, isNetwork: boolean, isPaused: boolean) =>
    isNetwork || isPaused || attempt >= 3 ? undefined : 50),
  // The real waits without their spread.
  slowResendDelay: () => jest.requireActual('@/utils/helpers/answerSendPolicy').slowResendDelay(() => 0.5),
  networkResendDelay: (attempt: number) => jest.requireActual('@/utils/helpers/answerSendPolicy').networkResendDelay(attempt, () => 0.5),
  reconnectDelay: jest.fn(() => 0)
}))
const { reconnectDelay: mockReconnectDelay, nextSendAt: mockNextSendAt, pickJitter: mockPickJitter, autoResendDelay: mockAutoResendDelay } = jest.requireMock('@/utils/helpers/answerSendPolicy')
const KEY = 'rc.1.AB12C.7'
const NOW = Date.now()

type Hook = ReturnType<typeof useExamSolving>
type Props = Parameters<typeof useExamSolving>[0]

const question = { id: 1, questionAnswerType: QuestionAnswerType.SingleChoice, selectedAnswers: [], duration: 0 } as unknown as Question
const exam = {
  id: 5,
  code: 'AB12C',
  status: ExamStatus.InProgress,
  startTime: new Date(NOW - 60_000).toISOString(),
  totalPausedTime: 0,
  runningTime: 0,
  lastAnswerTime: new Date(NOW - 30_000).toISOString(),
  studentExamSessionId: 3616
} as unknown as ExamSessionResponse

// A backup newer than what the server holds (exam.lastAnswerTime): answers made offline.
const backup = { lastAnswerTime: NOW - 1000, runningTime: 1000, questions: [{ ...question, selectedAnswers: [2], duration: 1000, answerTime: NOW - 1000 }] }

const flush = async (ms = 0) => {
  for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, ms))
}

const render = (props: Partial<Props>) => {
  const ref: { current?: Hook } = {}
  const all: Props = { examCode: 'AB12C', exam, questionList: [question], handleNextQuestion: jest.fn(), ...props }
  const Host = () => {
    ref.current = useExamSolving(all)
    return null
  }
  act(() => {
    mounted.push(create(createElement(Host)))
  })
  return ref
}

const stored = async () => JSON.parse((await AsyncStorage.getItem(KEY)) || 'null')

// A hook left mounted, or its debounced send (unmount does not cancel it: leaving the screen must not drop an
// answer), would reach the shared KEY in a later test. Wait out the debounce, then until no more sends arrive.
const drainSends = async () => {
  await new Promise(r => setTimeout(r, SEND_WAIT_MS))
  let seen = -1
  while (seen !== mockAnswer.mock.calls.length) {
    seen = mockAnswer.mock.calls.length
    await flush()
  }
}
const mounted: ReturnType<typeof create>[] = []
afterEach(async () => {
  act(() => mounted.splice(0).forEach(root => root.unmount()))
  await drainSends()
  mockAppState.isAutoNextQuestion = false
  mockServerTime.synced = true
  mockServerTime.syncing = false
  mockServerTime.syncAttempted = false
})

beforeEach(async () => {
  jest.clearAllMocks()
  mockNextSendAt.mockImplementation((now: number) => now + FAST_SEND_MS)
  forgetSentTimes(sentTimesKey(KEY, exam.studentExamSessionId))
  await AsyncStorage.clear()
})

describe('time-up / end (isEnding)', () => {
  it('keeps the backup when the final send fails, and still ends the exam', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockRejectedValue(new Error('Network Error'))
    const handleExamEnded = jest.fn()

    render({ examId: 5, isEnding: true, handleExamEnded })
    await flush()

    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(handleExamEnded).toHaveBeenCalled()
    expect(await stored()).toEqual(backup)
  })

  it('removes the backup once the final send is confirmed', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockResolvedValue({ data: { status: 1, data: null } })
    const handleExamEnded = jest.fn()

    render({ examId: 5, isEnding: true, handleExamEnded })
    await flush()

    expect(handleExamEnded).toHaveBeenCalled()
    expect(await stored()).toBeNull()
  })

  it('keeps a rejected backup marked and does not resend it', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify({ ...backup, rejected: true }))
    render({ examId: 5, isEnding: true, handleExamEnded: jest.fn() })
    await flush()
    expect(mockAnswer).not.toHaveBeenCalled()
    expect((await stored()).rejected).toBe(true)
  })
})

describe('flushAllAnswers (before a manual finish)', () => {
  // examId undefined: the mount-time recovery does not run, so only flushAllAnswers sends.
  it('re-sends a backup the server is behind on and removes it after the confirmed save', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockResolvedValue({ data: { status: 1, data: null } })
    const hook = render({})

    await hook.current?.flushAllAnswers()

    expect(mockAnswer).toHaveBeenCalledWith('AB12C', expect.objectContaining({ lastAnswerTime: backup.lastAnswerTime }), undefined, undefined, { timeout: 15000 })
    expect(await stored()).toBeNull()
  })

  it('offline: resolves and the backup stays for the app flusher', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockRejectedValue(new Error('Network Error'))
    const hook = render({})

    await hook.current?.flushAllAnswers()

    expect(await stored()).toEqual(backup)
  })

  it('is bounded: a send that never answers does not block the finish', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockReturnValue(new Promise(() => {}))
    const hook = render({})
    const started = Date.now()

    await hook.current?.flushAllAnswers()

    expect(Date.now() - started).toBeLessThan(9000)
    expect(await stored()).toEqual(backup)
  }, 15000)

  it('sends nothing when the server already holds the backup, and drops it', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify({ ...backup, lastAnswerTime: NOW - 40_000 }))
    const hook = render({})
    await hook.current?.flushAllAnswers()
    expect(mockAnswer).not.toHaveBeenCalled()
    expect(await stored()).toBeNull()
  })
})

describe('guest attempts', () => {
  const GUEST_KEY = 'grc.AB12C.k3x'
  const guestSession = { token: 'tok-1', code: 'AB12C', domain: 'acme', isLearningSpace: false, backupScope: 'AB12C.k3x' }
  const guest = { isGuest: true, guestSession, guestBackupScope: 'AB12C.k3x', guestAcademy: { domain: 'acme', isLearningSpace: false } }
  const guestBackup = { ...backup, studentExamSessionId: 3616, code: 'AB12C', domain: 'acme', isLearningSpace: false }

  it("sends on this attempt's own session, so a late send never goes out on the next attempt's token", async () => {
    await AsyncStorage.setItem(GUEST_KEY, JSON.stringify(guestBackup))
    mockAnswer.mockResolvedValue({ data: { status: 1, data: null } })
    const hook = render(guest)

    await hook.current?.flushAllAnswers()

    expect(mockAnswer).toHaveBeenCalledWith('AB12C', expect.objectContaining({ lastAnswerTime: backup.lastAnswerTime }), guestSession, 3616, { timeout: 15000 })
  })

  describe('teacher deleted the attempt', () => {
    const removed = { response: { status: 420, data: { status: 420, errorKey: 'ExamAttemptRemoved' } } }
    const finished = { response: { status: 420, data: { status: 420, errorKey: 'ExamHasFinished' } } }
    const { toast: mockToast } = jest.requireMock('@/utils/helpers')

    it('calls onAttemptRemoved on 420 ExamAttemptRemoved', async () => {
      await AsyncStorage.setItem(GUEST_KEY, JSON.stringify(guestBackup))
      mockAnswer.mockRejectedValue(removed)
      const onAttemptRemoved = jest.fn()
      const hook = render({ ...guest, onAttemptRemoved })

      await hook.current?.flushAllAnswers()

      expect(onAttemptRemoved).toHaveBeenCalledTimes(1)
      expect(JSON.parse((await AsyncStorage.getItem(GUEST_KEY)) || 'null').rejected).toBe(true)
      expect(mockToast.error).not.toHaveBeenCalled()
    })

    it('does not call onAttemptRemoved on 420 ExamHasFinished', async () => {
      await AsyncStorage.setItem(GUEST_KEY, JSON.stringify(guestBackup))
      mockAnswer.mockRejectedValue(finished)
      const onAttemptRemoved = jest.fn()
      const hook = render({ ...guest, onAttemptRemoved })

      await hook.current?.flushAllAnswers()

      expect(onAttemptRemoved).not.toHaveBeenCalled()
      expect(JSON.parse((await AsyncStorage.getItem(GUEST_KEY)) || 'null').rejected).toBe(true)
    })
  })

  it.each([
    ['newer', NOW - 1000],
    ['older', NOW - 50_000]
  ])("does not restore another attempt's backup: sets it aside and sends it late (%s than the server)", async (_, lastAnswerTime) => {
    const other = { ...guestBackup, studentExamSessionId: 11, lastAnswerTime }
    await AsyncStorage.setItem(GUEST_KEY, JSON.stringify(other))
    const updateQuestionList = jest.fn()
    const hook = render({ ...guest, updateQuestionList })

    await hook.current?.flushAllAnswers()

    expect(mockAnswer).not.toHaveBeenCalled()
    expect(updateQuestionList).not.toHaveBeenCalled()
    expect(mockDeliverGuest.mock.calls).toEqual([[`${GUEST_KEY}~11`]])
    expect(JSON.parse((await AsyncStorage.getItem(`${GUEST_KEY}~11`)) || 'null')).toEqual(other)
    expect(await AsyncStorage.getItem(GUEST_KEY)).toBeNull()
  })

  it("the next answer does not overwrite another attempt's unsent backup", async () => {
    const other = { ...guestBackup, studentExamSessionId: 11 }
    await AsyncStorage.setItem(GUEST_KEY, JSON.stringify(other))
    mockAnswer.mockRejectedValue(new Error('Network Error'))
    const hook = render({ ...guest, examId: 5 })
    await flush()
    hook.current?.updateQuestionAnswer({ questionId: 1, answer: 3 } as Parameters<Hook['updateQuestionAnswer']>[0])
    await flush()

    expect(JSON.parse((await AsyncStorage.getItem(GUEST_KEY)) || 'null').studentExamSessionId).toBe(3616)
    expect(JSON.parse((await AsyncStorage.getItem(`${GUEST_KEY}~11`)) || 'null')).toEqual(other)
  })

  it('still ends the exam when the stored backup is another attempt\'s, without waiting for its delivery', async () => {
    mockDeliverGuest.mockReturnValueOnce(new Promise(() => {}))
    await AsyncStorage.setItem(GUEST_KEY, JSON.stringify({ ...guestBackup, studentExamSessionId: 11 }))
    const handleExamEnded = jest.fn()
    render({ ...guest, examId: 5, isEnding: true, handleExamEnded })
    await flush()
    expect(handleExamEnded).toHaveBeenCalled()
  })
})

describe('flushAllAnswers says whether every answer is saved', () => {
  const refuseBackupWrites = () => {
    const setItem = AsyncStorage.setItem as jest.Mock
    const real = setItem.getMockImplementation()!
    setItem.mockImplementation((key: string, value: string) => (key === KEY ? Promise.reject(new Error('full')) : real(key, value)))
    restoreWrites = () => setItem.mockImplementation(real)
  }
  let restoreWrites: (() => void) | undefined
  afterEach(() => {
    restoreWrites?.()
    restoreWrites = undefined
  })

  it('true once delivered, or when there is nothing to send', async () => {
    const hook = render({})
    expect(await hook.current?.flushAllAnswers(500)).toBe(true)
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockResolvedValue({ data: { status: 1, data: null } })
    expect(await hook.current?.flushAllAnswers(500)).toBe(true)
  })

  it.each([
    ['no connection', new Error('Network Error')],
    ['a server error', { response: { status: 502 } }],
    ['a pause', { response: { status: 423 } }]
  ])('false after %s, and true once a later try delivers', async (_name, error) => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockRejectedValueOnce(error).mockResolvedValue({ data: { status: 1, data: null } })
    const hook = render({})
    expect(await hook.current?.flushAllAnswers(500)).toBe(false)
    expect(await hook.current?.flushAllAnswers(500)).toBe(true)
  })

  it('true when the answer was refused for good, now or before: it no longer waits', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockRejectedValue({ response: { status: 420, data: { errorKey: 'ExamHasFinished' } } })
    const hook = render({})
    expect(await hook.current?.flushAllAnswers(500)).toBe(true)
    expect((await stored()).rejected).toBe(true)
    expect(await hook.current?.flushAllAnswers(500)).toBe(true)
    expect(mockAnswer).toHaveBeenCalledTimes(1)
  })

  it('waits no longer than it is given, also for a tap just made, and sends it with a time limit in a pop quiz', async () => {
    mockAnswer.mockReturnValue(new Promise(() => {}))
    const hook = render({ examId: 5, exam: { ...exam, examType: ExamType.PopQuiz } })
    await flush()
    act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 }))
    await flush()
    const started = Date.now()
    expect(await hook.current?.flushAllAnswers(300)).toBe(false)
    expect(Date.now() - started).toBeLessThan(1000)
    expect(mockAnswer).toHaveBeenCalledWith('AB12C', expect.anything(), undefined, undefined, { timeout: POP_QUIZ_WAIT_MS })
  })

  it('counts, and sends, an answer whose backup could not be written', async () => {
    mockAnswer.mockRejectedValue({ response: { status: 502 } })
    refuseBackupWrites()
    const hook = render({ examId: 5 })
    await flush()
    act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 }))
    await flush()
    expect(await hook.current?.flushAllAnswers(500)).toBe(false)
    mockAnswer.mockReset()
    mockAnswer.mockResolvedValue({ data: { status: 1, data: null } })
    expect(await hook.current?.flushAllAnswers(500)).toBe(true)
    expect(mockAnswer.mock.calls[0][1].questions[0].selectedAnswers).toEqual([2])
  })
})

describe('a tap whose save failed', () => {
  const two = [question, { ...question, id: 2 }] as Question[]
  const renderScreen = (extra: Partial<Props> = {}) => {
    const hook: { current?: Hook } = {}
    const Host = () => {
      const [questionList, setQuestionList] = useState(two)
      hook.current = useExamSolving({
        examCode: 'AB12C', examId: 5, exam, questionList, updateQuestionList: setQuestionList, handleNextQuestion: jest.fn(),
        // The screen's reload: the server's new list (question 1 deleted, 9 added), shaped by keep.
        reloadKeepingAnswers: async keep => {
          const shown = keep([{ ...question, id: 2 }, { ...question, id: 9 }] as Question[])
          if (!shown) return false
          setQuestionList(shown)
          return true
        },
        ...extra
      })
      return null
    }
    act(() => {
      mounted.push(create(createElement(Host)))
    })
    return hook
  }
  const tap = async (hook: { current?: Hook }, questionId: number) => {
    await act(async () => {
      hook.current?.updateQuestionAnswer({ questionId, answer: 2 })
      await flush(70)
    })
  }
  const { toast: mockToast } = jest.requireMock('@/utils/helpers')

  it.each([502, 409])('resends the full sheet by itself after a temporary %i, with no error shown', async status => {
    mockAnswer.mockRejectedValueOnce({ response: { status, data: {} } }).mockResolvedValue({ data: { status: 1, data: null } })
    const hook = renderScreen()
    await flush()
    await tap(hook, 1)
    await act(async () => {
      await flush(30)
    })
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(mockAnswer).toHaveBeenCalledTimes(2)
    expect(mockAnswer.mock.calls[1][1].questions.map((q: any) => q.questionId)).toEqual([1, 2])
    expect(mockAnswer.mock.calls[1][1].questions[0].selectedAnswers).toEqual([2])
  })

  it('shows the error once the 3 automatic resends failed too', async () => {
    mockAnswer.mockRejectedValue({ response: { status: 409, data: {} } })
    const hook = renderScreen()
    await flush()
    await tap(hook, 1)
    await act(async () => {
      await flush(40)
    })
    expect(mockAnswer).toHaveBeenCalledTimes(4)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    mockAnswer.mockReset()
    mockAnswer.mockResolvedValue({ data: { status: 1, data: null } })
  })

  it('a new tap replaces a waiting automatic resend', async () => {
    // The resend waits longer than a tap takes here, so the second tap comes while it is still waiting.
    mockAutoResendDelay.mockReturnValueOnce(3000)
    mockAnswer.mockRejectedValueOnce({ response: { status: 409, data: {} } }).mockResolvedValue({ data: { status: 1, data: null } })
    const hook = renderScreen()
    await flush()
    await tap(hook, 1)
    await tap(hook, 2)
    await act(async () => {
      await flush(30)
    })
    expect(mockAnswer).toHaveBeenCalledTimes(2)
    expect(mockAnswer.mock.calls[1][1].questions.map((q: any) => q.selectedAnswers)).toEqual([[2], [2]])
  })

  it('keeps the answers when the full list is refused for a changed question set, and sends them again', async () => {
    const refused = { data: { status: 0, message: 'InvalidRequest: QuestionIdsDoNotMatch' } }
    // Partial refused -> full resend refused (the teacher added and deleted questions) -> reload -> full send.
    mockAnswer.mockResolvedValueOnce(refused).mockResolvedValueOnce(refused).mockResolvedValue({ data: { status: 1, data: null } })
    const hook = renderScreen()
    await flush()
    await tap(hook, 2)
    await act(async () => {
      await flush(70)
    })
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(mockToast.info).toHaveBeenCalledWith('exam_questions_updated')
    expect(mockAnswer).toHaveBeenCalledTimes(3)
    const resent = mockAnswer.mock.calls[2][1]
    expect(resent.questions.map((q: any) => [q.questionId, q.selectedAnswers])).toEqual([[2, [2]], [9, []]])
    expect(resent.lastAnswerTime).toBe(mockAnswer.mock.calls[1][1].lastAnswerTime)
  })

  it('reloads once only: a second refusal of the same sheet is a real refusal', async () => {
    mockAnswer.mockResolvedValue({ data: { status: 0, message: 'InvalidRequest: QuestionIdsDoNotMatch' } })
    const hook = renderScreen()
    await flush()
    await tap(hook, 2)
    await act(async () => {
      await flush(70)
    })
    expect(mockAnswer).toHaveBeenCalledTimes(3)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    mockAnswer.mockReset()
    mockAnswer.mockResolvedValue({ data: { status: 1, data: null } })
  })

  it('leaving the screen cancels a waiting automatic resend', async () => {
    // Fake timers: a slow machine must not reach the resend before the student leaves.
    jest.useFakeTimers()
    try {
      const advance = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)))
      mockAutoResendDelay.mockReturnValueOnce(3000)
      mockAnswer.mockRejectedValueOnce({ response: { status: 409, data: {} } }).mockResolvedValue({ data: { status: 1, data: null } })
      const hook = renderScreen()
      await advance(0)
      act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 }))
      await advance(1000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      act(() => hook.current?.setScreenLeft(true))
      act(() => hook.current?.setScreenLeft(false))
      await advance(10_000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
  })

  it('a new tap gives a later failure its own resends', async () => {
    // Three 409s use the resends up (the 4th send shows the error); the next tap fails once and is resent again.
    mockAnswer
      .mockRejectedValueOnce({ response: { status: 409, data: {} } })
      .mockRejectedValueOnce({ response: { status: 409, data: {} } })
      .mockRejectedValueOnce({ response: { status: 409, data: {} } })
      .mockRejectedValueOnce({ response: { status: 409, data: {} } })
      .mockRejectedValueOnce({ response: { status: 503, data: {} } })
      .mockResolvedValue({ data: { status: 1, data: null } })
    const hook = renderScreen()
    await flush()
    await tap(hook, 1)
    await act(async () => {
      await flush(40)
    })
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    await tap(hook, 2)
    await act(async () => {
      await flush(30)
    })
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(mockAnswer).toHaveBeenCalledTimes(6)
  })

  it('a tap made while the questions reload is not overwritten by the refused sheet', async () => {
    const refused = { data: { status: 0, message: 'InvalidRequest: QuestionIdsDoNotMatch' } }
    mockAnswer.mockResolvedValueOnce(refused).mockResolvedValueOnce(refused).mockResolvedValue({ data: { status: 1, data: null } })
    let release: () => void = () => {}
    const hook = renderScreen({
      // A reload that gives up (the screen's reload asks keep, which refuses once a newer tap exists).
      reloadKeepingAnswers: () => new Promise<boolean>(resolve => {
        release = () => resolve(false)
      })
    })
    await flush()
    await tap(hook, 2)
    expect(mockAnswer).toHaveBeenCalledTimes(2)
    await tap(hook, 1)
    release()
    await act(async () => {
      await flush(70)
    })
    expect(mockToast.info).not.toHaveBeenCalled()
    const last = mockAnswer.mock.calls[mockAnswer.mock.calls.length - 1][1]
    expect(last.questions.find((q: any) => q.questionId === 1).selectedAnswers).toEqual([2])
  })

  it('the reload keeps nothing once a newer tap exists', async () => {
    const refused = { data: { status: 0, message: 'InvalidRequest: QuestionIdsDoNotMatch' } }
    mockAnswer.mockResolvedValueOnce(refused).mockResolvedValueOnce(refused).mockResolvedValue({ data: { status: 1, data: null } })
    let keep: ((q: Question[]) => Question[] | undefined) | undefined
    const hook = renderScreen({ reloadKeepingAnswers: k => { keep = k; return new Promise<boolean>(() => {}) } })
    await flush()
    await tap(hook, 2)
    await tap(hook, 1)
    expect(keep?.([{ ...question, id: 2 }] as Question[])).toBeUndefined()
  })

  it.each([429, 423])('stays on the sheet after a temporary %i, so the next tap sends it too', async status => {
    mockAnswer.mockRejectedValueOnce({ response: { status, data: {} } }).mockResolvedValue({ data: { status: 1, data: null } })
    const hook = renderScreen()
    await flush()
    await tap(hook, 1)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    await tap(hook, 2)
    expect(mockAnswer.mock.calls[1][1].questions.map((q: any) => q.selectedAnswers)).toEqual([[2], [2]])
  })

  it('leaves the sheet when the server refused it', async () => {
    mockAnswer.mockResolvedValueOnce({ data: { status: 0, message: 'no' } }).mockResolvedValue({ data: { status: 1, data: null } })
    const hook = renderScreen()
    await flush()
    await tap(hook, 1)
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    await tap(hook, 2)
    expect(mockAnswer.mock.calls[1][1].questions.map((q: any) => q.selectedAnswers)).toEqual([[2]])
  })
})

describe('backup writes', () => {
  it('stamps every write with the device time (writtenAt) for the 30-day sweep', async () => {
    mockAnswer.mockReturnValue(new Promise(() => {}))
    const hook = render({ examId: 5 })
    await flush()
    act(() => {
      hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 })
    })
    await flush()
    const written = await stored()
    expect(written.questions[0].selectedAnswers).toEqual([2])
    expect(Math.abs(written.writtenAt - Date.now())).toBeLessThan(5000)
  })

  it('remembers what each unsent tap changed, also for taps made before the first write is done', async () => {
    mockAnswer.mockReturnValue(new Promise(() => {}))
    const hook = render({ examId: 5 })
    await flush()
    act(() => {
      hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 })
      hook.current?.updateQuestionAnswer({ questionId: 1, answer: 3 })
    })
    await flush()
    const written = await stored()
    expect(written.questions[0].selectedAnswers).toEqual([3])
    expect(written.earlier.map((i: typeof written) => i.questions[0].selectedAnswers)).toEqual([[2]])
  })

  describe('with a full storage', () => {
    const refuseWrites = (isRefused: (key: string, value: string) => boolean) => {
      const setItem = AsyncStorage.setItem as jest.Mock
      const real = setItem.getMockImplementation()!
      setItem.mockImplementation((key: string, value: string) =>
        isRefused(key, value) ? Promise.reject(new Error('full')) : real(key, value)
      )
      return () => setItem.mockImplementation(real)
    }

    it('saves the newest answer without its history', async () => {
      mockAnswer.mockReturnValue(new Promise(() => {}))
      const restore = refuseWrites((_key, value) => value.includes('"earlier":[{'))
      const hook = render({ examId: 5 })
      await flush()
      act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 }))
      await flush()
      act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 3 }))
      await flush()
      restore()
      const written = await stored()
      expect(written.questions[0].selectedAnswers).toEqual([3])
      expect(written.earlier).toBeUndefined()
    })

    it('still rescues the in-time answer when a later tap is refused', async () => {
      let end = 0
      mockAnswer.mockImplementation((_code: string, body: { lastAnswerTime: number }) => {
        end = body.lastAnswerTime - 1
        return Promise.reject({ response: { status: 420, data: { errorKey: 'ExamHasFinished', examEndTime: end } } })
      })
      const restore = refuseWrites((_key, value) => value.includes('"earlier":[{'))
      const hook = render({ examId: 5 })
      await flush()
      act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 }))
      await flush(5)
      act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 3 }))
      await flush(70)
      restore()
      const kept = await stored()
      expect(kept.questions[0].selectedAnswers).toEqual([2])
      expect(kept.rejected).toBeUndefined()
    })

    it('still sends when nothing can be saved', async () => {
      mockAnswer.mockReturnValue(new Promise(() => {}))
      const restore = refuseWrites(key => key === KEY)
      const hook = render({ examId: 5 })
      await flush()
      act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 }))
      await flush(60)
      restore()
      expect(mockAnswer).toHaveBeenCalledTimes(1)
    })
  })

  it('starts a new history after a delivered answer', async () => {
    mockAnswer.mockResolvedValueOnce({ data: { status: 1, data: null } }).mockReturnValue(new Promise(() => {}))
    const hook = render({ examId: 5 })
    await flush()
    act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 }))
    await flush(60)
    expect(await stored()).toBeNull()
    act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 3 }))
    await flush()
    expect((await stored()).earlier).toEqual([])
  })
})

describe('an answer after the end', () => {
  it('gets refused, and the last sheet before the end is sent instead', async () => {
    mockAnswer.mockImplementation((_code: string, body: { lastAnswerTime: number }) =>
      Promise.reject({ response: { status: 420, data: { errorKey: 'ExamHasFinished', examEndTime: body.lastAnswerTime - 1 } } })
    )
    const hook = render({ examId: 5 })
    await flush()
    act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 }))
    await flush(5)
    const inTime = await stored()
    act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 3 }))
    await flush(70)

    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(mockDeliver.mock.calls).toEqual([[KEY]])
    const kept = await stored()
    expect(kept.lastAnswerTime).toBe(inTime.lastAnswerTime)
    expect(kept.questions[0].selectedAnswers).toEqual([2])
    expect(kept.rejected).toBeUndefined()
  })

  it('keeps the in-time answer when its resend fails and the student taps again', async () => {
    let end = 0
    mockAnswer.mockImplementation((_code: string, body: { lastAnswerTime: number }) => {
      if (!end) end = body.lastAnswerTime - 1
      return Promise.reject({ response: { status: 420, data: { errorKey: 'ExamHasFinished', examEndTime: end } } })
    })
    mockDeliver.mockResolvedValueOnce('retry')
    const hook = render({ examId: 5 })
    await flush()
    act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 }))
    await flush(5)
    const inTime = await stored()
    act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 3 }))
    await flush(70)
    act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 4 }))
    await flush(70)

    expect(mockAnswer).toHaveBeenCalledTimes(2)
    const kept = await stored()
    expect(kept.lastAnswerTime).toBe(inTime.lastAnswerTime)
    expect(kept.questions[0].selectedAnswers).toEqual([2])
    expect(kept.rejected).toBeUndefined()
  })
})

// The web exam screen (touchstudyfe TouchStudy.Student useExamSolving) has the same resume edge, without tests:
// change both together.
describe('teacher resume', () => {
  const locked = { response: { status: 423, data: { status: 423, errorKey: 'ExamHasPaused' } } }
  const serverError = { response: { status: 500, data: { title: 'boom' } } }
  const paused = { ...exam, status: ExamStatus.Paused }
  const { toast: mockToast } = jest.requireMock('@/utils/helpers')

  const renderWithUpdate = (props: Partial<Props>) => {
    let current: Partial<Props> = { examId: 5, handleNextQuestion: jest.fn(), ...props }
    const hook: { current?: Hook } = {}
    const Host = () => {
      hook.current = useExamSolving({ examCode: 'AB12C', exam, questionList: [question], ...current } as Props)
      return null
    }
    let root: ReturnType<typeof create>
    act(() => {
      root = create(createElement(Host))
      mounted.push(root)
    })
    const update = (next: Partial<Props>) => {
      current = { ...current, ...next }
      act(() => root.update(createElement(Host)))
    }
    return { update, hook }
  }

  it('re-sends the backup as soon as a paused exam is resumed (423 left it waiting)', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockRejectedValueOnce(locked).mockResolvedValue({ data: { status: 1, data: null } })
    const { update } = renderWithUpdate({ exam: paused })
    await flush()
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(await stored()).toEqual(backup)

    update({ exam: { ...exam, status: ExamStatus.InProgress } })
    await flush()

    expect(mockAnswer).toHaveBeenCalledTimes(2)
    expect(await stored()).toBeNull()
  })

  it('also re-sends when a late attempt (lateStatus) is resumed', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockRejectedValueOnce(locked).mockResolvedValue({ data: { status: 1, data: null } })
    const { update } = renderWithUpdate({ exam: { ...exam, isLate: true, lateStatus: ExamStatus.Paused } as ExamSessionResponse })
    await flush()

    update({ exam: { ...exam, isLate: true, lateStatus: ExamStatus.InProgress } as ExamSessionResponse })
    await flush()

    expect(mockAnswer).toHaveBeenCalledTimes(2)
    expect(await stored()).toBeNull()
  })

  it('does not re-send on other exam updates while running', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockRejectedValue(new Error('Network Error'))
    const { update } = renderWithUpdate({})
    await flush()
    update({ exam: { ...exam, runningTime: 5 } })
    await flush()
    expect(mockAnswer).toHaveBeenCalledTimes(1)
  })

  it('does not re-send on updates while still paused', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockRejectedValue(locked)
    const { update } = renderWithUpdate({ exam: paused })
    await flush()
    update({ exam: { ...paused, totalPausedTime: 5000 } })
    await flush()
    expect(mockAnswer).toHaveBeenCalledTimes(1)
  })

  it('does not re-send when the exam leaves Paused because it is ending (the end flow sends)', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockRejectedValue(locked)
    const handleExamEnded = jest.fn()
    const { update } = renderWithUpdate({ exam: paused, handleExamEnded })
    await flush()
    const sendsBefore = mockAnswer.mock.calls.length

    update({ exam: { ...exam, status: ExamStatus.Completed }, isEnding: true })
    await flush()

    // Only the end flow's single send, not an extra resume send next to it.
    expect(mockAnswer.mock.calls.length - sendsBefore).toBe(1)
    expect(handleExamEnded).toHaveBeenCalled()
  })

  it('a failed resend shows no error and does not move to the next question', async () => {
    mockAppState.isAutoNextQuestion = true
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockRejectedValue(locked)
    const handleNextQuestion = jest.fn()
    const { update } = renderWithUpdate({ exam: paused, handleNextQuestion })
    await flush()
    mockToast.error.mockClear()
    handleNextQuestion.mockClear()
    mockAnswer.mockRejectedValue(serverError)

    update({ exam: { ...exam, status: ExamStatus.InProgress } })
    await flush()

    // The resume's send and its automatic resends.
    expect(mockAnswer.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(handleNextQuestion).not.toHaveBeenCalled()
    expect(await stored()).toEqual(backup)
  })

  it('yields to an answer the student makes while the resend is still reading the old backup', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockRejectedValueOnce(locked).mockResolvedValue({ data: { status: 1, data: null } })
    const { update, hook } = renderWithUpdate({ exam: paused })
    await flush()
    mockAnswer.mockClear()

    // The resend reads the backup before the tap, but its read resolves only after the tap was scheduled.
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => (release = resolve))
    const realGetItem = AsyncStorage.getItem
    jest.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(async key => {
      const value = await realGetItem(key)
      await gate
      return value
    })

    update({ exam: { ...exam, status: ExamStatus.InProgress } })
    act(() => void hook.current?.updateQuestionAnswer({ questionId: question.id, answer: 3 }))
    await flush()
    release()
    await drainSends()

    // Only the student's newer answer goes out; the old backup content is not sent over it.
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(mockAnswer.mock.calls[0][1].questions[0].selectedAnswers).toEqual([3])
  })

  it('does not send an old backup over an answer the student already made and sent while it was being read', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockRejectedValueOnce(locked).mockResolvedValue({ data: { status: 1, data: null } })
    const { update, hook } = renderWithUpdate({ exam: paused })
    await flush()
    mockAnswer.mockClear()

    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => (release = resolve))
    const realGetItem = AsyncStorage.getItem
    jest.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(async key => {
      const value = await realGetItem(key)
      await gate
      return value
    })

    update({ exam: { ...exam, status: ExamStatus.InProgress } })
    act(() => void hook.current?.updateQuestionAnswer({ questionId: question.id, answer: 3 }))
    await flush()
    await drainSends()
    // The newer answer is already out (nothing waits any more); only then the old backup read finishes.
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    release()
    await drainSends()

    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(mockAnswer.mock.calls[0][1].questions[0].selectedAnswers).toEqual([3])
  })

  // Offline during the pause, the device missed the event: the 423 is the only sign, so the screen must learn of it.
  it('reports a 423 (exam paused) so the screen can take the pause it missed', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockRejectedValue(locked)
    const onExamPaused = jest.fn()
    renderWithUpdate({ onExamPaused })
    await flush()
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(onExamPaused).toHaveBeenCalledTimes(1)
  })

  it('does not report a pause for other failed sends', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    // The automatic resend waits longer than this test: only the resume sends again.
    mockAutoResendDelay.mockReturnValueOnce(3000)
    mockAnswer.mockRejectedValueOnce(serverError).mockRejectedValueOnce(new Error('Network Error'))
    const onExamPaused = jest.fn()
    const { update } = renderWithUpdate({ onExamPaused })
    await flush()
    update({ exam: paused })
    update({ exam: { ...exam, status: ExamStatus.InProgress } })
    await flush()
    expect(mockAnswer).toHaveBeenCalledTimes(2)
    expect(onExamPaused).not.toHaveBeenCalled()
  })
})

describe('running time', () => {
  const renderScreen = (examProps: Partial<ExamSessionResponse> = {}, questions: Question[] = [question]) => {
    const hook: { current?: Hook } = {}
    const sessionExam = { ...exam, ...examProps } as ExamSessionResponse
    const Host = () => {
      const [questionList, setQuestionList] = useState(questions)
      hook.current = useExamSolving({ examCode: 'AB12C', examId: 5, exam: sessionExam, questionList, updateQuestionList: setQuestionList, handleNextQuestion: jest.fn() })
      return null
    }
    act(() => {
      mounted.push(create(createElement(Host)))
    })
    return hook
  }
  const lastBody = () => mockAnswer.mock.calls[mockAnswer.mock.calls.length - 1][1]

  // Only Date is faked: the debounce and the storage still run on real timers.
  beforeEach(() => {
    jest.useFakeTimers({
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance']
    })
    jest.setSystemTime(NOW)
    mockAnswer.mockResolvedValue({ data: { status: 1, data: null } })
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('follows the server clock when the student taps quickly', async () => {
    const hook = renderScreen()
    await flush()
    for (let i = 0; i < 10; i++) {
      jest.setSystemTime(NOW + i * 200)
      await act(async () => {
        hook.current?.updateQuestionAnswer({ questionId: 1, answer: i % 2 ? 2 : 3 })
        await flush()
      })
    }
    await act(async () => {
      await drainSends()
    })

    const body = lastBody()
    expect(body.runningTime).toBeGreaterThanOrEqual(61_800)
    expect(body.runningTime).toBeLessThanOrEqual(62_000 + 1000)
    const totalDuration = body.questions.reduce((acc: number, q: { duration: number }) => acc + q.duration, 0)
    expect(totalDuration).toBeLessThanOrEqual(body.runningTime)
  })

  // Each question counts at least 1 s: a second question tapped sooner must not leave the durations above the running time
  // (the server refuses that with InvalidRunningTime).
  it('keeps the durations within the running time when a second question is tapped within a second', async () => {
    const hook = renderScreen({}, [question, { ...question, id: 2 }] as Question[])
    await flush()
    for (const [i, questionId] of [1, 2].entries()) {
      jest.setSystemTime(NOW + i * 200)
      await act(async () => {
        hook.current?.updateQuestionAnswer({ questionId, answer: 2 })
        await flush()
      })
    }
    await act(async () => {
      await drainSends()
    })

    const body = lastBody()
    const totalDuration = body.questions.reduce((acc: number, q: { duration: number }) => acc + q.duration, 0)
    expect(totalDuration).toBeLessThanOrEqual(body.runningTime)
    expect(body.runningTime).toBeLessThanOrEqual(62_000 + 1000)
  })

  it('does not keep a runningTime above the real time from an earlier inflated value', async () => {
    const hook = renderScreen({ runningTime: 500_000 })
    await flush()
    await act(async () => {
      hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 })
      await drainSends()
    })

    expect(lastBody().runningTime).toBeLessThanOrEqual(61_000)
  })
})

describe('restoring a backup', () => {
  it('sends isActivelyAnswered false when it restores a backup', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(backup))
    mockAnswer.mockResolvedValue({ data: { status: 1, data: null } })
    const hook = render({})

    await hook.current?.flushAllAnswers()

    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(mockAnswer.mock.calls[0][1].questions.map((q: { isActivelyAnswered: boolean }) => q.isActivelyAnswered)).toEqual([false])
  })

  it('sends isActivelyAnswered false for an unwritten answer re-sent before a pop quiz finish', async () => {
    // No automatic resend here (as when the resends are used up): the next send carries it.
    mockAutoResendDelay.mockReturnValueOnce(undefined)
    mockAnswer.mockRejectedValueOnce({ response: { status: 502 } }).mockResolvedValue({ data: { status: 1, data: null } })
    const setItem = AsyncStorage.setItem as jest.Mock
    const real = setItem.getMockImplementation()!
    setItem.mockImplementation((key: string, value: string) => (key === KEY ? Promise.reject(new Error('full')) : real(key, value)))
    try {
      const hook = render({ examId: 5 })
      await flush()
      act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 }))
      await drainSends()
      mockAnswer.mockClear()
      expect(await hook.current?.flushAllAnswers(500)).toBe(true)
    } finally {
      setItem.mockImplementation(real)
    }
    expect(mockAnswer.mock.calls[0][1].questions[0].isActivelyAnswered).toBe(false)
  })

  it('still marks the tapped question as actively answered', async () => {
    mockAnswer.mockResolvedValue({ data: { status: 1, data: null } })
    const hook = render({ examId: 5 })
    await flush()
    act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 }))
    await drainSends()
    expect(mockAnswer.mock.calls[0][1].questions[0].isActivelyAnswered).toBe(true)
  })
})

describe('answering before the server time is known', () => {
  const { toast: mockToast } = jest.requireMock('@/utils/helpers')

  it('does not take an answer before the server time is synced', async () => {
    mockServerTime.synced = false
    mockAnswer.mockResolvedValue({ data: { status: 1, data: null } })
    const updateQuestionList = jest.fn()
    const hook: { current?: Hook } = {}
    const Host = () => {
      hook.current = useExamSolving({ examCode: 'AB12C', examId: 5, exam, questionList: [question], updateQuestionList, handleNextQuestion: jest.fn() })
      return null
    }
    let root: ReturnType<typeof create>
    act(() => {
      root = create(createElement(Host))
      mounted.push(root)
    })
    await flush()
    // The first sync run is still going and nothing was tapped: no banner yet.
    expect(hook.current?.serverTimeLock.visible).toBe(false)

    act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 }))
    await drainSends()

    expect(mockAnswer).not.toHaveBeenCalled()
    expect(updateQuestionList).not.toHaveBeenCalled()
    expect(await stored()).toBeNull()
    // The banner replaces the toast, and the tap retries the sync at once.
    expect(hook.current?.serverTimeLock.visible).toBe(true)
    expect(mockServerTime.retryNow).toHaveBeenCalledTimes(1)
    expect(mockToast.error).not.toHaveBeenCalled()

    // The sync succeeded: the banner hides and the same screen takes the answer, with no action from the student.
    mockServerTime.synced = true
    act(() => root.update(createElement(Host)))
    expect(hook.current?.serverTimeLock.visible).toBe(false)
    act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 }))
    await drainSends()

    expect(mockAnswer).toHaveBeenCalledTimes(1)
    const sent = mockAnswer.mock.calls[0][1].questions[0]
    expect(sent.selectedAnswers).toEqual([2])
    expect(sent.isActivelyAnswered).toBe(true)
  })

  it('shows the lock banner without a tap once the first sync run failed', async () => {
    mockServerTime.synced = false
    mockServerTime.syncAttempted = true
    const hook = render({ examId: 5 })
    await flush()

    expect(hook.current?.serverTimeLock.visible).toBe(true)
    expect(mockServerTime.retryNow).not.toHaveBeenCalled()
  })

  it('hides the lock banner once synced', async () => {
    mockServerTime.syncAttempted = true
    const hook = render({ examId: 5 })
    await flush()

    expect(hook.current?.serverTimeLock.visible).toBe(false)
  })
})

describe('questions changed by the teacher', () => {
  const tap = (hook: { current?: Hook }, answer: number) =>
    act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, answer }))

  it('reloads the exam once when the server says the questions changed', async () => {
    mockAnswer.mockResolvedValue({ data: { status: 1, data: { questionsChanged: true, examQuestionIds: [1, 2], questions: [] } } })
    const onQuestionsChanged = jest.fn()
    const hook = render({ examId: 5, onQuestionsChanged })
    await flush()
    tap(hook, 2)
    await flush(60)
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(onQuestionsChanged).toHaveBeenCalledTimes(1)
  })

  it('response with examQuestionIds that differ calls onQuestionsChanged once', async () => {
    mockAnswer.mockResolvedValue({ data: { status: 1, data: { questionsChanged: false, examQuestionIds: [1, 2], questions: [] } } })
    const onQuestionsChanged = jest.fn()
    const hook = render({ examId: 5, onQuestionsChanged })
    await flush()
    tap(hook, 2)
    await flush(60)
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(onQuestionsChanged).toHaveBeenCalledTimes(1)
  })

  it('response without examQuestionIds on a partial send with questionsChanged true does not call onQuestionsChanged', async () => {
    mockAnswer.mockResolvedValue({ data: { status: 1, data: { questionsChanged: true, questions: [] } } })
    const onQuestionsChanged = jest.fn()
    const hook = render({ examId: 5, onQuestionsChanged })
    await flush()
    tap(hook, 2)
    await flush(60)
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(onQuestionsChanged).not.toHaveBeenCalled()
  })

  it('after an old server refuses the partial send, the full resend honours questionsChanged', async () => {
    mockAnswer
      .mockResolvedValueOnce({ data: { status: 0, message: 'InvalidRequest: QuestionIdsDoNotMatch' } })
      .mockResolvedValue({ data: { status: 1, data: { questionsChanged: true, questions: [] } } })
    const onQuestionsChanged = jest.fn()
    const hook = render({ examId: 5, onQuestionsChanged })
    await flush()
    tap(hook, 2)
    await flush(60)
    expect(mockAnswer).toHaveBeenCalledTimes(2)
    expect(onQuestionsChanged).toHaveBeenCalledTimes(1)
  })

  it('reloads once when the second send reports other question ids after a first send that was dropped as stale', async () => {
    let resolveFirst: (value: unknown) => void = () => {}
    mockAnswer
      .mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve }))
      .mockResolvedValue({ data: { status: 1, data: { questionsChanged: true, examQuestionIds: [1, 2], questions: [] } } })
    const onQuestionsChanged = jest.fn()
    const hook = render({ examId: 5, onQuestionsChanged })
    await flush()
    tap(hook, 2)
    await new Promise(r => setTimeout(r, SEND_WAIT_MS))
    tap(hook, 3)
    await new Promise(r => setTimeout(r, SEND_WAIT_MS))
    await act(async () => {
      resolveFirst({ data: { status: 1, data: { questionsChanged: true, examQuestionIds: [1, 2], questions: [] } } })
    })
    await flush(60)
    await new Promise(r => setTimeout(r, SEND_WAIT_MS))
    await flush(60)
    expect(mockAnswer).toHaveBeenCalledTimes(2)
    expect(onQuestionsChanged).toHaveBeenCalledTimes(1)
  })

  it('does not reload when the questions did not change', async () => {
    mockAnswer.mockResolvedValue({ data: { status: 1, data: { questionsChanged: false, questions: [] } } })
    const onQuestionsChanged = jest.fn()
    const hook = render({ examId: 5, onQuestionsChanged })
    await flush()
    tap(hook, 2)
    await flush(60)
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(onQuestionsChanged).not.toHaveBeenCalled()
  })

  it('does not reload while a newer answer is queued', async () => {
    let resolveFirst: (value: unknown) => void = () => {}
    mockAnswer
      .mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve }))
      .mockReturnValue(new Promise(() => {}))
    const onQuestionsChanged = jest.fn()
    const hook = render({ examId: 5, onQuestionsChanged })
    await flush()
    tap(hook, 2)
    await new Promise(r => setTimeout(r, SEND_WAIT_MS))
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    tap(hook, 3)
    await new Promise(r => setTimeout(r, SEND_WAIT_MS))
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolveFirst({ data: { status: 1, data: { questionsChanged: true, examQuestionIds: [1, 2], questions: [] } } })
    })
    await flush(60)
    expect(onQuestionsChanged).not.toHaveBeenCalled()
  })

  it('reloads the exam after a refusal because the answers changed elsewhere', async () => {
    mockAnswer.mockResolvedValue({ data: { status: 0, message: 'InvalidRequest: AnswerTimeIsInvalid' } })
    const onAnswersRefused = jest.fn()
    const hook = render({ examId: 5, onAnswersRefused })
    await flush()
    tap(hook, 2)
    await flush(60)
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(onAnswersRefused).toHaveBeenCalledTimes(1)
  })

  it('does not reload after other refusals', async () => {
    mockAnswer.mockResolvedValue({ data: { status: 0, message: 'InvalidRequest: AnswerTimeIsGreaterThanEndTime' } })
    const onAnswersRefused = jest.fn()
    const hook = render({ examId: 5, onAnswersRefused })
    await flush()
    tap(hook, 2)
    await flush(60)
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(onAnswersRefused).not.toHaveBeenCalled()
  })

  it('neither reloads nor shows a toast for a refusal while a newer answer is queued', async () => {
    const { toast: mockToast } = jest.requireMock('@/utils/helpers')
    mockToast.error.mockClear()
    let resolveFirst: (value: unknown) => void = () => {}
    mockAnswer
      .mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve }))
      .mockReturnValue(new Promise(() => {}))
    const onAnswersRefused = jest.fn()
    const hook = render({ examId: 5, onAnswersRefused })
    await flush()
    tap(hook, 2)
    await new Promise(r => setTimeout(r, SEND_WAIT_MS))
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    tap(hook, 3)
    await new Promise(r => setTimeout(r, SEND_WAIT_MS))
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolveFirst({ data: { status: 0, message: 'InvalidRequest: AnswerTimeIsInvalid' } })
    })
    await flush(60)
    expect(onAnswersRefused).not.toHaveBeenCalled()
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it('leaves the refusal to a newer tap that still waits for its debounce', async () => {
    const { toast: mockToast } = jest.requireMock('@/utils/helpers')
    mockToast.error.mockClear()
    let resolveFirst: (value: unknown) => void = () => {}
    mockAnswer
      .mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve }))
      .mockReturnValue(new Promise(() => {}))
    const onAnswersRefused = jest.fn()
    const hook = render({ examId: 5, onAnswersRefused })
    await flush()
    tap(hook, 2)
    await new Promise(r => setTimeout(r, SEND_WAIT_MS))
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    tap(hook, 3)
    // The tap is written (its backup) but its debounce has not fired yet.
    await flush()
    await act(async () => {
      resolveFirst({ data: { status: 0, message: 'InvalidRequest: AnswerTimeIsInvalid' } })
    })
    expect(onAnswersRefused).not.toHaveBeenCalled()
    expect(mockToast.error).not.toHaveBeenCalled()
  })
})

describe('only the changed questions are sent', () => {
  const three = [question, { ...question, id: 2 }, { ...question, id: 3 }] as Question[]
  const renderScreen = () => {
    const hook: { current?: Hook } = {}
    const Host = () => {
      const [questionList, setQuestionList] = useState(three)
      hook.current = useExamSolving({ examCode: 'AB12C', examId: 5, exam, questionList, updateQuestionList: setQuestionList, handleNextQuestion: jest.fn() })
      return null
    }
    act(() => {
      mounted.push(create(createElement(Host)))
    })
    return hook
  }
  const tap = async (hook: { current?: Hook }, questionId: number) => {
    await act(async () => {
      hook.current?.updateQuestionAnswer({ questionId, answer: 2 })
      await flush(70)
    })
  }
  const ids = (call: number) => mockAnswer.mock.calls[call][1].questions.map((q: any) => q.questionId)

  it('send carries only the changed question', async () => {
    mockAnswer.mockResolvedValue({ data: { status: 1, data: null } })
    const hook = renderScreen()
    await flush()
    await tap(hook, 1)
    await tap(hook, 2)
    expect(ids(0)).toEqual([1])
    expect(ids(1)).toEqual([2])
  })

  it('a change during an in-flight send goes in the next send', async () => {
    let release: (v: unknown) => void = () => {}
    mockAnswer
      .mockReturnValueOnce(new Promise(r => { release = r }))
      .mockResolvedValue({ data: { status: 1, data: null } })
    const hook = renderScreen()
    await flush()
    await tap(hook, 1)
    await tap(hook, 2)
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    await act(async () => {
      release({ data: { status: 1, data: null } })
      await flush(70)
    })
    expect(ids(0)).toEqual([1])
    expect(ids(1)).toEqual([2])
  })

  it('a queued send does not carry a question tapped after its body was built', async () => {
    let release: (v: unknown) => void = () => {}
    mockAnswer
      .mockReturnValueOnce(new Promise(r => { release = r }))
      .mockResolvedValue({ data: { status: 1, data: null } })
    const hook = renderScreen()
    await flush()
    // R0 goes out and stays in flight.
    await act(async () => {
      hook.current?.updateQuestionAnswer({ questionId: 3, answer: 2 })
      await new Promise(r => setTimeout(r, SEND_WAIT_MS))
    })
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    // Q1's timer fires while R0 is in flight: its body is queued.
    await act(async () => {
      hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 })
      await new Promise(r => setTimeout(r, SEND_WAIT_MS))
    })
    // Q2 is tapped later: its timer is still running.
    await act(async () => {
      hook.current?.updateQuestionAnswer({ questionId: 2, answer: 2 })
      await flush()
    })
    await act(async () => {
      release({ data: { status: 1, data: null } })
      await new Promise(r => setTimeout(r, SEND_WAIT_MS))
      await flush(70)
    })
    expect(ids(1)).toEqual([1])
    expect(mockAnswer).toHaveBeenCalledTimes(3)
    expect(ids(2)).toEqual([2])
    expect(mockAnswer.mock.calls[2][1].questions[0].selectedAnswers).toEqual([2])
  })

  it('a failed send keeps its questions for the next send', async () => {
    // No automatic resend here (as when the resends are used up): the next send carries it.
    mockAutoResendDelay.mockReturnValueOnce(undefined)
    mockAnswer.mockRejectedValueOnce({ response: { status: 503, data: {} } }).mockResolvedValue({ data: { status: 1, data: null } })
    const hook = renderScreen()
    await flush()
    await tap(hook, 1)
    await tap(hook, 2)
    expect(ids(1).sort()).toEqual([1, 2])
  })

  it('star-only change is sent', async () => {
    mockAnswer.mockResolvedValue({ data: { status: 1, data: null } })
    const hook = renderScreen()
    await flush()
    await act(async () => {
      hook.current?.updateQuestionStar(2, true)
      await flush(70)
    })
    expect(ids(0)).toEqual([2])
    expect(mockAnswer.mock.calls[0][1].questions[0].isStar).toBe(true)
  })

  it('backup keeps the full list after a partial send fails', async () => {
    mockAnswer.mockRejectedValue({ response: { status: 503, data: {} } })
    const hook = renderScreen()
    await flush()
    await tap(hook, 2)
    expect(ids(0)).toEqual([2])
    const written = await stored()
    expect(written.questions.map((q: any) => q.id)).toEqual([1, 2, 3])
  })
})

describe('partial sends and refusals', () => {
  const two = [question, { ...question, id: 2 }] as Question[]
  const renderScreen = (extra: Partial<Props> = {}) => {
    const hook: { current?: Hook } = {}
    const Host = () => {
      const [questionList, setQuestionList] = useState(two)
      hook.current = useExamSolving({ examCode: 'AB12C', examId: 5, exam, questionList, updateQuestionList: setQuestionList, handleNextQuestion: jest.fn(), ...extra })
      return null
    }
    act(() => {
      mounted.push(create(createElement(Host)))
    })
    return hook
  }

  it('a successful partial send with questionsChanged false does not reload', async () => {
    mockAnswer.mockResolvedValue({ data: { status: 1, data: { questionsChanged: false, questions: [] } } })
    const onQuestionsChanged = jest.fn()
    const hook = renderScreen({ onQuestionsChanged })
    await flush()
    await act(async () => {
      hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 })
      await flush(70)
    })
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(onQuestionsChanged).not.toHaveBeenCalled()
  })

  it('a refused send keeps its question for the newer send that reports the refusal', async () => {
    let refuse: (v: unknown) => void = () => {}
    mockAnswer
      .mockReturnValueOnce(new Promise(r => { refuse = r }))
      .mockResolvedValue({ data: { status: 1, data: null } })
    const hook = renderScreen()
    await flush()
    await act(async () => {
      hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 })
      await flush(70)
    })
    await act(async () => {
      hook.current?.updateQuestionAnswer({ questionId: 2, answer: 2 })
      await flush(70)
    })
    await act(async () => {
      refuse({ data: { status: 0, message: 'InvalidRequest: X' } })
      await flush(70)
    })
    expect(mockAnswer).toHaveBeenCalledTimes(2)
    expect(mockAnswer.mock.calls[1][1].questions.map((q: any) => q.questionId).sort()).toEqual([1, 2])
  })
})

describe('send pacing', () => {
  const three = [question, { ...question, id: 2 }, { ...question, id: 3 }] as Question[]
  const renderScreen = () => {
    const hook: { current?: Hook } = {}
    const Host = () => {
      const [questionList, setQuestionList] = useState(three)
      hook.current = useExamSolving({ examCode: 'AB12C', examId: 5, exam, questionList, updateQuestionList: setQuestionList, handleNextQuestion: jest.fn() })
      return null
    }
    act(() => {
      mounted.push(create(createElement(Host)))
    })
    return hook
  }
  const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })
  const tap = (hook: { current?: Hook }, questionId: number) =>
    act(async () => {
      hook.current?.updateQuestionAnswer({ questionId, answer: 2 })
      await jest.advanceTimersByTimeAsync(0)
    })
  const ids = (call: number) => mockAnswer.mock.calls[call][1].questions.map((q: any) => q.questionId)
  const listeners = { appState: [] as ((state: string) => void)[], net: [] as ((state: unknown) => void)[] }

  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(NOW)
    mockNextSendAt.mockImplementation(jest.requireActual('@/utils/helpers/answerSendPolicy').nextSendAt)
    mockAnswer.mockResolvedValue({ data: { status: 1, data: null } })
    listeners.appState = []
    listeners.net = []
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, cb: (state: string) => void) => {
      listeners.appState.push(cb)
      return { remove: () => { listeners.appState = listeners.appState.filter(l => l !== cb) } }
    }) as any)
    jest.requireMock('@react-native-community/netinfo').addEventListener.mockImplementation((cb: (state: unknown) => void) => {
      listeners.net.push(cb)
      return () => { listeners.net = listeners.net.filter(l => l !== cb) }
    })
  })
  afterEach(() => {
    mockServerClock = undefined
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('three selections within 1 s send one request', async () => {
    const hook = renderScreen()
    await advance(0)
    await tap(hook, 1)
    await advance(400)
    await tap(hook, 2)
    await advance(400)
    await tap(hook, 3)
    // 800 ms + the 2000 ms idle wait (jitter 0)
    await advance(1999)
    expect(mockAnswer).not.toHaveBeenCalled()
    await advance(1)
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(ids(0)).toEqual([1, 2, 3])
  })

  it('continuous changes still send within 5 s', async () => {
    const hook = renderScreen()
    await advance(0)
    for (const questionId of [1, 2, 3]) {
      await tap(hook, questionId)
      await advance(1500)
    }
    await tap(hook, 1)
    await advance(499)
    expect(mockAnswer).not.toHaveBeenCalled()
    await advance(1)
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(ids(0)).toEqual([1, 2, 3])
  })

  it('picks the jitter once per burst and starts a fresh burst after the send', async () => {
    mockPickJitter.mockReset()
    mockPickJitter.mockReturnValueOnce(1000).mockReturnValue(0)
    const hook = renderScreen()
    await advance(0)
    await tap(hook, 1)
    await advance(400)
    await tap(hook, 2)
    // 400 ms + idle 2000 + jitter 1000
    await advance(2999)
    expect(mockAnswer).not.toHaveBeenCalled()
    await advance(1)
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(mockPickJitter).toHaveBeenCalledTimes(1)
    // A new burst: its own jitter (0) and its own 5 s cap.
    await tap(hook, 3)
    await advance(1999)
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(mockAnswer).toHaveBeenCalledTimes(2)
    expect(mockPickJitter).toHaveBeenCalledTimes(2)
    expect(ids(1)).toEqual([3])
  })

  describe('a queued send and a tap the server clock cannot tell apart', () => {
    // R0 in flight, Q1's send queued behind it, then Q2 is tapped: Q2's value must still go in its own send.
    const run = async (clockForQ2: number) => {
      let release: (v: unknown) => void = () => {}
      mockAnswer
        .mockReturnValueOnce(new Promise(r => { release = r }))
        .mockResolvedValue({ data: { status: 1, data: null } })
      const hook = renderScreen()
      await advance(0)
      mockServerClock = NOW
      await tap(hook, 3)
      await advance(2000)
      await tap(hook, 1)
      await advance(2000)
      mockServerClock = clockForQ2
      await tap(hook, 2)
      await act(async () => {
        release({ data: { status: 1, data: null } })
        await jest.advanceTimersByTimeAsync(0)
      })
      await advance(6000)
      expect(ids(1)).toEqual([1])
      expect(ids(2)).toEqual([2])
      expect(mockAnswer.mock.calls[2][1].questions[0].selectedAnswers).toEqual([2])
    }

    it('with two taps in the same millisecond', () => run(NOW))
    it('with the server clock stepping back', () => run(NOW - 5000))
  })

  it('app going to background flushes at once', async () => {
    const hook = renderScreen()
    await advance(0)
    await tap(hook, 2)
    expect(mockAnswer).not.toHaveBeenCalled()
    await act(async () => {
      listeners.appState.forEach(l => l('background'))
      await jest.advanceTimersByTimeAsync(0)
    })
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(ids(0)).toEqual([2])
    // The pending timer was spent: nothing is sent again later.
    await advance(6000)
    expect(mockAnswer).toHaveBeenCalledTimes(1)
  })

  it('coming back online sends the waiting answers before the backup is re-sent', async () => {
    const hook = renderScreen()
    await advance(0)
    await tap(hook, 3)
    const net = (state: unknown) =>
      act(async () => {
        listeners.net.forEach(l => l(state))
        await jest.advanceTimersByTimeAsync(0)
      })
    // The first event of the subscription, and a repeat while online, are not a reconnect.
    await net({ isConnected: true, isInternetReachable: true })
    await net({ isConnected: true, isInternetReachable: true })
    expect(mockAnswer).not.toHaveBeenCalled()
    await net({ isConnected: false, isInternetReachable: false })
    await net({ isConnected: true, isInternetReachable: true })
    expect(mockAnswer).toHaveBeenCalled()
    expect(ids(0)).toEqual([3])
  })

  describe('leaving the screen', () => {
    it('a tap waiting for its timer is still sent after unmount', async () => {
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 2)
      act(() => mounted.splice(0).forEach(root => root.unmount()))
      await advance(6000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      expect(ids(0)).toEqual([2])
      expect(mockAnswer.mock.calls[0][1].questions[0].selectedAnswers).toEqual([2])
    })

    it('the screen flushes before its reset: the tap goes out at once and is not sent twice', async () => {
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 2)
      await act(async () => {
        hook.current?.flushPendingAnswers()
        hook.current?.handleResetExamSolving()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      expect(ids(0)).toEqual([2])
      await advance(6000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
    })

    it('a send queued behind one in flight keeps its answer when the screen resets and drops the exam', async () => {
      let release: (v: unknown) => void = () => {}
      mockAnswer
        .mockReturnValueOnce(new Promise(r => { release = r }))
        .mockResolvedValue({ data: { status: 1, data: null } })
      const hook: { current?: Hook } = {}
      let setExam: (e?: ExamSessionResponse) => void = () => {}
      const Host = () => {
        const [questionList, setQuestionList] = useState(three)
        const [current, set] = useState<ExamSessionResponse | undefined>(exam)
        setExam = set
        hook.current = useExamSolving({ examCode: 'AB12C', examId: 5, exam: current, questionList, updateQuestionList: setQuestionList, handleNextQuestion: jest.fn() })
        return null
      }
      act(() => {
        mounted.push(create(createElement(Host)))
      })
      await advance(0)
      await tap(hook, 3)
      await advance(2000)
      await tap(hook, 1)
      await advance(2000)
      // Q1's send is queued behind Q3's. The screen leaves: flush, reset, exam undefined.
      await act(async () => {
        hook.current?.flushPendingAnswers()
        hook.current?.handleResetExamSolving()
        setExam(undefined)
        await jest.advanceTimersByTimeAsync(0)
      })
      await act(async () => {
        release({ data: { status: 1, data: null } })
        await jest.advanceTimersByTimeAsync(0)
      })
      await advance(6000)
      expect(mockAnswer).toHaveBeenCalledTimes(2)
      expect(ids(1)).toEqual([1])
    })
  })

  it('a pop quiz sends the full list 500 ms after the last change', async () => {
    const hook: { current?: Hook } = {}
    const Host = () => {
      const [questionList, setQuestionList] = useState(three)
      hook.current = useExamSolving({ examCode: 'AB12C', examId: 5, exam: { ...exam, examType: ExamType.PopQuiz }, questionList, updateQuestionList: setQuestionList, handleNextQuestion: jest.fn() })
      return null
    }
    act(() => {
      mounted.push(create(createElement(Host)))
    })
    await advance(0)
    await tap(hook, 2)
    await advance(300)
    await tap(hook, 3)
    await advance(499)
    expect(mockAnswer).not.toHaveBeenCalled()
    await advance(1)
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(ids(0)).toEqual([1, 2, 3])
    // The next tap is a full send again.
    await tap(hook, 1)
    await advance(500)
    expect(ids(1)).toEqual([1, 2, 3])
  })

  it('a partial send an old server refuses (QuestionIdsDoNotMatch) is sent once more in full', async () => {
    const { toast: mockToast } = jest.requireMock('@/utils/helpers')
    mockAnswer
      .mockResolvedValueOnce({ data: { status: 0, message: 'InvalidRequest: QuestionIdsDoNotMatch' } })
      .mockResolvedValue({ data: { status: 1, data: null } })
    const hook = renderScreen()
    await advance(0)
    await tap(hook, 2)
    await advance(6000)
    expect(mockAnswer).toHaveBeenCalledTimes(2)
    expect(ids(0)).toEqual([2])
    expect(ids(1)).toEqual([1, 2, 3])
    expect(mockAnswer.mock.calls[1][1].lastAnswerTime).toBe(mockAnswer.mock.calls[0][1].lastAnswerTime)
    expect(mockToast.error).not.toHaveBeenCalled()
    // From now on this exam sends the full list at once: one request per send, still paced.
    await tap(hook, 3)
    await advance(6000)
    expect(mockAnswer).toHaveBeenCalledTimes(3)
    expect(ids(2)).toEqual([1, 2, 3])
  })

  it('a full send refused with QuestionIdsDoNotMatch is not sent again', async () => {
    mockAnswer.mockResolvedValue({ data: { status: 0, message: 'InvalidRequest: QuestionIdsDoNotMatch' } })
    const hook = renderScreen()
    await advance(0)
    await tap(hook, 2)
    await advance(6000)
    // The partial send, its one full resend, and nothing more.
    expect(mockAnswer).toHaveBeenCalledTimes(2)
  })

  it('a refused batch of several taps rolls back to before the whole batch', async () => {
    mockAnswer.mockResolvedValue({ data: { status: 0, message: 'InvalidRequest: X' } })
    const hook: { current?: Hook } = {}
    const shown: { current: Question[] } = { current: three }
    const Host = () => {
      const [questionList, setQuestionList] = useState(three)
      shown.current = questionList
      hook.current = useExamSolving({ examCode: 'AB12C', examId: 5, exam, questionList, updateQuestionList: setQuestionList, handleNextQuestion: jest.fn() })
      return null
    }
    act(() => {
      mounted.push(create(createElement(Host)))
    })
    await advance(0)
    await tap(hook, 1)
    await advance(400)
    await tap(hook, 2)
    expect(shown.current.map(q => q.selectedAnswers)).toEqual([[2], [2], []])
    await advance(6000)
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(shown.current.map(q => q.selectedAnswers)).toEqual([[], [], []])
  })

  describe('one hook for every exam of the tab', () => {
    // The screen is a tab: leaving only blurs it, and the next exam reuses this hook with another code.
    const renderTab = (firstExam: ExamSessionResponse = exam) => {
      const hook: { current?: Hook } = {}
      const ctl = {
        setCode: (_: string) => {},
        setExam: (_?: ExamSessionResponse) => {},
        shown: three,
        onAnswersRefused: jest.fn(),
        onQuestionsChanged: jest.fn(),
        updateExam: jest.fn()
      }
      const Host = () => {
        const [code, setCode] = useState('AB12C')
        const [current, setExam] = useState<ExamSessionResponse | undefined>(firstExam)
        const [questionList, setQuestionList] = useState(three)
        ctl.setCode = setCode
        ctl.setExam = setExam
        ctl.shown = questionList
        hook.current = useExamSolving({
          examCode: code,
          examId: current?.id,
          exam: current,
          questionList,
          updateQuestionList: setQuestionList,
          handleNextQuestion: jest.fn(),
          onAnswersRefused: ctl.onAnswersRefused,
          onQuestionsChanged: ctl.onQuestionsChanged,
          updateExam: ctl.updateExam
        })
        return null
      }
      act(() => {
        mounted.push(create(createElement(Host)))
      })
      return { hook, ctl }
    }
    const inFlight = () => {
      let release: (v: unknown) => void = () => {}
      mockAnswer.mockReturnValueOnce(new Promise(r => { release = r }))
      return (value: unknown) =>
        act(async () => {
          release(value)
          await jest.advanceTimersByTimeAsync(0)
        })
    }
    const { toast: mockToast } = jest.requireMock('@/utils/helpers')

    describe('network and flush edge cases', () => {
      const netInfo = () => jest.requireMock('@react-native-community/netinfo')
      const setNet = (state: { isConnected: boolean | null; isInternetReachable: boolean | null }) =>
        act(() => { listeners.net.forEach(l => l(state)) })
      const online = { isConnected: true, isInternetReachable: true }
      const noInternet = { isConnected: true, isInternetReachable: false }
      const mountProgressing = async () => {
        const hook: { current?: Hook } = {}
        const Host = () => {
          const [questionList, setQuestionList] = useState(three)
          hook.current = useExamSolving({ examCode: 'AB12C', examId: 5, exam, questionList, updateQuestionList: setQuestionList, handleNextQuestion: jest.fn() })
          return null
        }
        act(() => { mounted.push(create(createElement(Host))) })
        await advance(0)
        return hook
      }
      const flushes = () => mockDeliver.mock.calls.length + mockAnswer.mock.calls.length

      it('NetInfo false for under 1500 ms then true does not flush', async () => {
        const hook = await mountProgressing()
        await tap(hook, 2)
        setNet(noInternet)
        await advance(1000)
        setNet(online)
        await advance(0)
        expect(mockAnswer).not.toHaveBeenCalled()
        expect(netInfo().addEventListener).toHaveBeenCalled()
      })

      it('offline for 1500 ms or more then online flushes once', async () => {
        const hook = await mountProgressing()
        await tap(hook, 2)
        setNet(noInternet)
        await advance(1600)
        setNet(online)
        await advance(0)
        expect(mockAnswer).toHaveBeenCalledTimes(1)
        setNet(online)
        await advance(0)
        expect(mockAnswer).toHaveBeenCalledTimes(1)
        expect(flushes()).toBeGreaterThan(0)
      })

      it('a flush with two exams waiting sends never runs two sends at once', async () => {
        let running = 0
        let maxRunning = 0
        mockAnswer.mockImplementation(async () => {
          running++
          maxRunning = Math.max(maxRunning, running)
          await new Promise(r => setTimeout(r, 4000))
          running--
          return { data: { status: 1, data: null } }
        })
        const { hook, ctl } = renderTab()
        await advance(0)
        await tap(hook, 1)
        await advance(2500)
        // The first send is in flight (4 s); two more exams' taps wait for their timers.
        act(() => ctl.setCode('ZZ998'))
        await tap(hook, 2)
        act(() => ctl.setCode('ZZ999'))
        await tap(hook, 3)
        await act(async () => {
          hook.current?.flushPendingAnswers()
          await jest.advanceTimersByTimeAsync(20000)
        })
        expect(maxRunning).toBe(1)
      })

      it('a reset while a send is in flight keeps unsentBackup until that send settles', async () => {
        let release: (v: unknown) => void = () => {}
        mockAnswer.mockReturnValueOnce(new Promise((_, reject) => { release = reject }))
        const hook = await mountProgressing()
        await tap(hook, 2)
        await advance(6000)
        expect(mockAnswer).toHaveBeenCalledTimes(1)
        act(() => hook.current?.handleResetExamSolving())
        await act(async () => {
          release({ code: 'ERR_NETWORK', message: 'Network Error' })
          await jest.advanceTimersByTimeAsync(0)
        })
        // The send failed offline: the backup is still the only copy of the answer.
        expect(hook.current?.hasPendingAnswers(new Date(NOW - 60_000).toISOString())).toBe(true)
      })

      it('reconnect recovery reading an older backup does not undo a tap made meanwhile', async () => {
        await AsyncStorage.setItem(KEY, JSON.stringify({ lastAnswerTime: NOW - 1000, runningTime: 10, questions: [{ ...question, selectedAnswers: [1], duration: 1000, answerTime: NOW - 1000 }] }))
        // Offline: the send of the backup at mount fails, so the backup stays on disk for the reconnect.
        mockAnswer.mockRejectedValueOnce({ code: 'ERR_NETWORK', message: 'Network Error' })
        const { hook, ctl } = renderTab()
        await advance(0)
        setNet(noInternet)
        await advance(1600)
        // Only what follows the reconnect is in question.
        const sendsBefore = mockAnswer.mock.calls.length
        let release: () => void = () => {}
        const gate = new Promise<void>(resolve => (release = resolve))
        const realGetItem = AsyncStorage.getItem
        jest.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(async key => {
          const value = await realGetItem(key)
          await gate
          return value
        })
        setNet(online)
        await advance(0)
        await tap(hook, 1)
        await act(async () => {
          release()
          await jest.advanceTimersByTimeAsync(0)
        })
        expect(ctl.shown[0].selectedAnswers).toEqual([2])
        await advance(6000)
        const sends = mockAnswer.mock.calls.slice(sendsBefore).map((call: any[]) => call[1].questions.find((q: any) => q.questionId === 1)?.selectedAnswers).filter(Boolean)
        expect(sends).toEqual([[2]])
      })

      it('isScreenLeft follows setScreenLeft', async () => {
        const hook = await mountProgressing()
        expect(hook.current?.isScreenLeft()).toBe(false)
        act(() => hook.current?.setScreenLeft(true))
        expect(hook.current?.isScreenLeft()).toBe(true)
      })
    })

    it("a timer of one exam does not reset another exam's batch", async () => {
      const { hook, ctl } = renderTab()
      await advance(0)
      await tap(hook, 1)
      act(() => ctl.setCode('ZZ999'))
      await advance(1000)
      const secondStart = Date.now()
      // B keeps tapping every 1.5 s (each tap pushes its idle wait); A's send fires at 2 s on its own.
      for (let i = 0; i < 4; i++) {
        await tap(hook, 2)
        if (i < 3) await advance(1500)
      }
      await advance(Math.max(0, secondStart + 5000 + 100 - Date.now()))
      expect(mockAnswer.mock.calls.map((call: any[]) => call[0])).toEqual(['AB12C', 'ZZ999'])
    })

    it('a response that arrives after the screen was left changes nothing on it', async () => {
      const release = inFlight()
      const { hook, ctl } = renderTab()
      await advance(0)
      await tap(hook, 2)
      await advance(6000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      act(() => hook.current?.setScreenLeft(true))
      await release({ data: { status: 0, message: 'InvalidRequest: AnswerTimeIsInvalid' } })
      expect(mockToast.error).not.toHaveBeenCalled()
      expect(ctl.onAnswersRefused).not.toHaveBeenCalled()
      expect(ctl.shown.map(q => q.selectedAnswers)).toEqual([[], [2], []])
    })

    it('a response for another exam neither updates the exam nor reloads it', async () => {
      const release = inFlight()
      const { hook, ctl } = renderTab()
      await advance(0)
      await tap(hook, 2)
      await advance(6000)
      act(() => ctl.setCode('ZZ999'))
      await release({ data: { status: 1, data: { questionsChanged: true, examQuestionIds: [1, 2, 3, 9], questions: [] } } })
      expect(ctl.updateExam).not.toHaveBeenCalled()
      expect(ctl.onQuestionsChanged).not.toHaveBeenCalled()
    })

    it('a pop quiz send flushed after the exam is gone still goes out in full, with its time limit', async () => {
      const { hook, ctl } = renderTab({ ...exam, examType: ExamType.PopQuiz } as ExamSessionResponse)
      await advance(0)
      await tap(hook, 2)
      act(() => ctl.setExam(undefined))
      await act(async () => {
        hook.current?.flushPendingAnswers()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      expect(ids(0)).toEqual([1, 2, 3])
      expect(mockAnswer.mock.calls[0][4]).toEqual({ timeout: POP_QUIZ_WAIT_MS })
    })

    it("a send queued for one exam goes to that exam after another one is opened", async () => {
      const release = inFlight()
      mockAnswer.mockResolvedValue({ data: { status: 1, data: null } })
      const { hook, ctl } = renderTab()
      await advance(0)
      await tap(hook, 3)
      await advance(2000)
      await tap(hook, 1)
      await advance(2000)
      act(() => ctl.setCode('ZZ999'))
      await release({ data: { status: 1, data: null } })
      expect(mockAnswer).toHaveBeenCalledTimes(2)
      expect(mockAnswer.mock.calls[1][0]).toBe('AB12C')
      expect(ids(1)).toEqual([1])
    })

    it('a flush sends the paced send of the exam the screen no longer shows', async () => {
      const { hook, ctl } = renderTab()
      await advance(0)
      await tap(hook, 2)
      act(() => ctl.setCode('ZZ999'))
      await act(async () => {
        hook.current?.flushPendingAnswers()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      expect(mockAnswer.mock.calls[0][0]).toBe('AB12C')
      expect(ids(0)).toEqual([2])
    })

    it('the full-send latch belongs to the attempt whose server refused the partial send', async () => {
      mockAnswer.mockResolvedValueOnce({ data: { status: 0, message: 'InvalidRequest: QuestionIdsDoNotMatch' } })
      const { hook, ctl } = renderTab()
      await advance(0)
      await tap(hook, 2)
      await advance(6000)
      expect(mockAnswer).toHaveBeenCalledTimes(2)
      act(() => ctl.setCode('ZZ999'))
      await advance(0)
      await tap(hook, 3)
      await advance(6000)
      expect(mockAnswer).toHaveBeenCalledTimes(3)
      expect(mockAnswer.mock.calls[2][0]).toBe('ZZ999')
      expect(ids(2)).toEqual([3])
    })

    it('A refused while batch B waits: B keeps its taps on screen, and a refused B goes back to before A', async () => {
      const release = inFlight()
      mockAnswer.mockResolvedValue({ data: { status: 0, message: 'InvalidRequest: X' } })
      const { hook, ctl } = renderTab()
      await advance(0)
      await tap(hook, 1)
      await advance(6000)
      await tap(hook, 2)
      await release({ data: { status: 0, message: 'InvalidRequest: X' } })
      // B still waits for its timer: A's refusal is left to it.
      expect(ctl.shown.map(q => q.selectedAnswers)).toEqual([[2], [2], []])
      await advance(6000)
      // B goes out with A, then once without it.
      expect(mockAnswer).toHaveBeenCalledTimes(3)
      expect(ids(1)).toEqual([1, 2])
      expect(ids(2)).toEqual([2])
      expect(ctl.shown.map(q => q.selectedAnswers)).toEqual([[], [], []])
    })
  })

  it('the answer stamp follows the server clock again after a reset', async () => {
    const hook = renderScreen()
    await advance(0)
    mockServerClock = NOW + 10_000
    await tap(hook, 1)
    await act(async () => {
      await hook.current?.flushPendingAnswers()
      hook.current?.handleResetExamSolving()
    })
    mockServerClock = NOW
    await tap(hook, 2)
    await advance(6000)
    expect(mockAnswer).toHaveBeenCalledTimes(2)
    expect(mockAnswer.mock.calls[1][1].lastAnswerTime).toBe(NOW)
  })
})

describe('auto-next on a text answer', () => {
  const { isBlankTextAnswer } = jest.requireActual('@/utils/helpers/html')
  const textQuestions = [
    { ...question, id: 1, questionAnswerType: QuestionAnswerType.ShortAnswer, textualAnswers: [] },
    { ...question, id: 2, questionAnswerType: QuestionAnswerType.ShortAnswer, textualAnswers: [] }
  ] as unknown as Question[]

  const answerWith = async (text: string) => {
    mockAppState.isAutoNextQuestion = true
    const handleNextQuestion = jest.fn()
    const helpers = jest.requireMock('@/utils/helpers')
    const original = helpers.hasAnyTextualAnswer
    helpers.hasAnyTextualAnswer = (answers?: string[]) => !!answers?.some(a => !isBlankTextAnswer(a))
    try {
      const hook = render({ examId: 5, questionList: textQuestions, handleNextQuestion })
      await flush()
      act(() => void hook.current?.updateQuestionAnswer({ questionId: 1, textualAnswers: [text], confidence: 1 }))
      await flush()
    } finally {
      helpers.hasAnyTextualAnswer = original
    }
    return handleNextQuestion
  }

  it('a text answer auto-advances only when it is not blank: "abc" moves on', async () => {
    expect(await answerWith('abc')).toHaveBeenCalledTimes(1)
  })

  it('a text answer auto-advances only when it is not blank: an empty paragraph stays', async () => {
    expect(await answerWith('<p>&nbsp;</p>')).not.toHaveBeenCalled()
  })
})

describe('answers the server does not hold yet', () => {
  const three = [question, { ...question, id: 2 }, { ...question, id: 3 }] as Question[]
  const actualPolicy = jest.requireActual('@/utils/helpers/answerSendPolicy')
  const { toast: mockToast } = jest.requireMock('@/utils/helpers')
  const networkError = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })
  const httpError = (status: number) => ({ response: { status, data: {} } })
  // Question 1 answered offline, newer than what the server holds.
  const restored = { lastAnswerTime: NOW - 1000, runningTime: 1000, questions: [{ ...question, selectedAnswers: [2], duration: 1000, answerTime: NOW - 1000 }, three[1], three[2]] }
  // A server that applies partial sends (the saved choices per question) with the backend's rules: ValidateStudentAnswers
  // and the running time cap before it (ExamSessionService).
  let saved: Record<number, number[]> = {}
  let server: { lastAnswerTime: number; runningTime: number; startTime: number; endTime?: number; rows: Record<number, { duration: number; answerTime: number }> }
  let refusals: string[] = []
  const save = async (_code: string, body: any) => {
    const refuse = (message: string) => {
      refusals.push(message)
      return { data: { status: 0, message: `InvalidRequest: ${message}` } }
    }
    if (server.endTime && body.lastAnswerTime > server.endTime) {
      refusals.push('ExamHasFinished')
      throw { response: { status: 420, data: { status: 420, title: 'Exam has finished', errorKey: 'ExamHasFinished', examEndTime: server.endTime } } }
    }
    const questions: any[] = body.questions
    const runningTime = Math.min(body.runningTime, Date.now() - server.startTime + 2000)
    const answered = questions.filter(q => q.answerTime && q.duration)
    const stored = Object.keys(server.rows).map(Number).filter(id => !answered.some(q => q.questionId === id))
    const total = [...answered.map(q => q.duration), ...stored.map(id => server.rows[id].duration)].reduce((sum, d) => sum + d, 0)
    if (questions.some(q => q.answerTime > body.lastAnswerTime)) return refuse('QuestionAnswerTimeMustBeLessThanOrEqualToLastAnswerTime')
    if (questions.some(q => !q.answerTime !== !q.duration)) return refuse('AnswerTimeAndDurationDoesNotMatch')
    if (body.lastAnswerTime < server.startTime) return refuse('AnswerTimeIsLessThanStartTime')
    if (body.lastAnswerTime > Date.now() + 60_000) return refuse('LastAnswerTimeInFuture')
    if (body.lastAnswerTime < server.lastAnswerTime) return refuse('LastAnswerTimeMustBeGreaterThanOldLastAnswerTime')
    if (runningTime < server.runningTime) return refuse('InvalidRunningTime: Less than old value')
    if (total > body.runningTime) return refuse('InvalidRunningTime: Total answered time cannot be greater than running time')
    if (questions.some(q => server.rows[q.questionId] && (q.duration < server.rows[q.questionId].duration || (q.answerTime && q.answerTime < server.rows[q.questionId].answerTime))))
      return refuse('AnswerTimeIsInvalid')
    server.lastAnswerTime = body.lastAnswerTime
    server.runningTime = runningTime
    answered.forEach(q => {
      server.rows[q.questionId] = { duration: q.duration, answerTime: q.answerTime }
      saved[q.questionId] = q.selectedAnswers
    })
    return { data: { status: 1, data: null } }
  }
  let appStateListeners: ((state: string) => void)[] = []
  let netListeners: ((state: unknown) => void)[] = []
  let shown: Question[] = []
  const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })
  const renderScreen = (extra: Partial<Props> = {}, list: Question[] = three) => {
    const hook: { current?: Hook; setList: (list: Question[]) => void; setExam: (exam?: ExamSessionResponse) => void } = { setList: () => {}, setExam: () => {} }
    const Host = () => {
      const [questionList, setQuestionList] = useState(list)
      const [current, setCurrent] = useState<ExamSessionResponse | undefined>(extra.exam ?? exam)
      shown = questionList
      hook.setList = setQuestionList
      hook.setExam = setCurrent
      hook.current = useExamSolving({
        examCode: 'AB12C', questionList, updateQuestionList: setQuestionList, handleNextQuestion: jest.fn(),
        updateExamLastTimeAnswer: lastAnswerTime => setCurrent(prev => ({ ...prev, lastAnswerTime } as ExamSessionResponse)),
        ...extra, exam: current, examId: current?.id
      })
      return null
    }
    act(() => {
      mounted.push(create(createElement(Host)))
    })
    return hook
  }
  const tap = (hook: { current?: Hook }, questionId: number, answer = 2) =>
    act(async () => {
      hook.current?.updateQuestionAnswer({ questionId, answer })
      await jest.advanceTimersByTimeAsync(0)
    })
  const ids = (call: number) => mockAnswer.mock.calls[call][1].questions.map((q: any) => q.questionId)

  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(NOW)
    saved = {}
    refusals = []
    server = { lastAnswerTime: NOW - 30_000, runningTime: 0, startTime: NOW - 60_000, rows: {} }
    mockAnswer.mockReset()
    mockAnswer.mockImplementation(save)
    mockNextSendAt.mockImplementation(actualPolicy.nextSendAt)
    mockAutoResendDelay.mockImplementation(actualPolicy.autoResendDelay)
    appStateListeners = []
    netListeners = []
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, cb: (state: string) => void) => {
      appStateListeners.push(cb)
      return { remove: () => { appStateListeners = appStateListeners.filter(l => l !== cb) } }
    }) as any)
    jest.requireMock('@react-native-community/netinfo').addEventListener.mockImplementation((cb: (state: unknown) => void) => {
      netListeners.push(cb)
      return () => { netListeners = netListeners.filter(l => l !== cb) }
    })
  })
  afterEach(() => {
    mockServerClock = undefined
    jest.useRealTimers()
    ;(AppState.addEventListener as unknown as jest.SpyInstance).mockRestore()
  })

  describe('a full sheet that failed stays owed', () => {
    it.each([
      ['a network error', networkError()],
      ['502', httpError(502)],
      ['409', httpError(409)],
      ['429', httpError(429)]
    ])('a tap after a recovery send failed with %s sends the whole sheet', async (_, error) => {
      await AsyncStorage.setItem(KEY, JSON.stringify(restored))
      mockAnswer.mockRejectedValueOnce(error)
      const hook = renderScreen()
      await advance(0)
      expect(shown[0].selectedAnswers).toEqual([2])
      await advance(1500)
      await tap(hook, 2)
      await advance(5000)
      expect(refusals).toEqual([])
      expect(ids(1)).toEqual([1, 2, 3])
      expect(saved).toMatchObject({ 1: [2], 2: [2] })
      expect(await stored()).toBeNull()
    })

    it('after a delivered full sheet the next tap sends only its own question', async () => {
      // The resend after the 502 comes at 2 s: after the first tap, not at random before or after it.
      const random = jest.spyOn(Math, 'random').mockReturnValue(0.5)
      await AsyncStorage.setItem(KEY, JSON.stringify(restored))
      mockAnswer.mockRejectedValueOnce(httpError(502))
      const hook = renderScreen()
      await advance(1500)
      await tap(hook, 2)
      await advance(5000)
      await tap(hook, 3)
      await advance(5000)
      random.mockRestore()
      expect(refusals).toEqual([])
      expect(ids(2)).toEqual([3])
    })

    it.each([
      ['read before the tap is written', false, exam],
      ['read after the tap is on the screen', true, exam],
      ['a pop quiz', false, { ...exam, examType: ExamType.PopQuiz } as ExamSessionResponse],
      ['a pop quiz, read after the tap is on the screen', true, { ...exam, examType: ExamType.PopQuiz } as ExamSessionResponse]
    ])('a tap made before the backup is read keeps both answers (%s)', async (_, isLate, current) => {
      const raw = JSON.stringify(restored)
      await AsyncStorage.setItem(KEY, raw)
      let release: () => void = () => {}
      jest.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(raw) }))
      const hook = renderScreen({ exam: current })
      await act(async () => {
        hook.current?.updateQuestionAnswer({ questionId: 2, answer: 2 })
        if (isLate) await jest.advanceTimersByTimeAsync(0)
        release()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(shown.map(q => q.selectedAnswers)).toEqual([[2], [2], []])
      await advance(6000)
      expect(shown.map(q => q.selectedAnswers)).toEqual([[2], [2], []])
      expect(saved).toMatchObject({ 1: [2], 2: [2] })
      expect(await stored()).toBeNull()
    })
  })

  describe('the time of an answer after a recovered sheet', () => {
    // The server has question 3 (1637 ms); the backup adds question 1 (3177 ms, up to 4814); the app opens again at 6000.
    const START = NOW - 6000
    const q3 = { ...three[2], selectedAnswers: [1], duration: 1637, answerTime: START + 1637 } as Question
    const list = [three[0], three[1], q3]
    const sheet = { lastAnswerTime: START + 4814, runningTime: 4814, questions: [{ ...three[0], selectedAnswers: [2], duration: 3177, answerTime: START + 4814 }, three[1], q3] }
    const live = { ...exam, startTime: new Date(START).toISOString(), runningTime: 1637, lastAnswerTime: new Date(START + 1637).toISOString() } as ExamSessionResponse
    const late = { ...live, isLate: true, lateStatus: ExamStatus.InProgress, status: ExamStatus.Completed, startTime: new Date(START - 3_600_000).toISOString(), startTimeSession: new Date(START).toISOString() } as ExamSessionResponse
    const durations = (call: number) => mockAnswer.mock.calls[call][1].questions.map((q: any) => q.duration)
    beforeEach(async () => {
      server = { lastAnswerTime: START + 1637, runningTime: 1637, startTime: START, rows: { 3: { duration: 1637, answerTime: START + 1637 } } }
      await AsyncStorage.setItem(KEY, JSON.stringify(sheet))
    })

    it.each([['a live exam', live], ['a late attempt', late]])('is counted from the recovered sheet in %s', async (_, current) => {
      mockAnswer.mockRejectedValue(networkError())
      const hook = renderScreen({ exam: current }, list)
      await advance(5467)
      mockAnswer.mockClear()
      mockAnswer.mockImplementation(save)
      await tap(hook, 2)
      await advance(5000)
      expect(refusals).toEqual([])
      expect(durations(0)).toEqual([3177, 11467 - 4814, 1637])
      expect(mockAnswer.mock.calls[0][1].runningTime).toBe(11467)
      expect(saved).toMatchObject({ 1: [2], 2: [2] })
    })

    it('never goes back behind a later tap', async () => {
      const hook = renderScreen({ exam: live }, list)
      await advance(1000)
      await tap(hook, 2)
      await advance(5000)
      // The stored sheet is put on the screen again after the tap at 7000.
      const raw = JSON.stringify({ ...sheet, lastAnswerTime: NOW + 6000, questions: shown })
      await AsyncStorage.setItem(KEY, raw)
      await act(async () => {
        await hook.current?.handleRecoverExamAnswer(KEY, () => {}, true)
      })
      await advance(1000)
      await tap(hook, 1, 3)
      expect(shown[0].duration).toBe(3177 + (13000 - 7000))
    })

    it.each([
      ['another question', 2, [3177, 6100 - 4814, 1637]],
      ['the question of the backup', 1, [3177 + 6100 - 4814, 0, 1637]]
    ])('is counted once when %s is tapped before the backup is read', async (_, questionId, expected) => {
      let release: () => void = () => {}
      jest.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(JSON.stringify(sheet)) }))
      const hook = renderScreen({ exam: live }, list)
      await advance(100)
      await tap(hook, questionId as number, 3)
      await act(async () => {
        release()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(durations(0)).toEqual(expected)
      expect(mockAnswer.mock.calls[0][1].runningTime).toBe(6100)
      expect(refusals).toEqual([])
      expect(shown.map(q => q.duration)).toEqual(expected)
    })

    it('starts again after a restart', async () => {
      mockAnswer.mockRejectedValue(networkError())
      let setExam: (e: ExamSessionResponse) => void = () => {}
      const hook: { current?: Hook } = {}
      let setList: (l: Question[]) => void = () => {}
      const Host = () => {
        const [current, set] = useState(live)
        const [questionList, setQuestionList] = useState(list)
        setExam = set
        setList = setQuestionList
        shown = questionList
        hook.current = useExamSolving({ examCode: 'AB12C', examId: current.id, exam: current, questionList, updateQuestionList: setQuestionList, handleNextQuestion: jest.fn() })
        return null
      }
      act(() => { mounted.push(create(createElement(Host))) })
      await advance(1000)
      await act(async () => {
        await hook.current?.handleClearStorage()
        hook.current?.handleResetExamSolving()
        setList(three)
        setExam({ ...live, startTime: new Date(Date.now()).toISOString(), runningTime: 0, lastAnswerTime: undefined } as unknown as ExamSessionResponse)
      })
      await advance(2000)
      await tap(hook, 2)
      expect(shown[1].duration).toBe(2000)
    })
  })

  describe('resends without a tap', () => {
    it.each([
      ['502 within 3 s', httpError(502), 3000],
      ['a network error within 6 s', networkError(), 6000]
    ])('a recovery send that failed with %s goes out again', async (_, error, wait) => {
      await AsyncStorage.setItem(KEY, JSON.stringify(restored))
      mockAnswer.mockRejectedValueOnce(error)
      renderScreen()
      await advance(0)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      await advance(wait)
      expect(mockAnswer).toHaveBeenCalledTimes(2)
      expect(saved[1]).toEqual([2])
    })

    it('a network error is tried again for as long as the exam is on the screen, with no NetInfo change', async () => {
      mockAnswer.mockRejectedValue(networkError())
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(200_000)
      expect(mockAnswer.mock.calls.length).toBeGreaterThan(6)
      mockAnswer.mockImplementation(save)
      await advance(31_000)
      expect(saved[1]).toEqual([2])
      const sends = mockAnswer.mock.calls.length
      await advance(60_000)
      expect(mockAnswer).toHaveBeenCalledTimes(sends)
      expect(mockToast.error).not.toHaveBeenCalled()
    })

    it('network errors do not use up the resends of other failures', async () => {
      for (let i = 0; i < 4; i++) mockAnswer.mockRejectedValueOnce(networkError())
      mockAnswer.mockRejectedValueOnce(httpError(503))
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(120_000)
      expect(saved[1]).toEqual([2])
      expect(mockToast.error).not.toHaveBeenCalled()
    })

    it('a pop quiz is not sent again after a network error', async () => {
      mockAnswer.mockRejectedValueOnce(networkError())
      const hook = renderScreen({ exam: { ...exam, examType: ExamType.PopQuiz } as ExamSessionResponse })
      await advance(0)
      await tap(hook, 1)
      await advance(60_000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
    })

    it('coming back to the app sends the waiting answer', async () => {
      mockAnswer.mockRejectedValueOnce(networkError())
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(2500)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      await act(async () => {
        appStateListeners.forEach(l => l('active'))
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(mockAnswer).toHaveBeenCalledTimes(2)
      expect(saved[1]).toEqual([2])
    })

    it('coming back to the app sends nothing when every answer is saved', async () => {
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(5000)
      await act(async () => {
        appStateListeners.forEach(l => l('active'))
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(mockAnswer).toHaveBeenCalledTimes(1)
    })
  })

  describe('after a restart', () => {
    const restart = (hook: ReturnType<typeof renderScreen>) =>
      act(async () => {
        await hook.current?.handleClearStorage()
        hook.current?.handleResetExamSolving()
        hook.setList(three)
      })

    it('a waiting resend of the old sheet is dropped', async () => {
      mockAnswer.mockRejectedValueOnce(httpError(409))
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(2500)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      await restart(hook)
      await advance(60_000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['409', httpError(409)],
      ['a network error', networkError()],
      ['a refusal', { response: { status: 420, data: {} } }]
    ])('an old full send that then fails with %s is not resent, owed or shown', async (_, error) => {
      await AsyncStorage.setItem(KEY, JSON.stringify(restored))
      let fail: () => void = () => {}
      mockAnswer.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = () => reject(error) }))
      const hook = renderScreen()
      await advance(0)
      await restart(hook)
      await act(async () => {
        fail()
        await jest.advanceTimersByTimeAsync(0)
      })
      await advance(60_000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      expect(mockToast.error).not.toHaveBeenCalled()
      expect(shown.map(q => q.selectedAnswers)).toEqual([[], [], []])
      await tap(hook, 3)
      await advance(5000)
      expect(ids(1)).toEqual([3])
    })
  })

  describe('refused taps and recovery', () => {
    it.each([
      ['an answer', (hook: Hook) => hook.updateQuestionAnswer({ questionId: 2, answer: 2 })],
      ['a star', (hook: Hook) => hook.updateQuestionStar(2, true)],
      ['a confidence', (hook: Hook) => hook.updateQuestionConfidence(2, 1)]
    ])('%s refused while the clock is not known does not hold back the stored backup', async (_, act2) => {
      mockServerTime.synced = false
      await AsyncStorage.setItem(KEY, JSON.stringify(restored))
      mockAnswer.mockRejectedValueOnce(networkError())
      const hook = renderScreen()
      await advance(0)
      act(() => act2(hook.current!))
      await act(async () => {
        netListeners.forEach(l => l({ isConnected: false }))
        netListeners.forEach(l => l({ isConnected: true, isInternetReachable: true }))
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(mockAnswer).toHaveBeenCalledTimes(2)
      expect(saved[1]).toEqual([2])
    })

    it('a tap made while the recovery at open runs again stays on the screen', async () => {
      const raw = JSON.stringify(restored)
      await AsyncStorage.setItem(KEY, raw)
      mockAnswer.mockRejectedValueOnce(networkError())
      let setEnded: (fn: () => () => void) => void = () => {}
      const hook: { current?: Hook } = {}
      const Host = () => {
        const [questionList, setQuestionList] = useState(three)
        const [handleExamEnded, set] = useState<() => void>(() => () => {})
        setEnded = set
        shown = questionList
        hook.current = useExamSolving({ examCode: 'AB12C', examId: 5, exam, questionList, updateQuestionList: setQuestionList, handleNextQuestion: jest.fn(), handleExamEnded })
        return null
      }
      act(() => { mounted.push(create(createElement(Host))) })
      await advance(0)
      let release: () => void = () => {}
      jest.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(raw) }))
      act(() => setEnded(() => () => {}))
      await tap(hook, 2)
      await act(async () => {
        release()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(shown.map(q => q.selectedAnswers)).toEqual([[2], [2], []])
      await advance(6000)
      expect(saved).toMatchObject({ 1: [2], 2: [2] })
    })
  })

  describe('a choice the server dropped', () => {
    // Option 2 of question 1 is deleted: the server stores that question blank.
    const dropSave = async (code: string, body: any) => {
      await save(code, body)
      if (saved[1]?.includes(2)) saved[1] = []
      return { data: { status: 1, data: { questionsChanged: true, examQuestionIds: [1, 2, 3], questions: [1, 2, 3].map(id => ({ questionId: id, answers: (saved[id] ?? []).map(String) })) } } }
    }
    // The screen's reload: only when no answer waits (useExam reloadQuestionsOnce).
    const renderReloading = () => {
      const onQuestionsChanged = jest.fn(() => {
        if (hook.current?.hasPendingAnswers(new Date().toISOString())) return
        hook.setList(shown.map(q => ({ ...q, selectedAnswers: saved[q.id] ?? [] })))
      })
      const hook = renderScreen({ onQuestionsChanged })
      return { hook, onQuestionsChanged }
    }
    beforeEach(() => mockAnswer.mockImplementation(dropSave))

    it('reloads the questions once', async () => {
      const { hook, onQuestionsChanged } = renderReloading()
      await advance(0)
      await tap(hook, 1)
      await advance(5000)
      expect(onQuestionsChanged).toHaveBeenCalledTimes(1)
      expect(shown[0].selectedAnswers).toEqual([])
      await tap(hook, 2)
      await advance(5000)
      expect(onQuestionsChanged).toHaveBeenCalledTimes(1)
    })

    it('still leaves the screen when another question is tapped during the send', async () => {
      let release: () => void = () => {}
      mockAnswer.mockImplementationOnce(async (code: string, body: any) => {
        await new Promise<void>(resolve => { release = resolve })
        return dropSave(code, body)
      })
      const { hook } = renderReloading()
      await advance(0)
      await tap(hook, 1)
      await advance(2500)
      await tap(hook, 2)
      await act(async () => {
        release()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(shown[1].selectedAnswers).toEqual([2])
      await advance(5000)
      expect(shown.map(q => q.selectedAnswers)).toEqual([[], [2], []])
    })

    it('a newer choice made meanwhile stays', async () => {
      let release: () => void = () => {}
      mockAnswer.mockImplementationOnce(async (code: string, body: any) => {
        await new Promise<void>(resolve => { release = resolve })
        return dropSave(code, body)
      })
      const { hook } = renderReloading()
      await advance(0)
      await tap(hook, 1)
      await advance(2500)
      await tap(hook, 1, 3)
      await act(async () => {
        release()
        await jest.advanceTimersByTimeAsync(0)
      })
      await advance(5000)
      expect(shown[0].selectedAnswers).toEqual([3])
      expect(saved[1]).toEqual([3])
    })
  })

  describe('who owns the backup', () => {
    it('leaving gives it to the app flusher, coming back takes it again, unmounting releases it', async () => {
      const hook = renderScreen()
      await advance(0)
      expect(isBackupKeyActive(KEY)).toBe(true)
      let wasActiveAtSync: boolean | undefined
      mockTriggerSync.mockImplementationOnce(() => { wasActiveAtSync = isBackupKeyActive(KEY) })
      act(() => hook.current?.setScreenLeft(true))
      expect(isBackupKeyActive(KEY)).toBe(false)
      expect(mockTriggerSync).toHaveBeenCalledTimes(1)
      expect(wasActiveAtSync).toBe(false)
      act(() => hook.current?.setScreenLeft(false))
      act(() => hook.current?.setScreenLeft(false))
      expect(isBackupKeyActive(KEY)).toBe(true)
      act(() => mounted.splice(0).forEach(root => root.unmount()))
      expect(isBackupKeyActive(KEY)).toBe(false)
    })

    it('a screen that was left does not take the key of a new attempt', async () => {
      let setCode: (code: string) => void = () => {}
      const hook: { current?: Hook } = {}
      const Host = () => {
        const [code, set] = useState('AB12C')
        setCode = set
        hook.current = useExamSolving({ examCode: code, exam, questionList: three, handleNextQuestion: jest.fn() })
        return null
      }
      act(() => { mounted.push(create(createElement(Host))) })
      act(() => hook.current?.setScreenLeft(true))
      act(() => setCode('ZZ999'))
      expect(isBackupKeyActive('rc.1.ZZ999.7')).toBe(false)
      act(() => hook.current?.setScreenLeft(false))
      expect(isBackupKeyActive('rc.1.ZZ999.7')).toBe(true)
    })

    it('a tap and a restart wait for a run that holds the key', async () => {
      const hook = renderScreen()
      await advance(0)
      let release: () => void = () => {}
      const hold = () => withBackupKeyLock(KEY, () => new Promise<void>(resolve => { release = resolve }))
      void hold()
      await tap(hook, 1)
      expect(await stored()).toBeNull()
      await act(async () => {
        release()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(await stored()).not.toBeNull()
      void hold()
      await act(async () => {
        void hook.current?.handleClearStorage()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(await stored()).not.toBeNull()
      await act(async () => {
        release()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(await stored()).toBeNull()
    })
  })

  describe('a request that hangs', () => {
    let release: () => void = () => {}
    const startHangingSend = async () => {
      mockAnswer.mockImplementationOnce(async (code: string, body: any) => {
        await new Promise<void>(resolve => { release = resolve })
        return save(code, body)
      })
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      return hook
    }
    const settlesWithin = async <T,>(work: Promise<T> | undefined, ms: number) => {
      let result: { value: T } | undefined
      work?.then(value => { result = { value } })
      await advance(ms)
      return result
    }

    it('a flush ends within 3 s', async () => {
      const hook = await startHangingSend()
      expect(await settlesWithin(hook.current?.flushPendingAnswers(), 3000)).toBeDefined()
    })

    it('the flush before a finish ends within 8 s and says the answer is not saved', async () => {
      const hook = await startHangingSend()
      expect(await settlesWithin(hook.current?.flushAllAnswers(), 8000)).toEqual({ value: false })
    })

    it('the send still settles its backup when it ends after the bound, with no second send beside it', async () => {
      const hook = await startHangingSend()
      await settlesWithin(hook.current?.flushPendingAnswers(), 10_000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      expect(await stored()).not.toBeNull()
      await act(async () => {
        release()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(saved).toEqual({ 1: [2] })
      expect(await stored()).toBeNull()
      await advance(60_000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
    })
  })

  describe('a restored sheet and a tap beside it', () => {
    const HOUR = 3_600_000
    // Question 1 answered on a clock 1 hour ahead.
    const ahead = { ...restored, lastAnswerTime: NOW + HOUR, questions: [{ ...restored.questions[0], answerTime: NOW + HOUR }, three[1], three[2]] }
    const slowly = (ms: number) => async (code: string, body: any) => {
      await new Promise(resolve => setTimeout(resolve, ms))
      return save(code, body)
    }
    const leave = (hook: ReturnType<typeof renderScreen>) => act(async () => {
      hook.current?.setScreenLeft(true)
      hook.current?.flushPendingAnswers().catch(() => {})
      hook.current?.handleResetExamSolving()
      hook.setList([])
      await jest.advanceTimersByTimeAsync(0)
    })

    it('a tap during the corrected send of a backup from a clock that was ahead is sent too', async () => {
      await AsyncStorage.setItem(KEY, JSON.stringify(ahead))
      mockAnswer.mockImplementation(slowly(800))
      const hook = renderScreen()
      await advance(500)
      await tap(hook, 2)
      await advance(30_000)
      expect(saved).toEqual({ 1: [2], 2: [2] })
      expect(shown.map(q => q.selectedAnswers)).toEqual([[2], [2], []])
      expect(await stored()).toBeNull()
      expect(mockToast.error).not.toHaveBeenCalled()
    })

    it('a tap before that backup is read is kept too', async () => {
      await AsyncStorage.setItem(KEY, JSON.stringify(ahead))
      const hook = renderScreen()
      await tap(hook, 2)
      await advance(30_000)
      expect(saved).toEqual({ 1: [2], 2: [2] })
      expect(shown.map(q => q.selectedAnswers)).toEqual([[2], [2], []])
      expect(await stored()).toBeNull()
    })

    it('a tap that replaces the queued restored sheet carries that sheet', async () => {
      await AsyncStorage.setItem(KEY, JSON.stringify(restored))
      mockAnswer.mockImplementationOnce(() => new Promise((_, reject) => setTimeout(() => reject({ code: 'ECONNABORTED', message: 'timeout' }), 15_000)))
      const hook = renderScreen()
      await advance(1000)
      await leave(hook)
      await act(async () => {
        hook.current?.setScreenLeft(false)
        hook.setList(three)
        await jest.advanceTimersByTimeAsync(0)
      })
      const done = jest.fn()
      await act(async () => {
        void hook.current?.handleRecoverExamAnswer(KEY, done, true, true)
        await jest.advanceTimersByTimeAsync(0)
      })
      await tap(hook, 2)
      await advance(10_000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      expect(done).not.toHaveBeenCalled()
      await advance(20_000)
      expect(saved).toMatchObject({ 1: [2], 2: [2] })
      // What waited for the replaced send runs after the one that took its place.
      expect(done).toHaveBeenCalledTimes(1)
      expect(await stored()).toBeNull()
      await tap(hook, 3)
      await advance(6000)
      expect(ids(mockAnswer.mock.calls.length - 1)).toEqual([3])
    })

    // Refuses every sheet that holds question 1.
    const refuseFirst = (ms: number) => async (code: string, body: any) => {
      await new Promise(resolve => setTimeout(resolve, ms))
      if (body.questions.some((q: any) => q.questionId === 1 && q.selectedAnswers?.length)) return { data: { status: 0, message: 'InvalidRequest: AnswerTimeIsInvalid' } }
      return save(code, body)
    }

    it('a restored sheet refused while a newer tap waits: the tap is saved, the sheet goes back and is shown as refused', async () => {
      await AsyncStorage.setItem(KEY, JSON.stringify(restored))
      mockAnswer.mockImplementation(refuseFirst(2000))
      const hook = renderScreen()
      await advance(500)
      await tap(hook, 2)
      await advance(20_000)
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      expect(shown.map(q => q.selectedAnswers)).toEqual([[], [2], []])
      expect(saved).toEqual({ 2: [2] })
      // The refused sheet, the sheet with the tap, the tap alone.
      expect(mockAnswer).toHaveBeenCalledTimes(3)
      expect(await stored()).toBeNull()
      await tap(hook, 3)
      await advance(10_000)
      expect(ids(3)).toEqual([3])
    })

    const refuse = (message: string) => ({ data: { status: 0, message: `InvalidRequest: ${message}` } })

    it('answers tapped while a question is refused for good are saved without it', async () => {
      mockAnswer.mockImplementation(refuseFirst(2000))
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(3000)
      await tap(hook, 2)
      await tap(hook, 3)
      await advance(30_000)
      expect(mockAnswer.mock.calls.map((_: unknown, i: number) => ids(i))).toEqual([[1], [1, 2, 3], [2, 3]])
      expect(saved).toEqual({ 2: [2], 3: [2] })
      expect(shown.map(q => q.selectedAnswers)).toEqual([[], [2], [2]])
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      expect(await stored()).toBeNull()
    })

    it('a question refused only for its old time is saved with the next answer', async () => {
      mockAnswer.mockImplementationOnce(async () => {
        await new Promise(resolve => setTimeout(resolve, 2000))
        return refuse('LastAnswerTimeMustBeGreaterThanOldLastAnswerTime')
      })
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(3000)
      await tap(hook, 2)
      await advance(30_000)
      expect(mockAnswer).toHaveBeenCalledTimes(2)
      expect(saved).toEqual({ 1: [2], 2: [2] })
      expect(mockToast.error).not.toHaveBeenCalled()
    })

    it('newer answers refused too go back after that one retry', async () => {
      mockAnswer.mockImplementation(async () => {
        await new Promise(resolve => setTimeout(resolve, 2000))
        return refuse('QuestionDurationIsInvalid')
      })
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(3000)
      await tap(hook, 2)
      await advance(60_000)
      expect(mockAnswer).toHaveBeenCalledTimes(3)
      expect(shown.map(q => q.selectedAnswers)).toEqual([[], [], []])
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      // Nothing is left of the refusal: the next refused answer is sent once.
      await tap(hook, 3)
      await advance(60_000)
      expect(mockAnswer).toHaveBeenCalledTimes(4)
    })

    it('the same when the newer answers wait in a send with a callback', async () => {
      mockAnswer.mockImplementation(refuseFirst(2000))
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(3000)
      await tap(hook, 2)
      const done = jest.fn()
      act(() => void hook.current?.handleRecoverExamAnswer(KEY, done, true))
      await advance(30_000)
      expect(saved).toEqual({ 2: [2] })
      expect(shown.map(q => q.selectedAnswers)).toEqual([[], [2], []])
      expect(done).toHaveBeenCalledTimes(1)
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      expect(mockAnswer).toHaveBeenCalledTimes(3)
      expect(await stored()).toBeNull()
    })

    it('a refusal that arrives while the next tap is being written is shown by that tap', async () => {
      mockAnswer.mockImplementation(refuseFirst(2000))
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(3000)
      let release: () => void = () => {}
      void withBackupKeyLock(KEY, () => new Promise<void>(resolve => { release = resolve }))
      await tap(hook, 2)
      await advance(2000)
      await act(async () => {
        release()
        await jest.advanceTimersByTimeAsync(0)
      })
      await advance(20_000)
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      expect(shown.map(q => q.selectedAnswers)).toEqual([[], [2], []])
      expect(saved).toEqual({ 2: [2] })
    })

    const online = () => act(async () => {
      netListeners.forEach(l => l({ isConnected: false }))
      netListeners.forEach(l => l({ isConnected: true, isInternetReachable: true }))
      await jest.advanceTimersByTimeAsync(0)
    })
    const offlineTap = async (hook: ReturnType<typeof renderScreen>) => {
      await advance(0)
      mockAnswer.mockRejectedValue(networkError())
      await tap(hook, 1)
      await advance(4000)
    }

    it('a reconnect sends after its own short wait, a hand-in during it at once', async () => {
      const hook = renderScreen({ isProgressing: true })
      await offlineTap(hook)
      mockAnswer.mockImplementation(save)
      mockAnswer.mockClear()
      mockReconnectDelay.mockReturnValueOnce(2000)
      await online()
      await advance(900)
      expect(mockAnswer).not.toHaveBeenCalled()
      act(() => void hook.current?.flushAllAnswers())
      await advance(0)
      expect(saved).toEqual({ 1: [2] })
      await advance(5000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
    })

    it('leaving during the wait after a reconnect leaves the answers to the app', async () => {
      const hook = renderScreen({ isProgressing: true })
      await offlineTap(hook)
      mockAnswer.mockClear()
      mockReconnectDelay.mockReturnValueOnce(2000)
      await online()
      act(() => hook.current?.setScreenLeft(true))
      await advance(5000)
      expect(mockAnswer).not.toHaveBeenCalled()
      expect(await stored()).not.toBeNull()
    })

    it.each([[403, 4], [503, 6]])('an answer answered with %i: sent %i times in 65 s, kept, shown once, sent again with the next tap', async (status, sends) => {
      mockAnswer.mockRejectedValue(httpError(status))
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(80_000)
      expect(mockAnswer).toHaveBeenCalledTimes(sends)
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      expect((await stored()).rejected).toBeFalsy()
      expect(shown.map(q => q.selectedAnswers)).toEqual([[2], [], []])
      mockAnswer.mockImplementation(save)
      await tap(hook, 2)
      await advance(10_000)
      expect(saved).toEqual({ 1: [2], 2: [2] })
    })

    it('a pop quiz: a backup of the attempt before a missed restart is not merged into the new one', async () => {
      const popQuiz = { ...exam, examType: ExamType.PopQuiz, studentExamSessionId: 9999, lastAnswerTime: undefined } as unknown as ExamSessionResponse
      server = { ...server, lastAnswerTime: 0 }
      const raw = JSON.stringify({ ...restored, studentExamSessionId: 3616 })
      await AsyncStorage.setItem(KEY, raw)
      let release: () => void = () => {}
      jest.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(raw) }))
      const hook = renderScreen({ exam: popQuiz })
      await act(async () => {
        void hook.current?.updateQuestionAnswer({ questionId: 2, answer: 2 })
        release()
        await jest.advanceTimersByTimeAsync(0)
      })
      await advance(20_000)
      expect(saved).toEqual({ 2: [2] })
    })

    it('a tap while the screen joins the restarted exam is dropped, one after a failed join counts', async () => {
      const hook = renderScreen()
      await advance(0)
      act(() => hook.current?.setRejoining(true))
      await tap(hook, 1)
      await advance(10_000)
      expect(mockAnswer).not.toHaveBeenCalled()
      expect(await stored()).toBeNull()
      act(() => hook.current?.setRejoining(false))
      await tap(hook, 1)
      await advance(10_000)
      expect(saved).toEqual({ 1: [2] })
    })

    it.each([['a reconnect', true], ['its own resend', false]])('an offline answer refused after %s goes back, with one message and one reload', async (_, isReconnect) => {
      const onAnswersRefused = jest.fn()
      const hook = renderScreen({ isProgressing: true, onAnswersRefused })
      await offlineTap(hook)
      // Another device answered later.
      server.lastAnswerTime = Date.now() - 500
      mockAnswer.mockImplementation(save)
      if (isReconnect) await online()
      await advance(60_000)
      expect(refusals).toEqual(['LastAnswerTimeMustBeGreaterThanOldLastAnswerTime'])
      expect(shown.map(q => q.selectedAnswers)).toEqual([[], [], []])
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      expect(onAnswersRefused).toHaveBeenCalledTimes(1)
    })

    it.each([['status 0', false], ['HTTP 420', true]])('a reconnect and a return to the app together: the answer refused with %s is shown once and reloads once', async (_, is420) => {
      const onAnswersRefused = jest.fn()
      const hook = renderScreen({ isProgressing: true, onAnswersRefused })
      await offlineTap(hook)
      server.lastAnswerTime = Date.now() - 500
      mockAnswer.mockImplementation(async (code: string, body: any) => {
        const reply = await slowly(800)(code, body)
        if (is420) throw { response: { status: 420, data: { title: 'Answer is not valid' } } }
        return reply
      })
      await online()
      act(() => void hook.current?.handleRecoverExamAnswer(KEY, () => {}, true, true))
      await advance(60_000)
      expect(refusals.length).toBe(2)
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      expect(onAnswersRefused).toHaveBeenCalledTimes(1)
      expect(shown.map(q => q.selectedAnswers)).toEqual([[], [], []])
    })

    it('an offline answer refused with 420 after a reconnect goes back, with one message and one reload', async () => {
      const onAnswersRefused = jest.fn()
      const hook = renderScreen({ isProgressing: true, onAnswersRefused })
      await offlineTap(hook)
      mockAnswer.mockRejectedValue({ response: { status: 420, data: { title: 'Answer is not valid' } } })
      await online()
      await advance(60_000)
      expect(shown.map(q => q.selectedAnswers)).toEqual([[], [], []])
      expect(mockToast.error.mock.calls).toEqual([['Answer is not valid']])
      expect(onAnswersRefused).toHaveBeenCalledTimes(1)
    })

    it('a good answer refused together with another one stays when the send waiting behind saves it', async () => {
      const hook = renderScreen()
      await advance(0)
      mockAnswer.mockImplementation(async (code: string, body: any) => {
        await new Promise(resolve => setTimeout(resolve, 2000))
        if (body.questions.some((q: any) => q.selectedAnswers?.includes(4))) throw { response: { status: 420, data: { title: 'Answer is not valid' } } }
        return save(code, body)
      })
      await tap(hook, 1, 4)
      await tap(hook, 3)
      act(() => void hook.current?.flushPendingAnswers())
      await advance(500)
      await tap(hook, 1, 1)
      act(() => void hook.current?.handleRecoverExamAnswer(KEY, () => {}, true))
      await advance(60_000)
      expect(saved).toEqual({ 1: [1], 3: [2] })
      expect(shown.map(q => q.selectedAnswers)).toEqual([[1], [], [2]])
      expect(mockToast.error).toHaveBeenCalledTimes(1)
    })

    it('a newer answer refused after a refusal already shown has its own message', async () => {
      mockAnswer.mockImplementation(async (code: string, body: any) => {
        await new Promise(resolve => setTimeout(resolve, 2000))
        return [1, 2].some(id => body.questions.some((q: any) => q.questionId === id && q.selectedAnswers?.length)) ? refuse('QuestionAnswerIsInvalid') : save(code, body)
      })
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(3000)
      await tap(hook, 2)
      act(() => void hook.current?.handleRecoverExamAnswer(KEY, () => {}, true))
      await advance(1500)
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      await advance(60_000)
      expect(shown.map(q => q.selectedAnswers)).toEqual([[], [], []])
      expect(mockToast.error).toHaveBeenCalledTimes(2)
    })

    it('an old server whose questions the teacher changed: an offline answer is kept on the new questions after a reconnect', async () => {
      const next = [three[0], three[1], { ...question, id: 4 }] as Question[]
      const reloadKeepingAnswers = jest.fn(async (keep: (questions: Question[]) => Question[] | undefined) => {
        const list = keep(next)
        if (list) hook.setList(list)
        return !!list
      })
      const hook = renderScreen({ isProgressing: true, reloadKeepingAnswers })
      await offlineTap(hook)
      mockAnswer.mockImplementation(async (code: string, body: any) =>
        body.questions.map((q: any) => q.questionId).join() === '1,2,4' ? save(code, body) : refuse('QuestionIdsDoNotMatch'))
      await online()
      await advance(60_000)
      expect(reloadKeepingAnswers).toHaveBeenCalledTimes(1)
      expect(saved).toEqual({ 1: [2] })
      expect(shown.map(q => [q.id, q.selectedAnswers])).toEqual([[1, [2]], [2, []], [4, []]])
      expect(mockToast.error).not.toHaveBeenCalled()
    })

    it.each([['status 0', false], ['HTTP 420', true]])('an answer refused with %s during a hand-in goes back, with one message', async (_, is420) => {
      mockAnswer.mockImplementation(async () => {
        await new Promise(resolve => setTimeout(resolve, 3600))
        if (is420) throw { response: { status: 420, data: { title: 'Answer is not valid' } } }
        return refuse('QuestionAnswerIsInvalid')
      })
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      act(() => void hook.current?.flushAllAnswers())
      await advance(60_000)
      expect(mockAnswer).toHaveBeenCalledTimes(2)
      expect(shown.map(q => q.selectedAnswers)).toEqual([[], [], []])
      expect(mockToast.error).toHaveBeenCalledTimes(1)
    })

    it('a refused resend stays quiet while the student hands in', async () => {
      const onAnswersRefused = jest.fn()
      const hook = renderScreen({ onAnswersRefused })
      await offlineTap(hook)
      server.lastAnswerTime = Date.now() - 500
      mockAnswer.mockImplementation(save)
      act(() => void hook.current?.flushAllAnswers())
      await advance(20_000)
      expect(refusals.length).toBe(1)
      expect(mockToast.error).not.toHaveBeenCalled()
      expect(onAnswersRefused).not.toHaveBeenCalled()
    })

    it('an answer tapped while an offline one is refused after a reconnect is saved', async () => {
      const hook = renderScreen({ isProgressing: true })
      await offlineTap(hook)
      mockAnswer.mockImplementation(refuseFirst(2000))
      await online()
      await advance(500)
      await tap(hook, 2)
      await advance(60_000)
      expect(saved).toEqual({ 2: [2] })
      expect(shown.map(q => q.selectedAnswers)).toEqual([[], [2], []])
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      expect(await stored()).toBeNull()
      await tap(hook, 3)
      await advance(60_000)
      expect(saved).toEqual({ 2: [2], 3: [2] })
      expect(mockToast.error).toHaveBeenCalledTimes(1)
    })

    it('a refusal left to the next answer is shown also when time-up sends that answer', async () => {
      mockAnswer.mockImplementation(refuseFirst(2000))
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(3000)
      await tap(hook, 2)
      await advance(1200)
      act(() => void hook.current?.handleRecoverExamAnswer(KEY, () => {}, true))
      await advance(60_000)
      expect(saved).toEqual({ 2: [2] })
      expect(shown.map(q => q.selectedAnswers)).toEqual([[], [2], []])
      expect(mockToast.error).toHaveBeenCalledTimes(1)
    })

    it('a tap during the send of a backup from a clock 30 s ahead is saved', async () => {
      const at = NOW + 30_000
      await AsyncStorage.setItem(KEY, JSON.stringify({ ...restored, lastAnswerTime: at, questions: [{ ...restored.questions[0], answerTime: at }, three[1], three[2]] }))
      mockAnswer.mockImplementation(slowly(800))
      const hook = renderScreen()
      await advance(300)
      await tap(hook, 2)
      await advance(60_000)
      expect(refusals).toEqual([])
      expect(saved).toEqual({ 1: [2], 2: [2] })
      expect(await stored()).toBeNull()
    })

    it('a clock 30 s ahead corrected during a send: the next tap is saved', async () => {
      mockAnswer.mockImplementation(slowly(800))
      const hook = renderScreen()
      await advance(0)
      mockServerClock = NOW + 30_000
      await tap(hook, 1)
      await advance(2300)
      mockServerClock = undefined
      await tap(hook, 2)
      await advance(60_000)
      expect(refusals).toEqual([])
      expect(saved).toEqual({ 1: [2], 2: [2] })
      expect(await stored()).toBeNull()
    })

    describe('reopened after a visit whose answer was not sent', () => {
      // Holds the first read of the backup until release.
      const reopen = async (during: (hook: ReturnType<typeof renderScreen>) => Promise<void> | void) => {
        mockAnswer.mockRejectedValue(networkError())
        const hook = renderScreen()
        await advance(0)
        await tap(hook, 1)
        await advance(4000)
        await leave(hook)
        await advance(1000)
        mockAnswer.mockImplementation(save)
        const raw = await AsyncStorage.getItem(KEY)
        let release: () => void = () => {}
        jest.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(raw) }))
        await act(async () => {
          hook.current?.setScreenLeft(false)
          hook.setList(three)
          await jest.advanceTimersByTimeAsync(0)
        })
        act(() => void hook.current?.handleRecoverExamAnswer(KEY, () => {}, true, true))
        await act(async () => {
          hook.current?.updateQuestionAnswer({ questionId: 2, answer: 2 })
          release()
          await during(hook)
          await jest.advanceTimersByTimeAsync(0)
        })
        await advance(30_000)
      }

      it('a tap before the backup is read does not blank the restored answer', async () => {
        await reopen(() => {})
        expect(saved).toEqual({ 1: [2], 2: [2] })
        expect(shown.map(q => q.selectedAnswers)).toEqual([[2], [2], []])
        expect(refusals).toEqual([])
        expect(await stored()).toBeNull()
      })

      it('a second tap during the merge write is kept too', async () => {
        const merges = jest.spyOn(AsyncStorage, 'setItem')
        await reopen(async hook => {
          // Let the read and the merge go as far as its write.
          const writes = merges.mock.calls.length
          for (let i = 0; i < 50 && merges.mock.calls.length < writes + 2; i++) await Promise.resolve()
          hook.current?.updateQuestionAnswer({ questionId: 3, answer: 4 })
        })
        expect(saved).toEqual({ 1: [2], 2: [2], 3: [4] })
        expect(shown.map(q => q.selectedAnswers)).toEqual([[2], [2], [4]])
        expect(await stored()).toBeNull()
      })
    })
  })

  describe('a server that is slow or down for minutes', () => {
    const timeout = () => Object.assign(new Error('timeout of 15000ms exceeded'), { code: 'ECONNABORTED' })
    const failFor = (ms: number, error: () => unknown, wait = 0) => {
      const until = Date.now() + ms
      mockAnswer.mockImplementation(async (code: string, body: any) => {
        if (Date.now() >= until) return save(code, body)
        await new Promise(resolve => setTimeout(resolve, wait))
        throw error()
      })
    }

    it('a restored sheet that times out for 2 minutes is saved without a tap once the server works', async () => {
      await AsyncStorage.setItem(KEY, JSON.stringify(restored))
      failFor(120_000, timeout, 15_000)
      renderScreen()
      await advance(120_000)
      expect(saved).toEqual({})
      await advance(60_000)
      expect(saved).toEqual({ 1: [2] })
      expect(await stored()).toBeNull()
    })

    it.each([['a restored sheet', true], ['a tap', false]])('%s refused with 502 for 10 minutes is shown once and saved without a tap', async (_, isRestored) => {
      if (isRestored) await AsyncStorage.setItem(KEY, JSON.stringify(restored))
      failFor(600_000, () => httpError(502))
      const hook = renderScreen()
      if (!isRestored) await tap(hook, 1)
      await advance(600_000)
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      // Three quick resends, then one every 30 s.
      expect(mockAnswer.mock.calls.length).toBeLessThan(25)
      await advance(60_000)
      expect(saved).toEqual({ 1: [2] })
      expect(mockToast.error).toHaveBeenCalledTimes(1)
    })

    it('a restored sheet refused with 429 is sent again, not at once', async () => {
      await AsyncStorage.setItem(KEY, JSON.stringify(restored))
      failFor(40_000, () => httpError(429))
      renderScreen()
      await advance(29_000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      await advance(60_000)
      expect(saved).toEqual({ 1: [2] })
    })

    it('a tap refused as paused while the screen shows the exam running is sent again', async () => {
      failFor(20_000, () => ({ response: { status: 423, data: { errorKey: 'ExamHasPaused' } } }))
      const hook = renderScreen()
      await tap(hook, 1)
      await advance(60_000)
      expect(saved).toEqual({ 1: [2] })
      expect(mockToast.error).toHaveBeenCalledTimes(1)
    })

    it('a failure is shown although a quiet send waits behind it', async () => {
      const hook = renderScreen()
      mockAnswer.mockImplementation(async () => {
        await new Promise(resolve => setTimeout(resolve, 1000))
        throw httpError(502)
      })
      await advance(0)
      await tap(hook, 1)
      await advance(4500)
      act(() => void hook.current?.handleRecoverExamAnswer(KEY, () => {}, true, true))
      await advance(40_000)
      expect(mockToast.error).toHaveBeenCalledTimes(1)
    })

    it('a time check that hangs holds the next answer back for 5 s at most', async () => {
      mockServerTime.resync.mockImplementationOnce(() => new Promise(() => {}))
      mockAnswer.mockResolvedValueOnce({ data: { status: 0, message: 'InvalidRequest: LastAnswerTimeInFuture' } })
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(4000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      await tap(hook, 2)
      await advance(5100)
      expect(saved).toEqual({ 1: [2], 2: [2] })
    })
  })

  describe('a restart', () => {
    const restart = async (hook: ReturnType<typeof renderScreen>) => {
      server = { ...server, lastAnswerTime: 0, startTime: 0, rows: {} }
      await act(async () => {
        await hook.current?.handleClearStorage()
        hook.current?.handleResetExamSolving()
        hook.setList(three)
        await jest.advanceTimersByTimeAsync(0)
      })
    }

    it('during the time check of a refused send: nothing more is sent', async () => {
      let release: () => void = () => {}
      mockServerTime.resync.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve }))
      mockAnswer.mockResolvedValueOnce({ data: { status: 0, message: 'InvalidRequest: LastAnswerTimeInFuture' } })
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(4000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      await restart(hook)
      await act(async () => {
        release()
        await jest.advanceTimersByTimeAsync(0)
      })
      await advance(10_000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      expect(mockToast.error).not.toHaveBeenCalled()
      await tap(hook, 2)
      await advance(5000)
      expect(saved).toEqual({ 2: [2] })
      expect(ids(1)).toEqual([2])
    })

    it('a queued send and a tap still being written are dropped', async () => {
      let release: () => void = () => {}
      mockAnswer.mockImplementationOnce(() => new Promise((_, reject) => { release = () => reject(networkError()) }))
      const hook = renderScreen()
      await advance(0)
      await tap(hook, 1)
      await advance(4000)
      await tap(hook, 2)
      await advance(5000)
      act(() => void hook.current?.updateQuestionAnswer({ questionId: 3, answer: 2 }))
      await restart(hook)
      await act(async () => {
        release()
        await jest.advanceTimersByTimeAsync(0)
      })
      await advance(60_000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      expect(saved).toEqual({})
      expect(shown.map(q => q.selectedAnswers)).toEqual([[], [], []])
      expect(await stored()).toBeNull()
    })

    // The teacher restarted, the event was missed: the next load gives a new attempt under the same backup key.
    describe('whose event was missed', () => {
      const newAttempt = { ...exam, studentExamSessionId: 4000, runningTime: 0, startTime: new Date(NOW - 60_000).toISOString(), lastAnswerTime: undefined } as unknown as ExamSessionResponse
      const loadNew = async (hook: ReturnType<typeof renderScreen>) => {
        server = { ...server, lastAnswerTime: 0, rows: {} }
        mockAnswer.mockClear()
        mockAnswer.mockImplementation(save)
        await act(async () => {
          hook.setList(three)
          hook.setExam(newAttempt)
          await jest.advanceTimersByTimeAsync(0)
        })
      }

      it.each([
        ['a waiting tap', async (hook: ReturnType<typeof renderScreen>) => { await tap(hook, 1) }],
        ['a failed answer waiting for its resend', async (hook: ReturnType<typeof renderScreen>) => {
          mockAnswer.mockRejectedValue(networkError())
          await tap(hook, 1)
          await advance(4500)
        }]
      ])('%s is not sent into the new attempt', async (_, prepare) => {
        const hook = renderScreen()
        await advance(0)
        await prepare(hook)
        await loadNew(hook)
        await advance(60_000)
        expect(mockAnswer).not.toHaveBeenCalled()
        expect(shown.map(q => q.selectedAnswers)).toEqual([[], [], []])
        await tap(hook, 2)
        await advance(5000)
        expect(saved).toEqual({ 2: [2] })
        expect(ids(0)).toEqual([2])
        expect(await stored()).toBeNull()
      })

      it('a queued send and an owed sheet are not sent into it', async () => {
        await AsyncStorage.setItem(KEY, JSON.stringify(restored))
        let fail: () => void = () => {}
        mockAnswer.mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(networkError()) }))
        const hook = renderScreen()
        await advance(0)
        await tap(hook, 2)
        await advance(6000)
        await loadNew(hook)
        await act(async () => {
          fail()
          await jest.advanceTimersByTimeAsync(0)
        })
        await advance(60_000)
        expect(mockAnswer).not.toHaveBeenCalled()
        await tap(hook, 3)
        await advance(5000)
        expect(ids(0)).toEqual([3])
        expect(saved).toEqual({ 3: [2] })
      })

      it('the old backup is dropped after a leave, also when a tap comes before it is read', async () => {
        const hook = renderScreen()
        mockAnswer.mockRejectedValue(networkError())
        await advance(0)
        await tap(hook, 1)
        await advance(4500)
        await act(async () => {
          hook.current?.setScreenLeft(true)
          hook.current?.handleResetExamSolving()
          hook.setList([])
          hook.setExam(undefined)
          await jest.advanceTimersByTimeAsync(0)
        })
        expect(await stored()).not.toBeNull()
        const raw = await AsyncStorage.getItem(KEY)
        let release: () => void = () => {}
        jest.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(raw) }))
        act(() => hook.current?.setScreenLeft(false))
        await loadNew(hook)
        await tap(hook, 2)
        await act(async () => {
          release()
          await jest.advanceTimersByTimeAsync(0)
        })
        await advance(60_000)
        expect(saved).toEqual({ 2: [2] })
        expect(ids(0)).toEqual([2])
        expect(shown.map(q => q.selectedAnswers)).toEqual([[], [2], []])
        expect(await stored()).toBeNull()
      })
    })
  })

  it('back in the app with an unsaved answer and auto-next on, the question stays', async () => {
    const handleNextQuestion = jest.fn()
    mockAnswer.mockRejectedValue(networkError())
    const hook = renderScreen({ handleNextQuestion, isProgressing: true })
    await advance(0)
    await tap(hook, 1)
    await advance(4500)
    mockAppState.isAutoNextQuestion = true
    await act(async () => { hook.setList([...shown]) })
    handleNextQuestion.mockClear()
    mockAnswer.mockImplementation(save)
    await act(async () => {
      appStateListeners.forEach(listener => listener('active'))
      await jest.advanceTimersByTimeAsync(0)
    })
    await advance(1000)
    expect(saved).toEqual({ 1: [2] })
    expect(handleNextQuestion).not.toHaveBeenCalled()
  })

  it.each([['waits for its timer', 500, 1], ['is on its way', 3000, 1], ['is queued behind another', 3000, 2]])('leaving while an answer %s sends it once', async (_, wait, taps) => {
    // The app flusher, as far as it matters here: every backup no screen owns, one send per key at a time.
    mockTriggerSync.mockImplementation(async () => {
      await AsyncStorage.getAllKeys()
      if (isBackupKeyActive(KEY)) return
      await runBackupFlight(KEY, async () => {
        const raw = await AsyncStorage.getItem(KEY)
        if (!raw) return 'delivered'
        const sheet = JSON.parse(raw)
        await mockAnswer('AB12C', { ...sheet, questions: sheet.questions.map(({ id, ...q }: any) => ({ ...q, questionId: id })) })
        await AsyncStorage.removeItem(KEY)
        return 'delivered'
      })
    })
    mockAnswer.mockImplementation(async (code: string, body: any) => {
      await new Promise(resolve => setTimeout(resolve, 2000))
      return save(code, body)
    })
    const hook = renderScreen()
    await advance(0)
    await tap(hook, 1)
    await advance(wait)
    if (taps === 2) await tap(hook, 2)
    await act(async () => {
      hook.current?.setScreenLeft(true)
      hook.current?.flushPendingAnswers().catch(() => {})
      hook.current?.handleResetExamSolving()
      mockTriggerSync()
      await jest.advanceTimersByTimeAsync(0)
    })
    await advance(20_000)
    mockTriggerSync.mockReset()
    expect(mockAnswer).toHaveBeenCalledTimes(taps)
    expect(refusals).toEqual([])
    expect(saved).toEqual(taps === 2 ? { 1: [2], 2: [2] } : { 1: [2] })
    expect(await stored()).toBeNull()
  })

  describe('taps made while the backup of the one before is written', () => {
    const multiple = { ...question, questionAnswerType: QuestionAnswerType.MultipleChoice, answerCount: 5 } as Question

    it('both choices of a multiple choice question are kept, shown and sent', async () => {
      const hook = renderScreen({}, [multiple, three[1]])
      await advance(0)
      await act(async () => {
        hook.current?.updateQuestionAnswer({ questionId: 1, answer: 1 })
        hook.current?.updateQuestionAnswer({ questionId: 1, answer: 3 })
        hook.current?.updateQuestionAnswer({ questionId: 2, answer: 2 })
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(shown.map(q => q.selectedAnswers)).toEqual([[1, 3], [2]])
      await advance(6000)
      expect(saved).toEqual({ 1: [1, 3], 2: [2] })
    })

    it('a restart in between starts from the new sheet', async () => {
      const hook = renderScreen({}, [multiple, three[1]])
      await advance(0)
      let release: () => void = () => {}
      void withBackupKeyLock(KEY, () => new Promise<void>(resolve => { release = resolve }))
      await tap(hook, 1, 1)
      act(() => {
        hook.current?.handleResetExamSolving()
        hook.setList([multiple, three[1]])
      })
      await act(async () => {
        hook.current?.updateQuestionAnswer({ questionId: 1, answer: 4 })
        release()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(shown[0].selectedAnswers).toEqual([4])
    })

    it('a tap resolves once the list shows it, a refused one gives nothing to wait for', async () => {
      const hook = renderScreen()
      await advance(0)
      let seen: number[] | undefined
      await act(async () => {
        await hook.current?.updateQuestionAnswer({ questionId: 1, answer: 2 })
      })
      seen = shown[0].selectedAnswers
      expect(seen).toEqual([2])
      mockServerTime.synced = false
      act(() => hook.setList([...shown]))
      let refused: unknown
      act(() => { refused = hook.current?.updateQuestionAnswer({ questionId: 1, answer: 3 }) })
      expect(refused).toBeUndefined()
    })
  })

  describe('a device clock that was ahead', () => {
    const HOUR = 3_600_000
    const correctClock = () => { mockServerClock = undefined }
    beforeEach(() => {
      mockServerTime.resync.mockImplementation(async () => correctClock())
    })
    afterEach(() => {
      mockServerTime.resync.mockImplementation(() => Promise.resolve())
    })

    it('a tap after the correction is stamped by the right clock, and both answers are saved', async () => {
      const hook = renderScreen()
      await advance(0)
      mockServerClock = NOW + HOUR
      await tap(hook, 1)
      correctClock()
      await tap(hook, 2)
      await advance(6000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
      expect(mockAnswer.mock.calls[0][1].lastAnswerTime).toBeLessThanOrEqual(NOW + 5000)
      expect(saved).toEqual({ 1: [2], 2: [2] })
      expect(await stored()).toBeNull()
    })

    it('an answer still waiting to be sent when the clock is corrected is saved, not rolled back', async () => {
      const hook = renderScreen()
      await advance(0)
      mockServerClock = NOW + HOUR
      await tap(hook, 1)
      correctClock()
      await advance(6000)
      expect(saved).toEqual({ 1: [2] })
      expect(shown[0].selectedAnswers).toEqual([2])
      expect(mockToast.error).not.toHaveBeenCalled()
      expect(await stored()).toBeNull()
    })

    it('one refusal asks for the time once and sends once more', async () => {
      const updateExamLastTimeAnswer = jest.fn()
      const hook = renderScreen({ updateExamLastTimeAnswer })
      await advance(0)
      mockServerClock = NOW + HOUR
      await tap(hook, 1)
      await advance(6000)
      expect(mockServerTime.resync).toHaveBeenCalledTimes(1)
      expect(mockAnswer).toHaveBeenCalledTimes(2)
      const sent = mockAnswer.mock.calls[1][1].lastAnswerTime
      expect(sent).toBeLessThanOrEqual(Date.now())
      expect(mockAnswer.mock.calls.map((call: any[]) => call[4])).toEqual([{ timeout: 15000 }, { timeout: 15000 }])
      expect(updateExamLastTimeAnswer.mock.calls).toEqual([[new Date(sent).toISOString()]])
      expect(saved).toEqual({ 1: [2] })
    })

    it('the corrected send and the taps after it pass the server rules, seconds apart', async () => {
      const hook = renderScreen()
      await advance(1000)
      mockServerClock = Date.now() + HOUR
      await tap(hook, 1)
      await advance(6000)
      await tap(hook, 2)
      await advance(6000)
      await tap(hook, 1, 3)
      await advance(6000)
      expect(refusals).toEqual(['LastAnswerTimeInFuture'])
      expect(saved).toEqual({ 1: [3], 2: [2] })
      expect(mockToast.error).not.toHaveBeenCalled()
    })

    describe('on an exam shorter than the clock error', () => {
      beforeEach(() => {
        server.endTime = NOW + 540_000
      })

      it('the answer refused as after the end is sent once more with the right time, and saved', async () => {
        const hook = renderScreen()
        await advance(0)
        mockServerClock = NOW + HOUR
        await tap(hook, 1)
        await advance(6000)
        expect(refusals).toEqual(['ExamHasFinished'])
        expect(mockServerTime.resync).toHaveBeenCalledTimes(1)
        expect(mockAnswer).toHaveBeenCalledTimes(2)
        const sent = mockAnswer.mock.calls[1][1]
        expect(sent.lastAnswerTime).toBeLessThanOrEqual(Date.now())
        // About the real 60 s since the start, not an hour.
        expect(sent.runningTime).toBeLessThan(70_000)
        expect(sent.questions[0].duration).toBeLessThan(70_000)
        expect(saved).toEqual({ 1: [2] })
        expect(shown[0].selectedAnswers).toEqual([2])
        expect(mockToast.error).not.toHaveBeenCalled()
        expect(await stored()).toBeNull()
      })

      it('the taps after it are saved too', async () => {
        const hook = renderScreen()
        await advance(0)
        mockServerClock = NOW + HOUR
        await tap(hook, 1)
        await advance(6000)
        await tap(hook, 2)
        await advance(6000)
        await tap(hook, 1, 3)
        await advance(6000)
        expect(refusals).toEqual(['ExamHasFinished'])
        expect(saved).toEqual({ 1: [3], 2: [2] })
      })

      it('the corrected sheet is refused too: a normal refusal', async () => {
        server.endTime = NOW - 10_000
        const hook = renderScreen()
        await advance(0)
        mockServerClock = NOW + HOUR
        await tap(hook, 1)
        await advance(6000)
        expect(mockAnswer).toHaveBeenCalledTimes(2)
        expect(mockToast.error).toHaveBeenCalledTimes(1)
        expect(shown[0].selectedAnswers).toEqual([])
        expect((await stored()).rejected).toBe(true)
      })

      it('a real finish is not sent again', async () => {
        server.endTime = NOW - 10_000
        const hook = renderScreen()
        await advance(0)
        await tap(hook, 1)
        await advance(6000)
        expect(mockAnswer).toHaveBeenCalledTimes(1)
        expect((await stored()).rejected).toBe(true)
      })

      it('the answer stays when the right time cannot be read', async () => {
        mockServerTime.resync.mockRejectedValue(new Error('Server time not confirmed'))
        const hook = renderScreen()
        await advance(0)
        mockServerClock = NOW + HOUR
        await tap(hook, 1)
        await advance(3000)
        expect(shown[0].selectedAnswers).toEqual([2])
        expect((await stored()).rejected).toBeUndefined()
        mockServerTime.resync.mockImplementation(async () => correctClock())
        await advance(10_000)
        expect(saved).toEqual({ 1: [2] })
      })
    })

    it('a second refusal is a normal refusal', async () => {
      mockAnswer.mockResolvedValue({ data: { status: 0, message: 'InvalidRequest: LastAnswerTimeInFuture' } })
      const hook = renderScreen()
      await advance(0)
      mockServerClock = NOW + HOUR
      await tap(hook, 1)
      await advance(6000)
      expect(mockServerTime.resync).toHaveBeenCalledTimes(1)
      expect(mockAnswer).toHaveBeenCalledTimes(2)
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      expect(shown[0].selectedAnswers).toEqual([])
      expect((await stored()).rejected).toBe(true)
    })

    it('answers in flight, queued and new at the correction are all saved', async () => {
      let release: () => void = () => {}
      mockAnswer.mockImplementationOnce(async (code: string, body: any) => {
        await new Promise<void>(resolve => { release = resolve })
        return save(code, body)
      })
      const hook = renderScreen()
      await advance(0)
      mockServerClock = NOW + HOUR
      await tap(hook, 1)
      await advance(2500)
      await tap(hook, 2)
      await advance(2500)
      correctClock()
      await tap(hook, 3)
      await act(async () => {
        release()
        await jest.advanceTimersByTimeAsync(0)
      })
      await advance(8000)
      expect(saved).toEqual({ 1: [2], 2: [2], 3: [2] })
      expect(mockToast.error).not.toHaveBeenCalled()
      expect(await stored()).toBeNull()
    })

    it('a save the server took from a clock up to 60 s ahead does not get the next tap refused', async () => {
      const hook = renderScreen()
      await advance(0)
      mockServerClock = NOW + 30_000
      await tap(hook, 1)
      await advance(3000)
      correctClock()
      await tap(hook, 2)
      await advance(6000)
      expect(saved).toEqual({ 1: [2], 2: [2] })
      expect(mockToast.error).not.toHaveBeenCalled()
    })

    it('two taps in one millisecond still get increasing stamps', async () => {
      const hook = renderScreen()
      await advance(0)
      mockServerClock = NOW + HOUR
      await tap(hook, 1)
      mockServerClock = NOW
      const stamps: number[] = []
      for (const id of [2, 3]) {
        await tap(hook, id)
        stamps.push((await stored()).lastAnswerTime)
      }
      expect(stamps[1]).toBeGreaterThan(stamps[0])
      expect(stamps[1]).toBeLessThanOrEqual(NOW + 5000)
    })

    it('a pop quiz keeps its own rules', async () => {
      const hook = renderScreen({ exam: { ...exam, examType: ExamType.PopQuiz } as ExamSessionResponse })
      await advance(0)
      mockServerClock = NOW + HOUR
      await tap(hook, 1)
      await advance(6000)
      expect(mockServerTime.resync).not.toHaveBeenCalled()
      expect(mockAnswer).toHaveBeenCalledTimes(1)
    })
  })

  it('a 503 replaced by a newer answer shows no error', async () => {
    let fail: () => void = () => {}
    mockAnswer.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = () => reject(httpError(503)) }))
    const hook = renderScreen()
    await advance(0)
    await tap(hook, 1)
    await advance(2500)
    await tap(hook, 2)
    await act(async () => {
      fail()
      await jest.advanceTimersByTimeAsync(0)
    })
    await advance(5000)
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(saved).toMatchObject({ 1: [2], 2: [2] })
  })
})
