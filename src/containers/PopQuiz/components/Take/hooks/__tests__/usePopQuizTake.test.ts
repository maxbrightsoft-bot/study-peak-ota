import { createElement } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, create } from 'react-test-renderer'
import { ExamEvent, ExamStatus, QuestionAnswerType } from '@/utils/enums/exam'
import usePopQuizTake from '../usePopQuizTake'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
const mockT = (key: string) => key
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }))
const mockNavigation = { navigate: jest.fn(), goBack: jest.fn() }
let mockFocused = true
const mockRoute = { params: { code: 'AB12C', quizId: 9, studentExamSessionId: 5 } }
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => mockRoute,
  useIsFocused: () => mockFocused
}))
jest.mock('@/navigators/RouteName', () => ({ Routes: { Auth: { PopQuizResult: 'POP_QUIZ_RESULT' } } }))
jest.mock('@/utils/helpers', () => ({ getErrorMessage: () => 'error', toast: { error: jest.fn(), info: jest.fn() } }))
jest.mock('@/utils/constants', () => ({ DATE_TIME_MIN_VALUE: '0001-01-01' }))
jest.mock('@/services/api/popQuizApi', () => ({
  getExamByIdApi: jest.fn(async () => ({ data: { id: 9 } })),
  getRecentPopQuizzesApi: jest.fn(async () => ({ data: [] })),
  updatePopQuizAnswersApi: jest.fn()
}))
const { getExamByIdApi: mockGetInfo } = jest.requireMock('@/services/api/popQuizApi')
jest.mock('@/containers/DoExam/apiClients', () => ({
  answerQuestionExam: jest.fn(),
  apiJoinExam: jest.fn(),
  finishExam: jest.fn(),
  getQuestionExam: jest.fn()
}))
const { finishExam: mockFinish } = jest.requireMock('@/containers/DoExam/apiClients')
const { answerQuestionExam: mockAnswer, apiJoinExam: mockJoin, getQuestionExam: mockGetQuestions } =
  jest.requireMock('@/containers/DoExam/apiClients')
jest.mock('@/services/offlineSync', () => ({ deliverBackup: jest.fn() }))
const { deliverBackup: mockDeliver } = jest.requireMock('@/services/offlineSync')
let mockNow = 0
const mockGetServerNow = () => mockNow
jest.mock('@/hooks/useServerTime', () => ({ __esModule: true, default: () => ({ getServerNow: mockGetServerNow }) }))
const mockAuthState = {
  user: { id: 7, academyDomain: 'acme' },
  selectedAcademy: { id: 1, domain: 'acme' },
  pusher: {},
  subscribeChannel: jest.fn(),
  unsubscribeChannelSafe: jest.fn()
}
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: Object.assign((selector: (s: typeof mockAuthState) => unknown) => selector(mockAuthState), {
    getState: () => mockAuthState
  })
}))

const KEY = 'rc.1.AB12C.7'
const T = 1_800_000_000_000
const q1 = { id: 1, questionAnswerType: QuestionAnswerType.MultipleChoice, answerCount: 5 }
const q2 = { id: 2, questionAnswerType: QuestionAnswerType.ShortAnswer, numberOfAnswers: 1 }

const stored = async () => JSON.parse((await AsyncStorage.getItem(KEY)) || 'null')
const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 0))
  })
const { toast: mockToast } = jest.requireMock('@/utils/helpers')
const focus = async (isFocused: boolean) => {
  mockFocused = isFocused
  act(() => mounted[0].update(createElement(Host)))
  await settle()
}
const holdFirstLoad = () => {
  let resolve!: (value: unknown) => void
  let reject!: (error: unknown) => void
  mockGetQuestions.mockReturnValueOnce(new Promise((res, rej) => ((resolve = res), (reject = rej))))
  return { resolve, reject }
}
const eventHandler = (eventName: ExamEvent) =>
  mockAuthState.subscribeChannel.mock.calls[mockAuthState.subscribeChannel.mock.calls.length - 1][2].find(
    (item: { eventName: ExamEvent }) => item.eventName === eventName
  ).handler

