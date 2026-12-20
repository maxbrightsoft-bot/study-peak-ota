import { createElement } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { BackHandler } from 'react-native'
import { act, create } from 'react-test-renderer'
import { ExamEvent, ExamStatus, ExamType, QuestionAnswerType } from '@/utils/enums'
import useExam from '../useExam'

jest.mock('../../apiClients/index', () => ({
  getQuestionExam: jest.fn(),
  finishExam: jest.fn(),
  restartExamApi: jest.fn(),
  pauseAndResumeExamApi: jest.fn(),
  apiJoinExam: jest.fn(),
  answerQuestionExam: jest.fn()
}))
const { apiJoinExam: mockJoin, getQuestionExam: mockGet, finishExam: mockFinish, answerQuestionExam: mockAnswer } = jest.requireMock('../../apiClients/index')
const mockFlushAll = jest.fn()
const mockFlushPending = jest.fn(() => Promise.resolve())
const mockHasPending = jest.fn((_serverLastAnswerTime?: string) => false)
const mockReset = jest.fn()
const mockSettleRefusal = jest.fn()
const mockShowRefusal = jest.fn()
const mockSetLeft = jest.fn()
const mockSetRejoining = jest.fn()
const mockClearStorage = jest.fn(() => Promise.resolve())
let mockIsLeft = false
let mockSolvingProps: any
// A test can run the real send hook instead, over a request that never ends.
let mockUsesRealSolving = false
jest.mock('../useExamSolving', () => ({
  __esModule: true,
  POP_QUIZ_WAIT_MS: 20000,
  default: (props: any) => {
    mockSolvingProps = props
    if (mockUsesRealSolving) return jest.requireActual('../useExamSolving').default(props)
    return {
      flushAllAnswers: mockFlushAll,
      hasPendingAnswers: (serverLastAnswerTime?: string) => mockHasPending(serverLastAnswerTime),
      flushPendingAnswers: () => mockFlushPending(),
      settleQuietRefusal: () => mockSettleRefusal(),
      showFinishRefusal: (isExamOver: boolean) => mockShowRefusal(isExamOver),
      handleResetExamSolving: () => mockReset(),
      setScreenLeft: (left: boolean) => mockSetLeft(left),
      isScreenLeft: () => mockIsLeft,
      handleClearStorage: () => mockClearStorage(),
      setRejoining: (isRejoining: boolean) => mockSetRejoining(isRejoining),
      isRejoining: () => false,
      recoverKey: 'grc.AB12C'
    }
  }
}))
jest.mock('@/utils/helpers', () => ({
  answerRefusedMessage: (_t: unknown, message: string) => message,
  formatMinutesToTime: () => '',
  getErrorMessage: () => 'error',
  pauseAndResumeWithConflictRetry: jest.fn(),
  toast: { error: jest.fn(), success: jest.fn(), info: jest.fn() },
  toISOString: (time?: string) => (time ? new Date(time).toISOString() : ''),
  diffFromNow: () => 0,
  hasAnyTextualAnswer: () => false
}))
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('@react-native-community/netinfo', () => ({ addEventListener: jest.fn(() => jest.fn()) }))
jest.mock('@/containers/GuestExam/utils/guestBackup', () => ({ deliverGuestBackup: jest.fn() }))
jest.mock('@/store/useAppStore', () => ({ __esModule: true, default: (selector: (s: object) => unknown) => selector({ isAutoNextQuestion: false }) }))
const { toast: mockToast } = jest.requireMock('@/utils/helpers')
jest.mock('@/utils/helpers/textbook', () => ({ isTextType: () => false }))
jest.mock('@/hooks/useCountDownTimer', () => ({ __esModule: true, default: () => 0 }))
jest.mock('@react-navigation/native', () => ({
  // A tab that stays mounted: the test blurs it with mockFocused = false and a re-render.
  useFocusEffect: (effect: any) => require('react').useEffect(() => (mockFocused ? effect() : undefined), [effect, mockFocused]),
  useNavigation: () => mockNavigation
}))
let mockFocused = true
const mockNavigation = { addListener: () => () => {}, dispatch: () => {} }
jest.mock('@/navigators/RouteName', () => ({ Routes: { Auth: { Home: 'Home', DoExam: 'DoExam' } } }))
jest.mock('@/navigators/NavigationHelpers', () => ({ navigate: jest.fn(), currentScreen: () => 'DoExam' }))
jest.mock('@pusher/pusher-websocket-react-native', () => ({}))
jest.mock('@/utils/constants', () => ({ DATE_MIN_VALUE: '0001', DATE_TIME_MIN_VALUE: '0001-01-01T00:00:00', EXAM_CHANNEL: 'c' }))
// The teacher's events reach the screen through subscribeChannel: the test takes the handlers from it.
let mockEventHandlers: () => { eventName: string; handler: (data?: any) => void }[] = () => []
const mockAuthState = {
  setLoading: jest.fn(),
  setLoadingWithoutOverlay: jest.fn(),
  pusher: {},
  subscribeChannel: jest.fn(async (_pusher: unknown, _name: string, getHandlers: typeof mockEventHandlers) => {
    mockEventHandlers = getHandlers
    return {}
  }),
  unsubscribeChannelSafe: jest.fn()
}
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: Object.assign((selector: (s: typeof mockAuthState) => unknown) => selector(mockAuthState), { getState: () => mockAuthState })
}))
jest.mock('@/containers/Home/apiClients', () => ({ getExamInfoApi: () => Promise.resolve({ data: {} }) }))
const mockGetServerNow = () => Date.now()
jest.mock('@/hooks/useServerTime', () => ({ __esModule: true, default: () => ({ getServerNow: mockGetServerNow, synced: true }) }))
jest.mock('@/utils/helpers/crashlyticsLogger', () => ({ logError: jest.fn() }))
jest.mock('@react-native-firebase/crashlytics', () => ({ __esModule: true, default: () => ({ setAttributes: () => {} }) }))
jest.mock('@/hooks/useActivityTracking', () => ({ useActivityTracking: () => ({ track: () => {}, trackError: () => {} }) }))
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }))
jest.mock('@/layouts/hooks/useAlarm', () => ({ __esModule: true, default: () => ({ handleStopAlarm: () => {} }) }))
jest.mock('@/services/offlineSync', () => ({ triggerOfflineSync: () => {} }))
jest.mock('@/hooks/useOnReconnect', () => ({ __esModule: true, default: () => {} }))
jest.mock('@/containers/GuestExam/utils/guestSession', () => ({
  getGuestSession: () => ({}),
  rememberGuestAttempt: jest.fn(),
  guestBackupKeys: () => ({ recoverKey: 'grc.AB12C', rollbackKey: 'grb.AB12C' })
}))
const mockT = (key: string) => key
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }))

