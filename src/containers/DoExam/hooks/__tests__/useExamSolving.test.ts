import { createElement } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, create } from 'react-test-renderer'
import { ExamStatus, QuestionAnswerType } from '@/utils/enums'
import { ExamSessionResponse } from '@/utils/types'
import { Question } from '../../config/types'
import useExamSolving, { ANSWER_SEND_DEBOUNCE_MS } from '../useExamSolving'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('@/containers/GuestExam/utils/guestBackup', () => ({ deliverGuestBackup: jest.fn(() => Promise.resolve('retry')) }))
const { deliverGuestBackup: mockDeliver } = jest.requireMock('@/containers/GuestExam/utils/guestBackup')
jest.mock('@react-native-community/netinfo', () => ({ addEventListener: jest.fn(() => jest.fn()) }))
jest.mock('../../apiClients', () => ({ answerQuestionExam: jest.fn() }))
const { answerQuestionExam: mockAnswer } = jest.requireMock('../../apiClients')
const mockAuthState = { user: { id: 7, academyDomain: 'acme' }, selectedAcademy: { id: 1 } }
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: (selector: (s: typeof mockAuthState) => unknown) => selector(mockAuthState)
}))
const mockAppState = { isAutoNextQuestion: false }
jest.mock('@/store/useAppStore', () => ({
  __esModule: true,
  default: (selector: (s: typeof mockAppState) => unknown) => selector(mockAppState)
}))
const mockGetServerNow = () => Date.now()
jest.mock('@/hooks/useServerTime', () => ({ __esModule: true, default: () => ({ getServerNow: mockGetServerNow }) }))
const mockTracking = { track: jest.fn(), trackError: jest.fn() }
jest.mock('@/hooks/useActivityTracking', () => ({ useActivityTracking: () => mockTracking }))
const mockT = (key: string) => key
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }))
jest.mock('@/utils/helpers/crashlyticsLogger', () => ({ logError: jest.fn() }))
// The helpers barrel pulls in navigation/i18n: only what the hook uses.
jest.mock('@/utils/helpers', () => ({
  diffFromNow: () => 0,
  getErrorMessage: () => 'error',
  toast: { error: jest.fn() },
  toISOString: (time?: string) => (time ? new Date(time).toISOString() : ''),
  hasAnyTextualAnswer: () => false
}))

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
const backup = { lastAnswerTime: NOW - 1000, runningTime: 10, questions: [{ ...question, selectedAnswers: [2], duration: 1000, answerTime: NOW - 1000 }] }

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
  await new Promise(r => setTimeout(r, ANSWER_SEND_DEBOUNCE_MS + 100))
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
})

beforeEach(async () => {
  jest.clearAllMocks()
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

    expect(mockAnswer).toHaveBeenCalledWith('AB12C', expect.objectContaining({ lastAnswerTime: backup.lastAnswerTime }))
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

    expect(mockAnswer).toHaveBeenCalledWith('AB12C', expect.objectContaining({ lastAnswerTime: backup.lastAnswerTime }), guestSession, 3616)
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
    expect(mockDeliver.mock.calls).toEqual([[`${GUEST_KEY}~11`]])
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
    mockDeliver.mockReturnValueOnce(new Promise(() => {}))
    await AsyncStorage.setItem(GUEST_KEY, JSON.stringify({ ...guestBackup, studentExamSessionId: 11 }))
    const handleExamEnded = jest.fn()
    render({ ...guest, examId: 5, isEnding: true, handleExamEnded })
    await flush()
    expect(handleExamEnded).toHaveBeenCalled()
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

    expect(mockAnswer).toHaveBeenCalledTimes(2)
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
    act(() => hook.current?.updateQuestionAnswer({ questionId: question.id, answer: 3 }))
    await flush()
    release()
    await drainSends()

    // Only the student's newer answer goes out; the old backup content is not sent over it.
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