const mounted: ReturnType<typeof create>[] = []
const ref = {} as { current: ReturnType<typeof usePopQuizTake> }
const Host = () => {
  ref.current = usePopQuizTake()
  return null
}
const render = async () => {
  act(() => {
    mounted.push(create(createElement(Host)))
  })
  await settle()
  return ref
}

beforeEach(async () => {
  jest.clearAllMocks()
  mockNow = T
  mockFocused = true
  mockDeliver.mockResolvedValue('retry')
  mockAnswer.mockResolvedValue({ data: { status: 1, data: {} } })
  mockJoin.mockResolvedValue({ data: { data: { studentExamSessionId: 6 } } })
  mockGetQuestions.mockResolvedValue({
    data: { data: { examId: 9, studentExamSessionId: 5, status: ExamStatus.InProgress, questionGroups: [{ questions: [q1, q2] }] } }
  })
  await AsyncStorage.clear()
})
afterEach(async () => {
  act(() => mounted.splice(0).forEach(root => root.unmount()))
  await settle()
})

it('saves a tap before Next', async () => {
  const ref = await render()
  act(() => ref.current.changeSelected(q1, () => [2]))
  await settle()
  expect(await stored()).toMatchObject({ lastAnswerTime: T, studentExamSessionId: 5 })
  expect((await stored()).questions[0].selectedAnswers).toEqual([2])
  expect(ref.current.answers[1]).toEqual([2])
})

it('counts two quick taps', async () => {
  const ref = await render()
  act(() => {
    ref.current.changeSelected(q1, current => [...current, 1])
    ref.current.changeSelected(q1, current => [...current, 2])
  })
  await settle()
  expect((await stored()).questions[0].selectedAnswers).toEqual([1, 2])
})

it('does not save an unchanged text answer', async () => {
  const ref = await render()
  act(() => ref.current.changeTextual(q2, () => ['']))
  await settle()
  expect(await stored()).toBeNull()
})

it('keeps an in-time answer that was cleared and answered again after the end', async () => {
  const ref = await render()
  act(() => ref.current.changeSelected(q1, () => [2]))
  mockNow = T + 20_000
  act(() => ref.current.changeSelected(q1, () => []))
  await settle()
  expect((await stored()).questions[0].selectedAnswers).toEqual([2])
  act(() => ref.current.changeSelected(q1, () => [3]))
  await settle()
  expect((await stored()).earlier[0]).toMatchObject({ lastAnswerTime: T, questions: [{ id: 1, selectedAnswers: [2] }] })
})

it('saves nothing when nothing was ever answered', async () => {
  const ref = await render()
  act(() => ref.current.changeTextual(q2, () => ['', '']))
  await settle()
  expect(await stored()).toBeNull()
})

it('waits for the unsent answers before it loads the quiz', async () => {
  let deliver!: (outcome: string) => void
  mockDeliver.mockReturnValue(new Promise(resolve => (deliver = resolve)))
  jest.useFakeTimers()
  try {
    const ref = {} as { current: ReturnType<typeof usePopQuizTake> }
    const Host = () => {
      ref.current = usePopQuizTake()
      return null
    }
    act(() => {
      mounted.push(create(createElement(Host)))
    })
    await act(() => jest.advanceTimersByTimeAsync(10_000))
    expect(mockGetQuestions).not.toHaveBeenCalled()
    await act(async () => {
      deliver('delivered')
      await jest.advanceTimersByTimeAsync(0)
    })
    expect(mockGetQuestions).toHaveBeenCalled()
  } finally {
    jest.useRealTimers()
  }
})