const question = { id: 1, questionAnswerType: QuestionAnswerType.SingleChoice, selectedAnswers: [2], confidence: 1 }
const quiz = {
  id: 5,
  code: 'AB12C',
  examType: ExamType.PopQuiz,
  status: ExamStatus.InProgress,
  studentExamSessionId: 10,
  questionGroups: [{ questions: [question] }]
}

type Hook = ReturnType<typeof useExam>
const onGuestExamEnded = jest.fn()
const guest = { domain: 'acme', isLearningSpace: false } as any
let root: ReturnType<typeof create>
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0))
}

const open = async (exam: object = quiz) => {
  mockGet.mockResolvedValue({ data: { data: exam } })
  const hook = {} as { current: Hook }
  const Host = () => {
    hook.current = useExam({ examCode: 'AB12C', guest, onGuestExamEnded })
    return null
  }
  await act(async () => {
    root = create(createElement(Host))
    await settle()
  })
  return hook
}
const tapFinish = (hook: { current: Hook }) =>
  act(async () => {
    hook.current.handleFinishExam()
    await settle()
  })
/** A flush that waits until the test ends it. */
const slowFlush = () => {
  let end!: (isSaved: boolean) => void
  mockFlushAll.mockReturnValueOnce(new Promise<boolean>(resolve => (end = resolve)))
  return (isSaved: boolean) =>
    act(async () => {
      end(isSaved)
      await settle()
    })
}

beforeEach(() => {
  jest.clearAllMocks()
  mockIsLeft = false
  mockFlushPending.mockResolvedValue(undefined)
  mockFlushAll.mockResolvedValue(true)
  mockHasPending.mockReturnValue(false)
  mockFinish.mockResolvedValue({ data: { status: 1 } })
})
afterEach(() => act(() => root.unmount()))

describe('an answer refused while the student hands in', () => {
  const normal = { ...quiz, examType: ExamType.Normal }

  it('is shown when Finish fails, after the message of Finish: the last message is the one that stays', async () => {
    const hook = await open(normal)
    mockFinish.mockRejectedValueOnce({ response: { status: 503, data: {} } })
    await tapFinish(hook)
    expect(mockSettleRefusal).toHaveBeenCalledTimes(1)
    expect(mockToast.error.mock.invocationCallOrder[0]).toBeLessThan(mockSettleRefusal.mock.invocationCallOrder[0])
  })

  it.each([
    ['Finish works', () => Promise.resolve({ data: { status: 1 } })],
    ['the guest attempt is closed already', () => Promise.reject({ response: { status: 420, data: {} } })]
  ])('stays quiet when %s', async (_, finish) => {
    const hook = await open(normal)
    mockFinish.mockImplementationOnce(finish)
    await tapFinish(hook)
    expect(mockFinish).toHaveBeenCalledTimes(1)
    expect(mockSettleRefusal).not.toHaveBeenCalled()
  })
})

describe('an answer refused while the student hands in, and Finish is done', () => {
  const normal = { ...quiz, examType: ExamType.Normal }

  it.each([
    ['an exam', normal],
    ['a late exam, which goes to the result', { ...normal, isLate: true, lateStatus: ExamStatus.InProgress }],
    ['a pop quiz, which goes to the result', quiz]
  ])('%s: the message comes last, so it is the one that stays', async (_, exam) => {
    const hook = await open(exam)
    await tapFinish(hook)
    expect(mockToast.success).toHaveBeenCalledWith('finish_exam_successful')
    expect(mockShowRefusal.mock.calls[0]).toEqual([false])
    expect(mockShowRefusal.mock.invocationCallOrder[0]).toBeGreaterThan(mockToast.success.mock.invocationCallOrder[0])
  })

  it('the guest attempt was closed already: the result says the exam is over', async () => {
    const hook = await open(normal)
    mockFinish.mockRejectedValueOnce({ response: { status: 420, data: {} } })
    await tapFinish(hook)
    expect(mockShowRefusal.mock.calls).toEqual([[true]])
  })

  it('a pop quiz that is not finished, an answer being unsaved: the refused one goes back', async () => {
    const hook = await open()
    mockFlushAll.mockResolvedValueOnce(false)
    await tapFinish(hook)
    expect(mockFinish).not.toHaveBeenCalled()
    expect(mockSettleRefusal).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['an exam', normal],
    ['a pop quiz', quiz]
  ])('%s with the real send hook: Finish is sent, and one message follows its own', async (_, exam) => {
    mockUsesRealSolving = true
    try {
      mockAnswer.mockResolvedValue({ data: { status: 0, message: 'InvalidRequest: QuestionAnswerIsInvalid', data: { refusedQuestionIds: [1] } } })
      const hook = await open({ ...exam, startTime: new Date(Date.now() - 60_000).toISOString(), totalPausedTime: 0 })
      await act(async () => {
        hook.current.updateQuestionAnswer({ questionId: 1, answer: 4 })
        await settle()
      })
      await act(async () => {
        await hook.current.handleFinishExam()
        await settle()
      })
      // On the way to the result the screen sends once more what waits.
      for (let i = 0; i < 40 && exam === quiz && !onGuestExamEnded.mock.calls.length; i++) {
        await act(async () => void (await new Promise(r => setTimeout(r, 100))))
      }
      expect(mockFinish).toHaveBeenCalledTimes(1)
      expect(mockToast.error.mock.calls).toEqual([['InvalidRequest: QuestionAnswerIsInvalid']])
      expect(mockToast.error.mock.invocationCallOrder[0]).toBeGreaterThan(mockToast.success.mock.invocationCallOrder[0])
      expect(onGuestExamEnded).toHaveBeenCalledTimes(exam === quiz ? 1 : 0)
    } finally {
      mockUsesRealSolving = false
    }
  }, 15_000)
})

