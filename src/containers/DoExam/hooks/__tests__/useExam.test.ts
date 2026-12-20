import { createElement } from 'react'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { getGuestSession, GuestSession, setGuestSession } from '@/containers/GuestExam/utils/guestSession'
import { ConfidenceLevel, ExamStatus, ExamType, QuestionAnswerType } from '@/utils/enums'
import useExam from '../useExam'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
const mockT = (key: string) => key
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }))
const mockNavigation = { addListener: () => () => {}, dispatch: jest.fn() }
const mockScreen = new Set<{ blur: () => void; focus: () => void }>()
jest.mock('@react-navigation/native', () => {
  const { useEffect } = jest.requireActual('react')
  return {
    useNavigation: () => mockNavigation,
    useFocusEffect: (effect: () => void | (() => void)) =>
      useEffect(() => {
        let onBlur = effect() || (() => {})
        const screen = { blur: () => onBlur(), focus: () => void (onBlur = effect() || (() => {})) }
        mockScreen.add(screen)
        return () => {
          mockScreen.delete(screen)
          onBlur()
        }
      }, [effect])
  }
})
const blur = () => act(() => mockScreen.forEach(screen => screen.blur()))
const focus = () => act(() => mockScreen.forEach(screen => screen.focus()))
jest.mock('@/navigators/NavigationHelpers', () => ({ navigate: jest.fn(), currentScreen: jest.fn() }))
jest.mock('@/containers/Home/apiClients', () => ({ getExamInfoApi: () => Promise.resolve({}) }))
jest.mock('../../apiClients', () => ({ getQuestionExam: jest.fn(), finishExam: jest.fn() }))
const mockAuth = {
  user: null as unknown,
  pusher: undefined as unknown,
  setLoading: jest.fn(),
  setLoadingWithoutOverlay: jest.fn(),
  subscribeChannel: jest.fn(() => Promise.resolve()),
  unsubscribeChannelSafe: jest.fn()
}
jest.mock('@/store/useAuthStore', () => ({ __esModule: true, default: Object.assign((selector: (s: typeof mockAuth) => unknown) => selector(mockAuth), { getState: () => mockAuth }) }))
const mockGetServerNow = () => Date.now()
jest.mock('@/hooks/useServerTime', () => ({ __esModule: true, default: () => ({ getServerNow: mockGetServerNow }) }))
jest.mock('@/hooks/useActivityTracking', () => ({ useActivityTracking: () => ({ track: jest.fn(), trackError: jest.fn() }) }))
jest.mock('@/hooks/useCountDownTimer', () => ({ __esModule: true, default: () => 60 }))
jest.mock('@/layouts/hooks/useAlarm', () => ({ __esModule: true, default: () => ({ handleStopAlarm: jest.fn() }) }))
jest.mock('@/utils/helpers/crashlyticsLogger', () => ({ logError: jest.fn() }))
jest.mock('@react-native-firebase/crashlytics', () => ({ __esModule: true, default: () => ({ setAttributes: jest.fn() }) }))
jest.mock('expo-keep-awake', () => ({ useKeepAwake: jest.fn() }))
jest.mock('@/services/offlineSync', () => ({ triggerOfflineSync: jest.fn() }))
jest.mock('@/utils/helpers', () => ({
  formatMinutesToTime: () => '',
  getErrorMessage: () => 'error',
  hasAnyTextualAnswer: () => false,
  toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() }
}))
const mockReconnect: { current: () => void } = { current: () => {} }
jest.mock('@/hooks/useOnReconnect', () => ({
  __esModule: true,
  default: (onReconnect: () => void) => {
    mockReconnect.current = onReconnect
  }
}))
jest.mock('../useExamSolving', () => ({ __esModule: true, POP_QUIZ_WAIT_MS: 20000, default: jest.fn() }))

const api = jest.requireMock('../../apiClients') as Record<string, jest.Mock>
const useExamSolving = (jest.requireMock('../useExamSolving') as { default: jest.Mock }).default