it('opens the quiz after 15 seconds when a background send hangs', async () => {
  mockDeliver.mockReturnValue(new Promise(() => {}))
  jest.useFakeTimers()
  try {
    const Host = () => {
      usePopQuizTake()
      return null
    }
    act(() => {
      mounted.push(create(createElement(Host)))
    })
    await act(async () => void (await jest.advanceTimersByTimeAsync(14_999)))
    expect(mockGetQuestions).not.toHaveBeenCalled()
    await act(async () => void (await jest.advanceTimersByTimeAsync(1)))
    expect(mockGetQuestions).toHaveBeenCalled()
  } finally {
    jest.useRealTimers()
  }
})

it('sends all unsent answers again after a refusal', async () => {
  mockAnswer.mockResolvedValueOnce({ data: { status: 0 } })
  const ref = await render()
  act(() => ref.current.changeSelected(q1, () => [2]))
  act(() => ref.current.changeTextual(q2, () => ['abc']))
  await act(async () => void (await ref.current.sendCurrent(q2)))
  mockNow = T + 5000
  await act(async () => void (await ref.current.sendCurrent(q2)))
  expect(mockAnswer.mock.calls[1][1].questions).toEqual([
    expect.objectContaining({ questionId: 1, selectedAnswers: [2], answerTime: T + 5000 }),
    expect.objectContaining({ questionId: 2, textualAnswers: ['abc'], answerTime: T + 5000 })
  ])
})

it('stores the new sheet before sending it', async () => {
  mockAnswer.mockResolvedValueOnce({ data: { status: 0 } }).mockRejectedValueOnce(new Error('Network Error'))
  const ref = await render()
  act(() => ref.current.changeSelected(q1, () => [2]))
  await act(async () => void (await ref.current.sendCurrent(q1)))
  mockNow = T + 5000
  await act(async () => void (await ref.current.sendCurrent(q1).catch(() => {})))
  expect(await stored()).toMatchObject({ lastAnswerTime: T + 5000 })
  expect((await stored()).rejected).toBeUndefined()
})

it("sends the tap's time on Next, not the current time", async () => {
  const ref = await render()
  act(() => ref.current.changeSelected(q1, () => [2]))
  mockNow = T + 20_000
  await act(async () => {
    await ref.current.sendCurrent(q1)
  })
  expect(mockAnswer.mock.calls[0][1].lastAnswerTime).toBe(T)
  expect(mockAnswer.mock.calls[0][1].questions[0].answerTime).toBe(T)
})

it('sends the unsent answer before showing the result when the teacher ends the quiz', async () => {
  const ref = await render()
  act(() => ref.current.changeSelected(q1, () => [2]))
  await settle()
  mockDeliver.mockClear()
  let deliver!: (outcome: string) => void
  mockDeliver.mockReturnValue(new Promise(resolve => (deliver = resolve)))
  act(() => {
    eventHandler(ExamEvent.TerminateExam)()
  })
  await settle()
  expect(mockDeliver).toHaveBeenCalledWith(KEY)
  expect(mockNavigation.navigate).not.toHaveBeenCalled()
  deliver('delivered')
  await settle()
  expect(mockNavigation.navigate).toHaveBeenCalledWith('POP_QUIZ_RESULT', expect.objectContaining({ code: 'AB12C' }))
})

it('opens the result even if the quiz info loads while the last answer is being sent', async () => {
  let loadInfo!: (value: unknown) => void
  mockGetInfo.mockReturnValueOnce(new Promise(resolve => (loadInfo = resolve)))
  await render()
  let deliver!: (outcome: string) => void
  mockDeliver.mockReturnValue(new Promise(resolve => (deliver = resolve)))
  act(() => {
    eventHandler(ExamEvent.TerminateExam)()
  })
  // Subscribes again.
  loadInfo({ data: { id: 9, academyDomain: 'other' } })
  await settle()
  expect(mockAuthState.subscribeChannel).toHaveBeenCalledTimes(2)
  deliver('delivered')
  await settle()
  expect(mockNavigation.navigate).toHaveBeenCalledTimes(1)
  expect(mockNavigation.navigate).toHaveBeenCalledWith('POP_QUIZ_RESULT', expect.anything())
})