describe('Finish in a guest pop quiz', () => {
  it('does not finish while an answer is unsaved, and the student can tap again', async () => {
    const hook = await open()
    mockFlushAll.mockResolvedValueOnce(false)
    await tapFinish(hook)
    expect(mockFlushAll).toHaveBeenLastCalledWith(20000)
    expect(mockFinish).not.toHaveBeenCalled()
    expect(mockToast.error).toHaveBeenCalledWith('pop_quiz_answer_not_saved')
    expect(mockAuthState.setLoadingWithoutOverlay).toHaveBeenLastCalledWith(false)

    await tapFinish(hook)
    expect(mockFinish).toHaveBeenCalledTimes(1)
    // A request that hangs must not block the next tap for good.
    expect(mockFinish).toHaveBeenCalledWith('AB12C', guest, { timeout: 20000 })
  })

  it('finishes once on a double tap', async () => {
    const hook = await open()
    const end = slowFlush()
    await tapFinish(hook)
    await tapFinish(hook)
    await end(true)
    expect(mockFinish).toHaveBeenCalledTimes(1)
  })

  it('does not finish a new attempt that started during the wait', async () => {
    const hook = await open()
    const end = slowFlush()
    await tapFinish(hook)
    await act(async () => mockSolvingProps.updateExam({ ...quiz, studentExamSessionId: 11 }))
    await end(true)
    expect(mockFinish).not.toHaveBeenCalled()
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it('does not finish a quiz that ended during the wait', async () => {
    const hook = await open()
    const end = slowFlush()
    await tapFinish(hook)
    await act(async () => {
      hook.current.getCheckStatus()
      await settle()
    })
    expect(onGuestExamEnded).toHaveBeenCalledTimes(1)
    await end(false)
    expect(mockFinish).not.toHaveBeenCalled()
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  // Its save failed, so the exam did not change: Finish must still see that every question is answered.
  it('finishes after a last answer whose own save failed', async () => {
    const hook = await open({ ...quiz, questionGroups: [{ questions: [{ ...question, confidence: undefined }] }] })
    await tapFinish(hook)
    expect(mockFlushAll).not.toHaveBeenCalled()
    await act(async () => mockSolvingProps.updateQuestionList([question]))
    await tapFinish(hook)
    expect(mockFinish).toHaveBeenCalledTimes(1)
  })
})

it('a normal exam finishes as before, saved or not', async () => {
  const hook = await open({ ...quiz, examType: ExamType.Normal })
  mockFlushAll.mockResolvedValueOnce(false)
  await tapFinish(hook)
  expect(mockFlushAll.mock.calls).toEqual([[]])
  expect(mockFinish.mock.calls).toEqual([['AB12C', guest]])
  expect(mockToast.error).not.toHaveBeenCalled()
})

describe('questions changed by the teacher', () => {
  const newQuestion = { id: 2, questionAnswerType: QuestionAnswerType.SingleChoice, selectedAnswers: [], confidence: 0 }
  const changed = { ...quiz, runningTime: 99, questionGroups: [{ questions: [question, newQuestion] }] }
  const reload = (hook: { current: Hook }) =>
    act(async () => {
      mockSolvingProps.onQuestionsChanged()
      await settle()
    })

  it('applies the new list quietly and tells the student', async () => {
    const hook = await open()
    mockGet.mockResolvedValue({ data: { data: changed } })
    mockAuthState.setLoadingWithoutOverlay.mockClear()
    await reload(hook)
    expect(hook.current.questionList.map(q => q.id)).toEqual([1, 2])
    expect(mockAuthState.setLoadingWithoutOverlay).not.toHaveBeenCalled()
    expect(mockToast.info).toHaveBeenCalledWith('exam_questions_updated')
  })

  it('reads the server lastAnswerTime as UTC when it has no zone suffix', async () => {
    const hook = await open()
    await act(async () => {
      mockSolvingProps.updateExamLastTimeAnswer('2026-12-15T10:00:00.000Z')
      await settle()
    })
    // The server sends the same instant without "Z"; on a device ahead of UTC it must not look older than the local copy.
    mockGet.mockResolvedValue({ data: { data: { ...changed, lastAnswerTime: '2026-12-15T10:00:00' } } })
    await reload(hook)
    expect(hook.current.questionList.map(q => q.id)).toEqual([1, 2])
    expect(mockToast.info).toHaveBeenCalledWith('exam_questions_updated')
  })

  it('applies the new list after a deleted-only send left the server time older than the local time', async () => {
    const hook = await open()
    await act(async () => {
      mockSolvingProps.updateExamLastTimeAnswer('2026-12-15T10:00:00.000Z')
      await settle()
    })
    // The server kept its older LastAnswerTime for the deleted-only send; nothing is pending.
    mockGet.mockResolvedValue({ data: { data: { ...changed, lastAnswerTime: '2026-12-15T09:00:00' } } })
    await reload(hook)
    expect(hook.current.questionList.map(q => q.id)).toEqual([1, 2])
    expect(mockToast.info).toHaveBeenCalledWith('exam_questions_updated')
  })

  it('does not apply the list while an answer is pending, even with an older server time', async () => {
    const hook = await open()
    await act(async () => {
      mockSolvingProps.updateExamLastTimeAnswer('2026-12-15T10:00:00.000Z')
      await settle()
    })
    mockHasPending.mockReturnValue(true)
    mockGet.mockResolvedValue({ data: { data: { ...changed, lastAnswerTime: '2026-12-15T09:00:00' } } })
    await reload(hook)
    expect(hook.current.questionList.map(q => q.id)).toEqual([1])
    expect(mockToast.info).not.toHaveBeenCalled()
  })

  it('takes the server answers after a refusal without saying the questions changed', async () => {
    const hook = await open()
    mockGet.mockResolvedValue({ data: { data: changed } })
    await act(async () => {
      mockSolvingProps.onAnswersRefused()
      await settle()
    })
    expect(hook.current.questionList.map(q => q.id)).toEqual([1, 2])
    expect(mockToast.info).not.toHaveBeenCalled()
  })

  it('is skipped while an answer is pending', async () => {
    const hook = await open()
    mockHasPending.mockReturnValue(true)
    mockGet.mockResolvedValue({ data: { data: changed } })
    await reload(hook)
    expect(hook.current.questionList.map(q => q.id)).toEqual([1])
    expect(mockToast.info).not.toHaveBeenCalled()
  })

  it('does not set the question list when the screen was left during its request', async () => {
    const hook = await open()
    let answer!: (value: unknown) => void
    mockGet.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    await act(async () => {
      mockSolvingProps.onQuestionsChanged()
      await settle()
    })
    mockIsLeft = true
    await act(async () => {
      answer({ data: { data: changed } })
      await settle()
    })
    expect(hook.current.questionList.map(q => q.id)).toEqual([1])
    expect(mockToast.info).not.toHaveBeenCalled()
  })

  it('leaves the state untouched on an error', async () => {
    const hook = await open()
    mockGet.mockRejectedValue(new Error('Network Error'))
    await reload(hook)
    expect(hook.current.questionList.map(q => q.id)).toEqual([1])
    expect(hook.current.isNotFoundExam).toBeFalsy()
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(mockToast.info).not.toHaveBeenCalled()
  })
  it('does not apply a list older than an answer delivered during the GET, and reloads once more', async () => {
    const hook = await open()
    let resolveFirst: (value: unknown) => void = () => {}
    mockGet.mockReset()
    mockGet
      .mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve }))
      .mockResolvedValue({ data: { data: { ...changed, lastAnswerTime: '2026-12-15T10:00:00Z' } } })
    await reload(hook)
    // A tap is delivered during the GET; its response also reports a change and is dropped for the rerun.
    await act(async () => {
      mockSolvingProps.updateExamLastTimeAnswer('2026-12-15T10:00:00Z')
      mockSolvingProps.onQuestionsChanged()
      await settle()
    })
    expect(mockGet).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolveFirst({ data: { data: { ...changed, questionGroups: [{ questions: [question] }] } } })
      await settle()
    })
    // The stale list was skipped; the rerun applied the fresh one, exactly once.
    expect(mockGet).toHaveBeenCalledTimes(2)
    expect(hook.current.questionList.map(q => q.id)).toEqual([1, 2])
    expect(mockToast.info).toHaveBeenCalledTimes(1)
  })
})