const guest: GuestSession = { token: 'tok-1', code: 'AB12C', domain: 'acme', isLearningSpace: false, backupScope: 'AB12C.k3x' }
const question = { id: 1, questionAnswerType: QuestionAnswerType.SingleChoice, selectedAnswers: [1], confidence: ConfidenceLevel.Sure }
const examData = {
  id: 5,
  code: 'AB12C',
  status: ExamStatus.InProgress,
  isLate: false,
  duration: '00:10:00',
  studentExamSessionId: 11,
  questionGroups: [{ questions: [question] }]
}

const ref: { current: ReturnType<typeof useExam> } = { current: undefined as never }
let root: ReactTestRenderer | undefined
const onGuestExamEnded = jest.fn()
const tick = () => act(() => new Promise(resolve => setTimeout(resolve, 0)))

const Host = ({ examCode }: { examCode: string }) => {
  ref.current = useExam({ examCode, guest, onGuestExamEnded })
  return null
}
const open = async (exam: object) => {
  api.getQuestionExam.mockResolvedValue({ data: { data: { ...examData, ...exam } } })
  await act(async () => {
    root = create(createElement(Host, { examCode: 'AB12C' }))
  })
  await tick()
}
const finish = async () => {
  await act(() => ref.current.handleFinishExam())
  await tick()
}

beforeEach(() => {
  jest.clearAllMocks()
  setGuestSession(guest)
  mockAuth.user = null
  mockAuth.pusher = {}
  api.finishExam.mockResolvedValue({})
  useExamSolving.mockImplementation(() => ({
    handleResetExamSolving: jest.fn(),
    flushPendingAnswers: () => Promise.resolve(),
    flushAllAnswers: () => Promise.resolve(true),
    settleQuietRefusal: () => {},
    showFinishRefusal: () => {},
    setScreenLeft: jest.fn(),
    isScreenLeft: () => false,
    isRejoining: () => false
  }))
})
afterEach(() => act(() => root?.unmount()))

describe('the session a guest exam runs on', () => {
  it("finishes and answers on the session it opened with, not on the next attempt's", async () => {
    await open({})
    setGuestSession({ ...guest, token: 'tok-2', backupScope: 'AB12C.k3x#2' })
    await finish()

    expect(api.finishExam).toHaveBeenCalledWith('AB12C', guest)
    expect(useExamSolving).toHaveBeenLastCalledWith(
      expect.objectContaining({ isGuest: true, guestSession: guest, guestBackupScope: guest.backupScope })
    )
  })
})

describe("the live session's attempt", () => {
  it('is known once the questions load', async () => {
    await open({})
    expect(getGuestSession()).toEqual({ ...guest, studentExamSessionId: 11 })
  })

  it("is not set by a late response of the previous attempt's screen", async () => {
    let respond: (value: unknown) => void = () => {}
    api.getQuestionExam.mockReturnValue(new Promise(resolve => (respond = resolve)))
    const Host = () => {
      useExam({ examCode: 'AB12C', guest, onGuestExamEnded })
      return null
    }
    await act(async () => {
      root = create(createElement(Host))
    })
    const second = { ...guest, token: 'tok-2', backupScope: 'AB12C.k3x#2' }
    setGuestSession(second)
    respond({ data: { data: examData } })
    await tick()
    expect(getGuestSession()).toEqual(second)
  })
})

describe('answers restored after the exam loads', () => {
  const blank = { ...question, selectedAnswers: [], confidence: undefined }

  it('can be finished', async () => {
    await open({ questionGroups: [{ questions: [blank] }] })
    act(() => useExamSolving.mock.lastCall?.[0].updateQuestionList([question]))
    await finish()
    expect(api.finishExam).toHaveBeenCalledTimes(1)
  })

  it('is not finished while a question is blank', async () => {
    await open({ questionGroups: [{ questions: [blank] }] })
    await finish()
    expect(api.finishExam).not.toHaveBeenCalled()
  })
})