it('does not open the result for a student who left meanwhile', async () => {
  await render()
  let deliver!: (outcome: string) => void
  mockDeliver.mockReturnValue(new Promise(resolve => (deliver = resolve)))
  act(() => {
    eventHandler(ExamEvent.TerminateExam)()
  })
  mockFocused = false
  act(() => mounted[0].update(createElement(Host)))
  deliver('delivered')
  await settle()
  expect(mockNavigation.navigate).not.toHaveBeenCalled()
})

it('shows an unsent answer again after reopening', async () => {
  const question = { id: 1, selectedAnswers: [3], duration: 1000, isStar: false, answerTime: T - 1000 }
  const unanswered = { id: 2, textualAnswers: [], duration: 0, isStar: false, answerTime: 0 }
  await AsyncStorage.setItem(
    KEY,
    JSON.stringify({ lastAnswerTime: T - 1000, runningTime: 1000, studentExamSessionId: 5, writtenAt: Date.now(), questions: [question, unanswered] })
  )
  const ref = await render()
  expect(ref.current.answers[1]).toEqual([3])
  expect(ref.current.textAnswers[2]).toEqual([''])
  expect(ref.current.currentQuestionIndex).toBe(1)
  // Another question's answer never goes below what the recovered sheet already counted, also after a refusal.
  expect(ref.current.questions[0]).toMatchObject({ selectedAnswers: [3], duration: 1000 })
  mockAnswer.mockResolvedValueOnce({ data: { status: 0 } })
  await act(async () => {
    await ref.current.sendCurrent(q2)
    await ref.current.sendCurrent(q2)
  })
  const resent = mockAnswer.mock.calls[1][1]
  expect(resent.questions[0]).toMatchObject({ selectedAnswers: [3], duration: 1000, answerTime: T })
  expect(resent.runningTime).toBeGreaterThanOrEqual(1000)
})

it('ends a visit when the student leaves, also if they come back', async () => {
  await render()
  const isSameVisit = ref.current.trackVisit()
  expect(isSameVisit()).toBe(true)
  await focus(false)
  expect(isSameVisit()).toBe(false)
  await focus(true)
  expect(isSameVisit()).toBe(false)
  expect(ref.current.trackVisit()()).toBe(true)
})

it('ends a visit on a restart', async () => {
  await render()
  const isSameVisit = ref.current.trackVisit()
  await act(async () => {
    await eventHandler(ExamEvent.RestartExam)()
  })
  await settle()
  expect(isSameVisit()).toBe(false)
})

it('is away from a quiz when another one is open', async () => {
  await render()
  const { isAway } = ref.current
  expect(isAway()).toBe(false)
  mockRoute.params.code = 'OTHER'
  await focus(true)
  expect(isAway()).toBe(true)
  mockRoute.params.code = 'AB12C'
})

it.each([
  ['a timeout', { code: 'ECONNABORTED' }, null],
  ['a lost connection', new Error('Network Error'), null],
  ['an already finished quiz', { response: { status: 420 } }, { studentExamSessionId: 5 }]
])('opens the result only when the quiz is finished: %s', async (_, error, expected) => {
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  mockFinish.mockRejectedValueOnce(error)
  await render()
  expect(await ref.current.finishQuiz()).toEqual(expected)
  expect(mockFinish).toHaveBeenCalledWith('AB12C', undefined, { timeout: 20000 })
  jest.mocked(console.warn).mockRestore()
})

it('does not count a saved text answer that the editor only shows again', async () => {
  const saved = { ...q2, textualAnswers: ['abc'] }
  mockGetQuestions.mockResolvedValue({ data: { data: { examId: 9, studentExamSessionId: 5,
    status: ExamStatus.InProgress, questionGroups: [{ questions: [q1, saved] }] } } })
  const ref = await render()
  act(() => ref.current.changeTextual(saved, () => ['<p>abc</p>']))
  await settle()
  expect(await stored()).toBeNull()
})