/** A request that the server never answers: only its own timeout ends it. */
const hangingGet = (_code: string, config?: { timeout?: number }) =>
  new Promise((_resolve, reject) => {
    if (config?.timeout) setTimeout(() => reject(Object.assign(new Error('timeout of 15000ms exceeded'), { code: 'ECONNABORTED' })), config.timeout)
  })
const wait = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)))

describe('a read of the exam that hangs', () => {
  const normal = { ...quiz, examType: ExamType.Normal }
  afterEach(() => jest.useRealTimers())

  it('a reload while the student answers: a later one still works', async () => {
    const hook = await open(normal)
    jest.useFakeTimers()
    mockGet.mockImplementationOnce(hangingGet)
    act(() => void mockSolvingProps.onAnswersRefused())
    await wait(16_000)
    expect(hook.current.questionList).toHaveLength(1)
    mockGet.mockClear()
    act(() => void mockSolvingProps.onAnswersRefused())
    await wait(0)
    expect(mockGet).toHaveBeenCalledTimes(1)
  })

  it('the read when the teacher ends the exam: the end is shown', async () => {
    const hook = await open(normal)
    jest.useFakeTimers()
    mockGet.mockImplementation(hangingGet)
    act(() => void mockEventHandlers().find(e => e.eventName === ExamEvent.TerminateExam)!.handler({}))
    await wait(16_000)
    expect(hook.current.isEnding).toBe(true)
    expect(mockAuthState.setLoading).toHaveBeenLastCalledWith(false)
  })
})

describe('a load that comes late', () => {
  const other = { ...quiz, id: 6, code: 'XYZ99', studentExamSessionId: 11, questionGroups: [{ questions: [{ ...question, id: 77 }] }] }
  it.each([
    ['answered', (late: { resolve: (v: unknown) => void }) => late.resolve({ data: { data: quiz } })],
    ['failed', (late: { reject: (e: unknown) => void }) => late.reject({ response: { status: 500 } })]
  ])('%s after another exam was opened: that one stays on the screen', async (_, end) => {
    const late = {} as { resolve: (v: unknown) => void; reject: (e: unknown) => void }
    mockGet.mockReset()
    mockGet.mockReturnValueOnce(new Promise((resolve, reject) => Object.assign(late, { resolve, reject }))).mockResolvedValue({ data: { data: other } })
    const hook = {} as { current: Hook }
    const Host = ({ code }: { code: string }) => {
      hook.current = useExam({ examCode: code, guest, onGuestExamEnded })
      return null
    }
    await act(async () => {
      root = create(createElement(Host, { code: 'AB12C' }))
      await settle()
    })
    await act(async () => {
      root.update(createElement(Host, { code: 'XYZ99' }))
      await settle()
    })
    await act(async () => {
      end(late)
      await settle()
    })
    expect(hook.current.exam?.code).toBe('XYZ99')
    expect(hook.current.questionList.map(q => q.id)).toEqual([77])
    expect(hook.current.isNotFoundExam).toBe(false)
    expect(mockToast.error).not.toHaveBeenCalled()
  })
})

it('Android back is blocked while the questions load, not after leaving', async () => {
  const blockers = new Set<unknown>()
  const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((_: string, listener: unknown) => {
    blockers.add(listener)
    return { remove: () => blockers.delete(listener) }
  }) as any)
  let answer!: (value: unknown) => void
  mockGet.mockReset()
  mockGet.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
  const Host = () => {
    useExam({ examCode: 'AB12C', guest, onGuestExamEnded })
    return null
  }
  const render = (update: () => void) =>
    act(async () => {
      update()
      await settle()
    })
  await render(() => (root = create(createElement(Host))))
  expect(blockers.size).toBe(1)
  await render(() => answer({ data: { data: quiz } }))
  expect(blockers.size).toBe(0)
  mockFocused = false
  await render(() => root.update(createElement(Host)))
  expect(blockers.size).toBe(0)
  mockFocused = true
  spy.mockImplementation((() => ({ remove: () => {} })) as any)
})

describe('leaving the screen', () => {
  it('sends the answers waiting for their paced send before the reset drops their timer', async () => {
    await open({ ...quiz, examType: ExamType.Normal })
    mockFlushPending.mockClear()
    mockReset.mockClear()
    await act(async () => {
      root.unmount()
      await settle()
    })
    expect(mockFlushPending).toHaveBeenCalledTimes(1)
    expect(mockReset).toHaveBeenCalledTimes(1)
    expect(mockFlushPending.mock.invocationCallOrder[0]).toBeLessThan(mockReset.mock.invocationCallOrder[0])
    // Marked left before the flush: its response must not act on the next screen.
    expect(mockSetLeft).toHaveBeenLastCalledWith(true)
    expect(mockSetLeft.mock.invocationCallOrder[mockSetLeft.mock.invocationCallOrder.length - 1]).toBeLessThan(mockFlushPending.mock.invocationCallOrder[0])
    // afterEach unmounts again: give it a fresh root.
    root = create(createElement(() => null))
  })
})