describe('the connection comes back during the exam', () => {
  const server = (exam: object) => ({ data: { data: { ...examData, ...exam } } })
  const reconnect = async () => {
    act(() => {
      mockReconnect.current()
    })
    await tick()
  }
  const toast = (jest.requireMock('@/utils/helpers') as { toast: Record<string, jest.Mock> }).toast

  it('ends the exam that the teacher ended while offline', async () => {
    await open({})
    api.getQuestionExam.mockResolvedValue(server({ status: ExamStatus.Completed }))
    await reconnect()
    expect(onGuestExamEnded).toHaveBeenCalledTimes(1)
  })

  it('ends a late attempt only by its own status', async () => {
    const late = { isLate: true, status: ExamStatus.Completed }
    await open({ ...late, lateStatus: ExamStatus.InProgress })
    await reconnect()
    expect(onGuestExamEnded).not.toHaveBeenCalled()

    api.getQuestionExam.mockResolvedValue(server({ ...late, lateStatus: ExamStatus.Completed }))
    await reconnect()
    expect(onGuestExamEnded).toHaveBeenCalledTimes(1)
  })

  it('keeps the answers when the exam is still running', async () => {
    await open({})
    api.getQuestionExam.mockResolvedValue(server({ questionGroups: [] }))
    await reconnect()
    expect(ref.current.questionList).toEqual([expect.objectContaining({ id: 1, selectedAnswers: [1] })])
    expect(onGuestExamEnded).not.toHaveBeenCalled()
  })

  describe('the answer comes too late', () => {
    let answer: (response: unknown) => void
    const startCheck = async () => {
      await open({})
      api.getQuestionExam.mockClear()
      api.getQuestionExam.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
      act(() => {
        mockReconnect.current()
      })
    }
    const completed = server({ status: ExamStatus.Completed })

    it('does nothing when the student left the exam before the check answered', async () => {
      await startCheck()
      blur()
      answer(completed)
      await tick()
      expect(api.getQuestionExam).toHaveBeenCalledTimes(1)
      expect(onGuestExamEnded).not.toHaveBeenCalled()
    })

    it('does not end exam B with the check of exam A', async () => {
      await startCheck()
      api.getQuestionExam.mockImplementation(code => Promise.resolve(code === 'B1234' ? server({ id: 6, code }) : completed))
      await act(async () => root?.update(createElement(Host, { examCode: 'B1234' })))
      await tick()
      answer(completed)
      await tick()
      expect(ref.current.exam).toEqual(expect.objectContaining({ code: 'B1234', status: ExamStatus.InProgress }))
      expect(onGuestExamEnded).not.toHaveBeenCalled()
    })

    it('does not keep exam B from being checked', async () => {
      await startCheck()
      const inB = server({ id: 6, code: 'B1234' })
      api.getQuestionExam.mockResolvedValue(inB)
      await act(async () => root?.update(createElement(Host, { examCode: 'B1234' })))
      await tick()
      api.getQuestionExam.mockResolvedValue(server({ id: 6, code: 'B1234', status: ExamStatus.Completed }))
      await act(async () => mockReconnect.current())
      await tick()
      expect(onGuestExamEnded).toHaveBeenCalledTimes(1)
    })

    it('does not count after leaving and coming back to the same exam', async () => {
      await startCheck()
      blur()
      focus()
      await tick()
      const calls = api.getQuestionExam.mock.calls.length
      answer(completed)
      await tick()
      expect(api.getQuestionExam).toHaveBeenCalledTimes(calls)
      expect(onGuestExamEnded).not.toHaveBeenCalled()
    })

    it('stops when the student leaves while the ended exam is loading', async () => {
      await startCheck()
      const first = answer
      api.getQuestionExam.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
      first(completed)
      await tick()
      blur()
      mockAuth.setLoading.mockClear()
      answer(completed)
      await tick()
      expect(onGuestExamEnded).not.toHaveBeenCalled()
      expect(mockAuth.setLoading).toHaveBeenLastCalledWith(false)
    })
  })

  it('stays on the exam when the check fails', async () => {
    await open({})
    api.getQuestionExam.mockRejectedValue(new Error('Network Error'))
    await reconnect()
    expect(toast.error).not.toHaveBeenCalled()
    expect(onGuestExamEnded).not.toHaveBeenCalled()
  })

  describe('when the check fails', () => {
    const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms))
    const failCheck = async () => {
      jest.useFakeTimers()
      api.getQuestionExam.mockClear()
      api.getQuestionExam.mockRejectedValue(new Error('Network Error'))
      act(() => {
        mockReconnect.current()
      })
      await wait(0)
    }
    afterEach(() => jest.useRealTimers())

    it('asks again 3 seconds later', async () => {
      await open({})
      await failCheck()
      api.getQuestionExam.mockResolvedValue(server({ status: ExamStatus.Completed }))
      await wait(2999)
      expect(onGuestExamEnded).not.toHaveBeenCalled()
      await wait(1)
      expect(onGuestExamEnded).toHaveBeenCalledTimes(1)
    })

    it('asks again only once', async () => {
      await open({})
      await failCheck()
      await wait(30000)
      expect(api.getQuestionExam).toHaveBeenCalledTimes(2)
    })

    it('does not ask again after leaving the exam', async () => {
      await open({})
      await failCheck()
      act(() => root?.unmount())
      root = undefined
      await wait(3000)
      expect(api.getQuestionExam).toHaveBeenCalledTimes(1)
    })

    it('does not ask again after losing focus', async () => {
      await open({})
      await failCheck()
      blur()
      await wait(3000)
      expect(api.getQuestionExam).toHaveBeenCalledTimes(1)
    })

    it('a new reconnect replaces the waiting retry', async () => {
      await open({})
      await failCheck()
      api.getQuestionExam.mockResolvedValue(server({}))
      act(() => {
        mockReconnect.current()
      })
      await wait(3000)
      expect(api.getQuestionExam).toHaveBeenCalledTimes(2)
    })
  })

  it('checks once while a check is running', async () => {
    await open({})
    api.getQuestionExam.mockClear()
    act(() => {
      mockReconnect.current()
      mockReconnect.current()
    })
    await tick()
    expect(api.getQuestionExam).toHaveBeenCalledTimes(1)
  })
})