it('counts a real edit of a saved text answer', async () => {
  const saved = { ...q2, textualAnswers: ['abc'] }
  mockGetQuestions.mockResolvedValue({ data: { data: { examId: 9, studentExamSessionId: 5,
    status: ExamStatus.InProgress, questionGroups: [{ questions: [q1, saved] }] } } })
  const ref = await render()
  act(() => ref.current.changeTextual(saved, () => ['<p><strong>abc</strong></p>']))
  await settle()
  expect((await stored()).questions[1].textualAnswers).toEqual(['<p><strong>abc</strong></p>'])
})

it.each([500, 409, 423])('does not open the result when Finish fails with %s', async status => {
  const ref = await render()
  mockFinish.mockRejectedValueOnce({ response: { status } })
  expect(await ref.current.finishQuiz()).toBeNull()
})

it('finishes the quiz', async () => {
  mockFinish.mockResolvedValueOnce({ data: { data: { studentExamSessionId: 8 } } })
  await render()
  expect(await ref.current.finishQuiz()).toEqual({ studentExamSessionId: 8 })
})

it('marks only answers the server does not have as unsent after reopening', async () => {
  const saved = { ...q1, selectedAnswers: [3], duration: 1000, answerTime: new Date(T - 5000).toISOString() }
  mockGetQuestions.mockResolvedValue({
    data: { data: { examId: 9, studentExamSessionId: 5, status: ExamStatus.InProgress, questionGroups: [{ questions: [saved, q2] }] } }
  })
  await AsyncStorage.setItem(
    KEY,
    JSON.stringify({
      lastAnswerTime: T - 1000,
      runningTime: 2000,
      studentExamSessionId: 5,
      writtenAt: Date.now(),
      questions: [
        { id: 1, selectedAnswers: [3], duration: 1000, isStar: false, answerTime: T - 5000 },
        { id: 2, textualAnswers: ['abc'], duration: 1000, isStar: false, answerTime: T - 1000 }
      ]
    })
  )
  await render()
  expect(ref.current.questions.map(q => !!q.isUnsent)).toEqual([false, true])
})

it('does not let an older load replace a newer one', async () => {
  const first = holdFirstLoad()
  await render()
  await focus(false)
  await focus(true)
  act(() => ref.current.changeSelected(q1, () => [2]))
  first.resolve({ data: { data: { examId: 9, studentExamSessionId: 5, status: ExamStatus.InProgress, questionGroups: [] } } })
  await settle()
  expect(ref.current.questions).toHaveLength(2)
  expect(ref.current.answers[1]).toEqual([2])
  expect(ref.current.loading).toBe(false)
})

it('stays silent when an older load fails', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  const first = holdFirstLoad()
  await render()
  await focus(false)
  first.reject(new Error('Network Error'))
  await settle()
  expect(mockToast.error).not.toHaveBeenCalled()
  expect(mockNavigation.goBack).not.toHaveBeenCalled()
  jest.mocked(console.error).mockRestore()
})

it('has no spinner on Next after reopening', async () => {
  await render()
  act(() => ref.current.setNextLoading(true))
  await focus(false)
  await focus(true)
  expect(ref.current.nextLoading).toBe(false)
})

it("forgets the old attempt's answers on a restart", async () => {
  const ref = await render()
  act(() => ref.current.changeSelected(q1, () => [2]))
  await settle()
  await act(async () => {
    await eventHandler(ExamEvent.RestartExam)()
  })
  await settle()
  expect(await stored()).toBeNull()
})

it.each([
  [ExamStatus.Completed, true],
  [ExamStatus.InProgress, false]
])('tells whether the quiz had already ended (status %s)', async (status, ended) => {
  mockAnswer.mockResolvedValue({ data: { status: 1, data: { status } } })
  const ref = await render()
  act(() => ref.current.changeSelected(q1, () => [2]))
  let sent!: Awaited<ReturnType<typeof ref.current.sendCurrent>>
  await act(async () => {
    sent = await ref.current.sendCurrent(q1)
  })
  expect(sent.isQuizEnded).toBe(ended)
})