describe('teacher events', () => {
  const event = (name: string) => mockEventHandlers().find(e => e.eventName === name)!.handler
  /** A flush that waits until the test ends it. */
  const slowPending = () => {
    let end!: () => void
    mockFlushPending.mockReturnValueOnce(new Promise<undefined>(resolve => (end = () => resolve(undefined))))
    return () =>
      act(async () => {
        end()
        await settle()
      })
  }

  it('teacher end flushes pending answers first', async () => {
    await open({ ...quiz, examType: ExamType.Normal })
    const endFlush = slowPending()
    mockGet.mockClear()
    await act(async () => {
      event(ExamEvent.TerminateExam)({})
      await settle()
    })
    expect(mockFlushPending).toHaveBeenCalledTimes(1)
    // The result is not read while the last answers are still on their way.
    expect(mockGet).not.toHaveBeenCalled()
    await endFlush()
    expect(mockGet).toHaveBeenCalled()
  })

  it('teacher pause flushes pending answers before the screen changes', async () => {
    await open({ ...quiz, examType: ExamType.Normal })
    const endFlush = slowPending()
    await act(async () => {
      event(ExamEvent.PauseResumeExam)(JSON.stringify({ status: ExamStatus.Paused, lastPausedAt: new Date().toISOString() }))
      await settle()
    })
    expect(mockFlushPending).toHaveBeenCalledTimes(1)
    expect(mockToast.info).not.toHaveBeenCalledWith('exam_has_been_paused')
    await endFlush()
    expect(mockToast.info).toHaveBeenCalledWith('exam_has_been_paused')
  })

  it('a late attempt (own timer) ignores the live pause event: nothing to flush, nothing shown', async () => {
    await open({ ...quiz, examType: ExamType.Normal, isLate: true })
    await act(async () => {
      event(ExamEvent.PauseResumeExam)(JSON.stringify({ lateStatus: ExamStatus.Paused, lastPausedAt: new Date().toISOString() }))
      await settle()
    })
    expect(mockFlushPending).not.toHaveBeenCalled()
    expect(mockToast.info).not.toHaveBeenCalledWith('exam_has_been_paused')
  })

  it('second terminate event after the first finished does nothing until a restart', async () => {
    await open({ ...quiz, examType: ExamType.Normal })
    // A handler captured before the first end event: its closure still sees the exam as running.
    const terminate = event(ExamEvent.TerminateExam)
    const restart = event(ExamEvent.RestartExam)
    mockGet.mockClear()
    await act(async () => {
      await terminate({})
      await settle()
    })
    expect(mockGet).toHaveBeenCalledTimes(1)
    mockFlushPending.mockClear()
    await act(async () => {
      await terminate({})
      await settle()
    })
    expect(mockFlushPending).not.toHaveBeenCalled()
    expect(mockGet).toHaveBeenCalledTimes(1)
    // A teacher restart opens the way for the next attempt's end.
    await act(async () => {
      await restart(JSON.stringify({ code: 'AB12C' }))
      await settle()
    })
    mockGet.mockClear()
    await act(async () => {
      await terminate({})
      await settle()
    })
    expect(mockFlushPending).toHaveBeenCalledTimes(1)
  })

  it('a restart drops the old answers when its event arrives, and resets the sheet once the join ended', async () => {
    await open({ ...quiz, examType: ExamType.Normal })
    let joined: () => void = () => {}
    mockJoin.mockReturnValueOnce(new Promise<void>(resolve => (joined = resolve)))
    await act(async () => {
      void event(ExamEvent.RestartExam)(JSON.stringify({ code: 'AB12C' }))
      await settle()
    })
    expect(mockClearStorage).toHaveBeenCalledTimes(1)
    expect(mockSetRejoining.mock.calls).toEqual([[true]])
    expect(mockReset).not.toHaveBeenCalled()
    await act(async () => {
      joined()
      await settle()
    })
    expect(mockReset).toHaveBeenCalledTimes(1)
    mockJoin.mockRejectedValueOnce(new Error('offline'))
    await act(async () => {
      await event(ExamEvent.RestartExam)(JSON.stringify({ code: 'AB12C' }))
      await settle()
    })
    expect(mockReset).toHaveBeenCalledTimes(2)
  })

  describe('a saved answer on its way while the exam loads', () => {
    const withAnswer = (selectedAnswers: number[]) => ({ data: { data: { ...quiz, questionGroups: [{ questions: [{ ...question, selectedAnswers }] }] } } })
    const openWith = async () => {
      const hook = {} as { current: Hook }
      const Host = () => {
        hook.current = useExam({ examCode: 'AB12C', guest, onGuestExamEnded })
        return null
      }
      await act(async () => {
        root = create(createElement(Host))
        await settle()
      })
      return hook
    }
    beforeEach(() => AsyncStorage.setItem('grc.AB12C', JSON.stringify({ lastAnswerTime: 1, questions: [] })))
    afterEach(() => AsyncStorage.clear())

    it('loads once more when the app delivered it meanwhile', async () => {
      mockGet.mockReset()
      mockGet.mockImplementationOnce(async () => {
        await AsyncStorage.removeItem('grc.AB12C')
        return withAnswer([])
      })
      mockGet.mockResolvedValueOnce(withAnswer([3]))
      const hook = await openWith()
      expect(mockGet).toHaveBeenCalledTimes(2)
      expect(hook.current.questionList[0].selectedAnswers).toEqual([3])
    })

    it('keeps the first list when the second load fails', async () => {
      mockGet.mockReset()
      mockGet.mockImplementationOnce(async () => {
        await AsyncStorage.removeItem('grc.AB12C')
        return withAnswer([1])
      })
      mockGet.mockRejectedValueOnce(new Error('offline'))
      const hook = await openWith()
      expect(hook.current.questionList[0].selectedAnswers).toEqual([1])
    })

    it('loads once when the answer still waits', async () => {
      mockGet.mockReset()
      mockGet.mockResolvedValue(withAnswer([]))
      await openWith()
      expect(mockGet).toHaveBeenCalledTimes(1)
    })
  })

  it('a terminate after the student came back to the same exam is handled', async () => {
    mockGet.mockResolvedValue({ data: { data: { ...quiz, examType: ExamType.Normal } } })
    let reqTime: number | undefined
    const Host = () => {
      useExam({ examCode: 'AB12C', reqTime, guest, onGuestExamEnded })
      return null
    }
    await act(async () => {
      root = create(createElement(Host))
      await settle()
    })
    await act(async () => {
      await event(ExamEvent.TerminateExam)({})
      await settle()
    })
    // Back on the same code (a restart happened while away, no event was received): the screen loads the exam again.
    reqTime = 1
    await act(async () => {
      root.update(createElement(Host))
      await settle()
    })
    mockFlushPending.mockClear()
    await act(async () => {
      await event(ExamEvent.TerminateExam)({})
      await settle()
    })
    expect(mockFlushPending).toHaveBeenCalledTimes(1)
  })

  it('a resume that arrives while the pause waits for its flush wins', async () => {
    const hook = await open({ ...quiz, examType: ExamType.Normal, lastPausedAt: '2026-12-16T09:00:00.000Z', lastResumedAt: '2026-12-16T09:00:30.000Z' })
    const endFlush = slowPending()
    await act(async () => {
      event(ExamEvent.PauseResumeExam)(JSON.stringify({ status: ExamStatus.Paused, lastPausedAt: '2026-12-16T09:05:00.000Z', lastResumedAt: '2026-12-16T09:00:30.000Z' }))
      await settle()
    })
    await act(async () => {
      event(ExamEvent.PauseResumeExam)(JSON.stringify({ status: ExamStatus.InProgress, lastPausedAt: '2026-12-16T09:05:00.000Z', lastResumedAt: '2026-12-16T09:05:10.000Z' }))
      await settle()
    })
    await endFlush()
    expect(hook.current.exam?.status).toBe(ExamStatus.InProgress)
  })

  it('a second end event does not flush or read the result twice', async () => {
    await open({ ...quiz, examType: ExamType.Normal })
    const endFlush = slowPending()
    mockGet.mockClear()
    await act(async () => {
      event(ExamEvent.TerminateExam)({})
      event(ExamEvent.TerminateExam)({})
      await settle()
    })
    // (a guest's own end effect flushes later, once the exam is over)
    expect(mockFlushPending).toHaveBeenCalledTimes(1)
    await endFlush()
    expect(mockGet).toHaveBeenCalledTimes(1)
  })
})