describe('after a guest finishes', () => {
  it.each([
    ['a pop quiz goes to the result', { examType: ExamType.PopQuiz }, true],
    ['a live exam waits for the teacher', { examType: ExamType.Normal }, false],
    ['an exam from an older server (no type) waits', {}, false],
    ['a late attempt goes to the result', { examType: ExamType.Normal, isLate: true, lateStatus: ExamStatus.InProgress }, true]
  ])('%s', async (_, exam, isOver) => {
    await open(exam)
    await finish()

    expect(ref.current.endExam).toBe(true)
    expect(ref.current.isEnding).toBe(isOver)
    expect(onGuestExamEnded).toHaveBeenCalledTimes(isOver ? 1 : 0)
  })

  it('a pop quiz stays on the exam when the finish fails', async () => {
    api.finishExam.mockRejectedValue(new Error('Network Error'))
    await open({ examType: ExamType.PopQuiz })
    await finish()
    expect(ref.current.isEnding).toBe(false)
    expect(onGuestExamEnded).not.toHaveBeenCalled()
  })
})

it('a signed-in student finishing a pop quiz waits as before, with no guest session', async () => {
  mockAuth.user = { id: 7, academyDomain: 'acme' }
  api.getQuestionExam.mockResolvedValue({ data: { data: { ...examData, examType: ExamType.PopQuiz } } })
  const Host = () => {
    ref.current = useExam({ examCode: 'AB12C' })
    return null
  }
  await act(async () => {
    root = create(createElement(Host))
  })
  await tick()
  await finish()
  expect(api.finishExam).toHaveBeenCalledWith('AB12C', undefined, { timeout: 20000 })
  expect(ref.current.endExam).toBe(true)
  expect(ref.current.isEnding).toBe(false)
})

describe('the teacher deletes the attempt while the guest presses Finish', () => {
  it('ends on the result without calling finish or showing the success toast', async () => {
    const { toast } = jest.requireMock('@/utils/helpers') as { toast: Record<string, jest.Mock> }
    useExamSolving.mockImplementation((props: { onAttemptRemoved: () => void }) => ({
      handleResetExamSolving: jest.fn(),
      flushPendingAnswers: () => Promise.resolve(),
      // The flush gets 420 ExamAttemptRemoved from the server.
      flushAllAnswers: () => {
        props.onAttemptRemoved()
        return Promise.resolve(true)
      },
      showFinishRefusal: () => {},
      setScreenLeft: jest.fn(),
      isScreenLeft: () => false,
      isRejoining: () => false
    }))
    await open({})
    await finish()

    expect(onGuestExamEnded).toHaveBeenCalledTimes(1)
    expect(api.finishExam).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalledWith('finish_exam_successful')
    expect(toast.error).toHaveBeenCalledWith('guest_attempt_removed')
  })
})
