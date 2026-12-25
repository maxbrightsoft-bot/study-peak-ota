import { createElement } from 'react'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { getResults, getStudentExamResultPercentages } from '../../apiClients'
import { getLatestSessionApi } from '@/containers/ExamResult/apiClients'
import { showBlankAttemptNotice } from '@/utils/blankAttempt'
import { ExamSessionType, ExamStatus } from '@/utils/enums'
import { getCheckStatusExam } from '@/services/api/examService'
import useLiveResult from '../useLiveResult'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
jest.mock('@/utils/helpers', () => ({ toast: { error: jest.fn() }, getErrorMessage: () => '' }))
jest.mock('@/navigators/NavigationHelpers', () => ({ navigate: jest.fn() }))
jest.mock('@/navigators/RouteName', () => ({ Routes: { Auth: { Home: 'Home' } } }))
jest.mock('../../apiClients', () => ({ getResults: jest.fn(), getStudentExamResultPercentages: jest.fn() }))
jest.mock('@/services/api/examService', () => ({ getCheckStatusExam: jest.fn() }))
jest.mock('@/containers/ExamResult/apiClients', () => ({ getLatestSessionApi: jest.fn() }))

const mockResults = getResults as jest.Mock
const mockPercentages = getStudentExamResultPercentages as jest.Mock
const mockLatest = getLatestSessionApi as jest.Mock
const mockStatus = getCheckStatusExam as jest.Mock
const calculated = (isCalculatedResults: boolean) => ({ data: { data: { isCalculatedResults } } })

const blank = {
  isSelected: false,
  studentTotalAttemptTime: 2,
  studentExamSessionId: 12,
  studentAttemptNumber: 1,
  status: ExamStatus.Completed,
  examSessionType: ExamSessionType.Default,
  questions: [{ selectedAnswers: [], textualAnswers: null, duration: 0 }]
}
const latest = { studentExamSessionId: 12, studentAttemptNumber: 1, isLate: true, lateStatus: ExamStatus.Completed }

type Live = ReturnType<typeof useLiveResult>
type Props = { studentExamSessionId: number; hasPendingAnswers?: () => boolean }

const render = async (first: Partial<Props> = {}) => {
  const ref: { current?: Live; renderer?: ReactTestRenderer } = {}
  const Host = (props: Props) => {
    ref.current = useLiveResult({ examCode: 'ABCDE', ...props })
    return null
  }
  await act(async () => {
    ref.renderer = create(createElement(Host, { studentExamSessionId: 12, ...first }))
  })
  const change = (props: Props) => act(async () => ref.renderer!.update(createElement(Host, props)))
  return { live: () => ref.current!, change, close: () => act(async () => ref.renderer!.unmount()) }
}

const shows = (live: Live) => showBlankAttemptNotice(live.resultData, live.latestAttempt)

const deferred = () => {
  let resolve!: (value: unknown) => void
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve }
}

beforeEach(() => {
  jest.clearAllMocks()
  mockPercentages.mockResolvedValue({ data: { score: 0 } })
  mockResults.mockResolvedValue({ data: blank })
  mockLatest.mockResolvedValue({ data: latest })
  mockStatus.mockResolvedValue(calculated(true))
})

describe('useLiveResult: the latest attempt for the blank-attempt notice', () => {
  it.each([
    ['hangs', () => new Promise(() => {})],
    ['fails', () => Promise.reject(new Error('down'))]
  ])('leaves the score on screen when results/latest %s', async (_, answer) => {
    mockLatest.mockImplementation(answer)
    const { live } = await render()
    expect(live().isLoading).toBe(false)
    expect(live().isError).toBe(false)
    expect(live().examResult?.score).toBe(0)
    expect(shows(live())).toBe(false)
  })

  it.each([
    ['a first attempt', { isSelected: true }],
    ['an attempt with answers', { questions: [{ selectedAnswers: [2], textualAnswers: null }] }]
  ])('does not ask for %s', async (_, change) => {
    mockResults.mockResolvedValue({ data: { ...blank, ...change } })
    await render()
    expect(mockLatest).not.toHaveBeenCalled()
  })

  it('shows the notice when the late answer arrives', async () => {
    const answer = deferred()
    mockLatest.mockReturnValue(answer.promise)
    const { live } = await render()
    expect(mockLatest).toHaveBeenCalledWith('ABCDE')
    expect(shows(live())).toBe(false)
    await act(async () => answer.resolve({ data: latest }))
    expect(shows(live())).toBe(true)
  })

  it('ignores the answer of an earlier session', async () => {
    const answer = deferred()
    mockLatest.mockReturnValue(answer.promise)
    const { live, change } = await render()
    mockResults.mockResolvedValue({ data: { ...blank, studentExamSessionId: 13, isSelected: true } })
    await change({ studentExamSessionId: 13 })
    await act(async () => answer.resolve({ data: latest }))
    expect(live().latestAttempt).toBeUndefined()
  })
})

describe('useLiveResult: a score that is not final yet', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())
  const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })

  it('is loaded once when the server has calculated everything', async () => {
    const { live } = await render()
    expect(live().isSettled).toBe(true)
    await pass(10000)
    expect(mockResults).toHaveBeenCalledTimes(1)
    expect(mockStatus).toHaveBeenCalledTimes(1)
  })

  it('is loaded again, without the loading screen, when the calculation is done', async () => {
    mockStatus.mockResolvedValue(calculated(false))
    mockPercentages.mockResolvedValue({ data: { score: 4 } })
    const { live } = await render()
    expect(live().examResult?.score).toBe(4)
    expect(live().isLoading).toBe(false)
    expect(live().isSettled).toBe(false)
    mockPercentages.mockResolvedValue({ data: { score: 8 } })
    await pass(2000)
    expect(live().examResult?.score).toBe(4)
    mockStatus.mockResolvedValue(calculated(true))
    await pass(2000)
    expect(live().examResult?.score).toBe(8)
    expect(live().isSettled).toBe(true)
    expect(live().isLoading).toBe(false)
  })

  it('waits for the answers still on the phone, also when the server knows of none', async () => {
    let isPending = true
    const { live } = await render({ hasPendingAnswers: () => isPending })
    expect(live().isSettled).toBe(false)
    mockPercentages.mockResolvedValue({ data: { score: 8 } })
    isPending = false
    await pass(2000)
    expect(live().examResult?.score).toBe(8)
    expect(live().isSettled).toBe(true)
  })

  it('stops asking after a minute and never calls the score final', async () => {
    mockStatus.mockRejectedValue(new Error('down'))
    const { live } = await render()
    await pass(70000)
    const asked = mockStatus.mock.calls.length
    expect(live().isSettled).toBe(false)
    expect(live().isError).toBe(false)
    await pass(20000)
    expect(mockStatus).toHaveBeenCalledTimes(asked)
  })

  it('stops asking when the dialog is closed', async () => {
    mockStatus.mockResolvedValue(calculated(false))
    const { close } = await render()
    await close()
    await pass(20000)
    expect(mockStatus).toHaveBeenCalledTimes(1)
    expect(mockResults).toHaveBeenCalledTimes(1)
  })
})