describe('a restart with the real answer hook', () => {
  /** What the server holds per exam code; a restart replaces the attempt and its answers. */
  let attempts: Record<string, number>
  let code = 'AB12C'
  let reqTime: number | undefined
  const onGuestExit = jest.fn()
  let hook: { current: Hook }
  const load = (examCode: string) => ({
    data: {
      data: {
        ...quiz,
        id: examCode === 'AB12C' ? 5 : 6,
        code: examCode,
        examType: ExamType.Normal,
        studentExamSessionId: attempts[examCode],
        startTime: new Date(Date.now() - 60_000).toISOString(),
        questionGroups: [{ questions: [1, 2].map(id => ({ ...question, id, selectedAnswers: [], duration: 0 })) }]
      }
    }
  })
  const Host = () => {
    hook.current = useExam({ examCode: code, reqTime, guest, onGuestExamEnded, onGuestExit })
    return null
  }
  const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })
  const tap = (questionId: number, answer = 3) =>
    act(async () => {
      void hook.current.updateQuestionAnswer({ questionId, answer } as any)
      await jest.advanceTimersByTimeAsync(0)
    })
  const restart = () =>
    act(async () => {
      void mockEventHandlers().find(e => e.eventName === ExamEvent.RestartExam)!.handler(JSON.stringify({ code: 'AB12C' }))
      await jest.advanceTimersByTimeAsync(0)
    })
  const shown = () => hook.current.questionList.map(q => q.selectedAnswers)
  /** The choices sent: [code, question, choice]. */
  const sent = () =>
    mockAnswer.mock.calls.flatMap(([examCode, body]: any) =>
      body.questions.filter((q: any) => q.selectedAnswers?.length).map((q: any) => [examCode, q.questionId, q.selectedAnswers[0]]))
  /** A join that the server never answers: only its own timeout ends it. */
  const hangingJoin = (_code: string, _auto: boolean, config?: { timeout?: number }) =>
    new Promise((_resolve, reject) => {
      if (config?.timeout) setTimeout(() => reject(Object.assign(new Error('timeout of 15000ms exceeded'), { code: 'ECONNABORTED' })), config.timeout)
    })

  beforeEach(async () => {
    mockUsesRealSolving = true
    await AsyncStorage.clear()
    jest.useFakeTimers()
    code = 'AB12C'
    reqTime = undefined
    attempts = { AB12C: 10, XY34Z: 20 }
    hook = {} as { current: Hook }
    mockGet.mockReset()
    mockGet.mockImplementation(async (examCode: string) => load(examCode))
    mockAnswer.mockReset()
    mockAnswer.mockImplementation(async () => ({ data: { status: 1, data: null } }))
    mockJoin.mockReset()
    await act(async () => {
      root = create(createElement(Host))
      await jest.advanceTimersByTimeAsync(0)
    })
    // Waiting for its paced send when the restart comes.
    await tap(1)
    attempts.AB12C = 11
  })
  afterEach(() => {
    mockFocused = true
    mockUsesRealSolving = false
    mockJoin.mockReset()
    jest.useRealTimers()
  })

  it('a join that hangs, then works: the new attempt loads and only its taps are sent', async () => {
    mockJoin.mockImplementationOnce(hangingJoin).mockResolvedValue({})
    mockGet.mockClear()
    await restart()
    await tap(2)
    await advance(14_000)
    expect(sent()).toEqual([])
    expect(mockGet).not.toHaveBeenCalled()
    await advance(2000)
    expect(mockJoin.mock.calls).toEqual([['AB12C', true, { timeout: 15_000 }], ['AB12C', true, { timeout: 15_000 }]])
    expect(hook.current.exam?.studentExamSessionId).toBe(11)
    expect(shown()).toEqual([[], []])
    expect(mockToast.info.mock.calls).toEqual([['exam_has_been_restarted']])
    expect(mockToast.error).not.toHaveBeenCalled()
    await tap(2, 1)
    expect(shown()).toEqual([[], [1]])
    await advance(10_000)
    expect(sent()).toEqual([['AB12C', 2, 1]])
  })

  it.each([
    ['hang', () => hangingJoin, 2, 'check_network_and_try_again'],
    ['fail with no network', () => () => Promise.reject(new Error('Network Error')), 2, 'check_network_and_try_again'],
    ['fail with a 503', () => () => Promise.reject({ response: { status: 503, data: {} } }), 2, 'error'],
    // Waiting does not change a refusal.
    ['refused with a 420', () => () => Promise.reject({ response: { status: 420, data: {} } }), 1, 'error']
  ])('joins that %s: the student leaves with one message, and can open the exam again', async (_, join, joins, message) => {
    mockJoin.mockImplementation(join())
    mockGet.mockClear()
    await restart()
    await tap(2)
    await advance(31_000)
    expect(mockJoin).toHaveBeenCalledTimes(joins)
    expect(mockToast.error.mock.calls).toEqual([[message]])
    expect(onGuestExit).toHaveBeenCalledTimes(1)
    expect(mockGet).not.toHaveBeenCalled()
    expect(hook.current.isNotFoundExam).toBeFalsy()
    // The screen loses the focus, then the student comes back.
    reqTime = 1
    await act(async () => {
      root.update(createElement(Host))
      await jest.advanceTimersByTimeAsync(0)
    })
    expect(shown()).toEqual([[], []])
    await tap(2, 1)
    await advance(10_000)
    expect(sent()).toEqual([['AB12C', 2, 1]])
  })

  it.each([
    ['hangs', hangingGet, 'check_network_and_try_again'],
    ['is refused', () => Promise.reject({ response: { status: 500 } }), 'error']
  ])('joined again, and the load %s: the student is told and can go back, not that the exam restarted', async (_, load, message) => {
    mockJoin.mockResolvedValue({})
    mockGet.mockImplementation(load)
    await restart()
    await advance(16_000)
    expect(hook.current.isLoadingQuestions).toBe(false)
    expect(mockAuthState.setLoading).toHaveBeenLastCalledWith(false)
    expect(hook.current.isNotFoundExam).toBe(true)
    expect(mockToast.error.mock.calls).toEqual([[message]])
    expect(mockToast.info).not.toHaveBeenCalled()
  })

  it('a join that fails at once is tried again after 2 to 3 s', async () => {
    mockJoin.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue({})
    await restart()
    await advance(1900)
    expect(mockJoin).toHaveBeenCalledTimes(1)
    await advance(1200)
    expect(mockJoin).toHaveBeenCalledTimes(2)
    expect(hook.current.exam?.studentExamSessionId).toBe(11)
  })

  it('a second restart during the wait before the second join: the first one joins no more', async () => {
    mockJoin.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue({})
    await restart()
    await advance(1000)
    await restart()
    await advance(5000)
    expect(mockJoin).toHaveBeenCalledTimes(2)
    expect(mockToast.info).toHaveBeenCalledTimes(1)
  })

  describe('Finish while the exam is joined again', () => {
    beforeEach(async () => {
      mockFinish.mockClear()
      await tap(2)
    })

    it('does nothing; after the join it needs the new answers', async () => {
      let end: () => void = () => {}
      mockJoin.mockImplementation(() => new Promise<void>(resolve => (end = resolve)))
      await restart()
      await act(async () => {
        void hook.current.handleFinishExam()
        await jest.advanceTimersByTimeAsync(10_000)
      })
      expect(mockFinish).not.toHaveBeenCalled()
      await act(async () => {
        end()
        await jest.advanceTimersByTimeAsync(0)
      })
      await tap(1, 1)
      await tap(2, 1)
      await act(async () => {
        void hook.current.handleFinishExam()
        await jest.advanceTimersByTimeAsync(10_000)
      })
      expect(mockFinish).toHaveBeenCalledTimes(1)
    })

    it('tapped just before the restart: it stops when the answers it waited for are through', async () => {
      mockJoin.mockImplementation(hangingJoin)
      mockAnswer.mockImplementation(async () => {
        await new Promise(resolve => setTimeout(resolve, 2000))
        return { data: { status: 1, data: null } }
      })
      await act(async () => {
        void hook.current.handleFinishExam()
        await jest.advanceTimersByTimeAsync(500)
      })
      await restart()
      await advance(10_000)
      expect(mockFinish).not.toHaveBeenCalled()
      expect(mockAuthState.setLoadingWithoutOverlay).toHaveBeenLastCalledWith(false)
    })

    it("the teacher's end still works", async () => {
      mockJoin.mockImplementation(hangingJoin)
      await restart()
      mockGet.mockClear()
      await act(async () => {
        void mockEventHandlers().find(e => e.eventName === ExamEvent.TerminateExam)!.handler({})
        await jest.advanceTimersByTimeAsync(3000)
      })
      expect(mockGet).toHaveBeenCalledTimes(1)
      expect(hook.current.exam?.status).toBe(ExamStatus.Completed)
    })

    it('time-up still ends the exam', async () => {
      mockJoin.mockImplementation(hangingJoin)
      await restart()
      await act(async () => {
        hook.current.getCheckStatus()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(hook.current.exam?.status).toBe(ExamStatus.Completed)
      expect(onGuestExamEnded).toHaveBeenCalledTimes(1)
    })
  })

  it('a second restart during the second join: only that one loads the exam', async () => {
    let end: () => void = () => {}
    mockJoin.mockImplementationOnce(hangingJoin).mockImplementationOnce(hangingJoin).mockImplementationOnce(() => new Promise<void>(resolve => (end = resolve)))
    mockGet.mockClear()
    await restart()
    await advance(16_000)
    attempts.AB12C = 12
    await restart()
    await advance(20_000)
    await tap(2)
    expect(mockJoin).toHaveBeenCalledTimes(3)
    expect(onGuestExit).not.toHaveBeenCalled()
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(mockGet).not.toHaveBeenCalled()
    await act(async () => {
      end()
      await jest.advanceTimersByTimeAsync(0)
    })
    expect(mockToast.info.mock.calls).toEqual([['exam_has_been_restarted']])
    await tap(2, 1)
    await advance(10_000)
    expect(hook.current.exam?.studentExamSessionId).toBe(12)
    expect(sent()).toEqual([['AB12C', 2, 1]])
  })

  describe('the overlay while the exam is joined again', () => {
    /** The last value given to the overlay switch: true = taps are blocked. */
    const overlay = () => mockAuthState.setLoading.mock.calls.at(-1)?.[0]
    const blur = () =>
      act(async () => {
        mockFocused = false
        root.update(createElement(Host))
        await jest.advanceTimersByTimeAsync(0)
      })
    const noOverlay = () => mockAuthState.setLoadingWithoutOverlay.mock.calls.at(-1)?.[0]
    const handler = (name: ExamEvent) => mockEventHandlers().find(e => e.eventName === name)!.handler
    beforeEach(() => {
      mockAuthState.setLoading.mockClear()
      mockAuthState.setLoadingWithoutOverlay.mockClear()
    })

    it('is on during the join and off after it', async () => {
      let end: () => void = () => {}
      mockJoin.mockImplementation(() => new Promise<void>(resolve => (end = resolve)))
      await restart()
      expect(overlay()).toBe(true)
      await act(async () => {
        end()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(overlay()).toBe(false)
    })

    it('is off after a failed second join', async () => {
      mockJoin.mockRejectedValue(new Error('Network Error'))
      await restart()
      expect(overlay()).toBe(true)
      await advance(10_000)
      expect(mockJoin).toHaveBeenCalledTimes(2)
      expect(overlay()).toBe(false)
    })

    it('is off after the response is lost (the join times out twice)', async () => {
      mockJoin.mockImplementation(hangingJoin)
      await restart()
      expect(overlay()).toBe(true)
      await advance(60_000)
      expect(overlay()).toBe(false)
    })

    it('is off when the screen is left during the join', async () => {
      mockJoin.mockImplementation(hangingJoin)
      await restart()
      expect(overlay()).toBe(true)
      await act(async () => {
        root.unmount()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(overlay()).toBe(false)
      await advance(60_000)
      expect(overlay()).toBe(false)
    })

    it('is off, with the question load flags, when the screen is left (blurred) during the question load', async () => {
      mockJoin.mockResolvedValue({})
      let late: (value: unknown) => void = () => {}
      mockGet.mockImplementationOnce(() => new Promise(resolve => (late = resolve)))
      await restart()
      expect(noOverlay()).toBe(true)
      expect(hook.current.isLoadingQuestions).toBe(true)
      await blur()
      expect(overlay()).toBe(false)
      expect(noOverlay()).toBe(false)
      await act(async () => {
        late(load('AB12C'))
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(noOverlay()).toBe(false)
      expect(overlay()).toBe(false)
    })

    it('every flag is off when the second restart fails after the first one\'s load was skipped', async () => {
      mockJoin.mockResolvedValueOnce({}).mockRejectedValue(new Error('Network Error'))
      let late: (value: unknown) => void = () => {}
      mockGet.mockImplementationOnce(() => new Promise(resolve => (late = resolve)))
      await restart()
      await restart()
      await advance(10_000)
      await act(async () => {
        late(load('AB12C'))
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(onGuestExit).toHaveBeenCalledTimes(1)
      expect(overlay()).toBe(false)
      expect(noOverlay()).toBe(false)
      expect(hook.current.isLoadingQuestions).toBe(false)
    })

    it('is not set by a restart event that arrives while the screen is away', async () => {
      mockJoin.mockImplementation(hangingJoin)
      const raise = handler(ExamEvent.RestartExam)
      await blur()
      mockAuthState.setLoading.mockClear()
      await act(async () => {
        void raise(JSON.stringify({ code: 'AB12C' }))
        await jest.advanceTimersByTimeAsync(60_000)
      })
      expect(mockAuthState.setLoading).not.toHaveBeenCalledWith(true)
    })

    describe.each([
      ['the exam ends', {}],
      ['the student is kicked out', { isDelete: true }]
    ])('%s during the join', (_name, payload) => {
      const raiseEnd = () =>
        act(async () => {
          void handler(ExamEvent.TerminateExam)(payload)
          await jest.advanceTimersByTimeAsync(0)
        })

      it('the overlay is off once the screen is left', async () => {
        mockJoin.mockImplementation(hangingJoin)
        await restart()
        await raiseEnd()
        await act(async () => {
          root.unmount()
          await jest.advanceTimersByTimeAsync(0)
        })
        expect(overlay()).toBe(false)
        await advance(60_000)
        expect(overlay()).toBe(false)
      })

      it('the overlay is off after the join ended when the student stays', async () => {
        mockJoin.mockImplementation(hangingJoin)
        await restart()
        await raiseEnd()
        await advance(60_000)
        expect(overlay()).toBe(false)
        expect(noOverlay()).toBe(false)
      })
    })

    it('stays on for a second restart until that one ends', async () => {
      const ends: (() => void)[] = []
      mockJoin.mockImplementation(() => new Promise<void>(resolve => ends.push(resolve)))
      await restart()
      await restart()
      await act(async () => {
        ends[0]()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(overlay()).toBe(true)
      await act(async () => {
        ends[1]()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(overlay()).toBe(false)
    })
  })

  it('two restarts, the questions of the first arrive last: the screen shows the second attempt', async () => {
    mockJoin.mockResolvedValue({})
    let late: (value: unknown) => void = () => {}
    mockGet.mockImplementationOnce(() => new Promise(resolve => (late = resolve)))
    const first = load('AB12C')
    await restart()
    attempts.AB12C = 12
    await restart()
    expect(hook.current.exam?.studentExamSessionId).toBe(12)
    mockToast.info.mockClear()
    await act(async () => {
      late(first)
      await jest.advanceTimersByTimeAsync(0)
    })
    expect(hook.current.exam?.studentExamSessionId).toBe(12)
    expect(mockToast.info).not.toHaveBeenCalled()
  })

  it('two restarts close together: the end of the first join does not open the old sheet', async () => {
    const ends: (() => void)[] = []
    mockJoin.mockImplementation(() => new Promise<void>(resolve => ends.push(resolve)))
    await restart()
    attempts.AB12C = 12
    await restart()
    await act(async () => {
      ends[0]()
      await jest.advanceTimersByTimeAsync(0)
    })
    await tap(2)
    await advance(10_000)
    expect(sent()).toEqual([])
    await act(async () => {
      ends[1]()
      await jest.advanceTimersByTimeAsync(0)
    })
    expect(hook.current.exam?.studentExamSessionId).toBe(12)
    await tap(2, 1)
    await advance(10_000)
    expect(sent()).toEqual([['AB12C', 2, 1]])
  })

  it('another exam opened while the join hangs: its taps count, and the end of the join leaves it alone', async () => {
    mockJoin.mockImplementation(hangingJoin)
    await restart()
    code = 'XY34Z'
    await act(async () => {
      root.update(createElement(Host))
      await jest.advanceTimersByTimeAsync(0)
    })
    await tap(1, 1)
    expect(shown()).toEqual([[1], []])
    await advance(10_000)
    expect(sent()).toEqual([['XY34Z', 1, 1]])
    mockGet.mockClear()
    mockToast.error.mockClear()
    await advance(10_000)
    expect(mockGet).not.toHaveBeenCalled()
    expect(mockJoin).toHaveBeenCalledTimes(1)
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(shown()).toEqual([[1], []])
  })
})

describe('a teacher event while an answer request hangs', () => {
  const running = {
    ...quiz,
    examType: ExamType.Normal,
    startTime: new Date(Date.now() - 60_000).toISOString(),
    questionGroups: [{ questions: [{ ...question, duration: 0 }] }]
  }
  const openWithHangingSend = async () => {
    mockAnswer.mockReturnValue(new Promise(() => {}))
    const hook = await open(running)
    jest.useFakeTimers()
    await act(async () => {
      hook.current.updateQuestionAnswer({ questionId: 1, answer: 3 } as any)
      await jest.advanceTimersByTimeAsync(100)
    })
    // Still waiting for its paced send: the event's flush sends it, and that request hangs.
    expect(mockAnswer).not.toHaveBeenCalled()
  }
  const raise = (name: ExamEvent, data: unknown) =>
    act(async () => {
      mockEventHandlers().find(e => e.eventName === name)!.handler(data)
      await jest.advanceTimersByTimeAsync(3000)
      expect(mockAnswer).toHaveBeenCalledTimes(1)
    })
  beforeEach(async () => {
    mockUsesRealSolving = true
    // The test before leaves its unsent answer.
    await AsyncStorage.clear()
  })
  afterEach(() => {
    mockUsesRealSolving = false
    jest.useRealTimers()
  })

  it('a pause shows within 3 s', async () => {
    await openWithHangingSend()
    await raise(ExamEvent.PauseResumeExam, JSON.stringify({ status: ExamStatus.Paused, lastPausedAt: new Date().toISOString() }))
    expect(mockToast.info).toHaveBeenCalledWith('exam_has_been_paused')
    expect(mockSolvingProps.exam.status).toBe(ExamStatus.Paused)
  })

  it('the end is read within 3 s', async () => {
    await openWithHangingSend()
    mockGet.mockClear()
    await raise(ExamEvent.TerminateExam, {})
    expect(mockGet).toHaveBeenCalled()
  })
})
