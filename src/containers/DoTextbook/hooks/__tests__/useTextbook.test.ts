import { createElement } from 'react'
import { BackHandler } from 'react-native'
import { act, create } from 'react-test-renderer'
import { ExamStatus } from '@/utils/enums'
import useTextbook from '../useTextbook'

jest.mock('../../apiClients', () => ({ getQuestionsTextbookApi: jest.fn() }))
const { getQuestionsTextbookApi: mockGet } = jest.requireMock('../../apiClients')
let mockSolvingProps: { reloadQuestions: () => Promise<boolean | void> }
jest.mock('../useTextbookSolving', () => ({
  __esModule: true,
  default: (props: typeof mockSolvingProps) => {
    mockSolvingProps = props
    return { handleResetTextbookSolving: () => {}, handleClearStorage: () => {}, recoverAnswers: () => Promise.resolve() }
  }
}))
jest.mock('../useTextbookTimer', () => ({ useTextbookTimer: () => ({ formattedTime: '' }) }))
jest.mock('../useTextbookPause', () => ({ __esModule: true, default: () => ({ isPaused: false, totalLocalPausedMs: 0, resetPause: () => {} }) }))
jest.mock('@/store/useAuthStore', () => ({ __esModule: true, default: () => ({ setLoading: () => {}, setLoadingWithoutOverlay: () => {} }) }))
jest.mock('@/navigators/NavigationHelpers', () => ({ navigate: jest.fn() }))
const mockNavigation = { addListener: () => () => {}, setParams: () => {} }
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useFocusEffect: (effect: () => void) => jest.requireActual('react').useEffect(() => (mockFocused ? effect() : undefined), [effect, mockFocused])
}))
/** A tab that stays mounted: false and a re-render is leaving it. */
let mockFocused = true
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('@/utils/helpers', () => ({
  formatMinutesToTime: () => '',
  getErrorMessage: () => 'error',
  hasAnyTextualAnswer: () => false,
  pauseAndResumeWithConflictRetry: jest.fn(),
  toast: { error: jest.fn(), info: jest.fn(), success: jest.fn(), dismiss: jest.fn() }
}))
jest.mock('@/hooks/useCountDownTimer', () => ({ __esModule: true, default: () => undefined }))
jest.mock('@/layouts/hooks/useTimer', () => ({ __esModule: true, default: () => ({ timers: [] }) }))
jest.mock('@/layouts/hooks/useAlarm', () => ({ __esModule: true, default: () => ({ handleStopAlarm: () => {}, alarmClockProps: {} }) }))
jest.mock('@/hooks/useServerTime', () => ({ __esModule: true, default: () => ({ getServerNow: () => Date.now() }) }))
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }))
const mockTracking = { track: jest.fn(), trackError: jest.fn() }
jest.mock('@/hooks/useActivityTracking', () => ({ useActivityTracking: () => mockTracking }))
jest.mock('@/services/offlineSync', () => ({ triggerOfflineSync: jest.fn() }))

const loaded = (ids: number[]) => ({
  data: { data: { id: 99, studentTextbookId: 5, status: ExamStatus.InProgress, questionGroups: [{ id: 1, questions: ids.map(id => ({ id, selectedAnswers: [] })) }] } }
})
const settle = () => act(async () => void (await new Promise(r => setTimeout(r, 20))))
let unmount: () => void
beforeEach(() => mockGet.mockReset())
const open = async () => {
  const hook = {} as { current: ReturnType<typeof useTextbook> }
  const Host = () => {
    hook.current = useTextbook({ textbookId: '99' })
    return null
  }
  act(() => {
    const root = create(createElement(Host))
    unmount = () => root.unmount()
  })
  await settle()
  return hook
}
const reload = async () => {
  let result: boolean | void = undefined
  await act(async () => {
    result = await mockSolvingProps.reloadQuestions()
  })
  return result
}
afterEach(() => act(() => unmount()))

describe('a reload while the student answers', () => {
  it.each([
    ['a 500', { response: { status: 500 } }],
    ['a 404', { response: { status: 404 } }],
    ['a network error', { code: 'ERR_NETWORK' }]
  ])('that fails with %s leaves the textbook on the screen', async (_, error) => {
    mockGet.mockResolvedValueOnce(loaded([1, 2, 3])).mockRejectedValueOnce(error)
    const hook = await open()
    expect(await reload()).toBe(false)
    expect(hook.current.isNotFoundTextbook).toBe(false)
    expect(hook.current.questionList).toHaveLength(3)
  })

  it('keeps the question the student is on, and goes to the first one when it is gone', async () => {
    mockGet.mockResolvedValueOnce(loaded([1, 2, 3])).mockResolvedValueOnce(loaded([1, 2, 3])).mockResolvedValueOnce(loaded([1, 3]))
    const hook = await open()
    act(() => hook.current.handleOpenAnswerSheet(2))
    expect(hook.current.currentQuestionId).toBe(2)
    expect(await reload()).toBe(true)
    expect(hook.current.currentQuestionId).toBe(2)
    await reload()
    expect(hook.current.currentQuestionId).toBe(1)
  })
})

it('the opening that fails shows the not-found view', async () => {
  mockGet.mockRejectedValueOnce({ response: { status: 500 } })
  const hook = await open()
  expect(hook.current.isNotFoundTextbook).toBe(true)
})

describe('more than one textbook', () => {
  const loadedAs = (id: number, ids: number[]) => ({
    data: { data: { id, studentTextbookId: id, status: ExamStatus.InProgress, questionGroups: [{ id: 1, questions: ids.map(q => ({ id: q, selectedAnswers: [] })) }] } }
  })
  let hook: { current: ReturnType<typeof useTextbook> }
  let show: (id: string) => Promise<void>
  beforeEach(() => {
    hook = {} as typeof hook
    let root: ReturnType<typeof create> | undefined
    const Host = ({ id }: { id: string }) => {
      hook.current = useTextbook({ textbookId: id })
      return null
    }
    show = async id => {
      act(() => {
        if (root) root.update(createElement(Host, { id }))
        else root = create(createElement(Host, { id }))
        unmount = () => root!.unmount()
      })
      await settle()
    }
  })
  const expectSecond = () => {
    expect(hook.current.textbook?.id).toBe(100)
    expect(hook.current.questionList.map(q => q.id)).toEqual([7, 8])
    expect(hook.current.isNotFoundTextbook).toBe(false)
    expect(hook.current.isLoadingQuestions).toBe(false)
  }

  it.each([['the opening', false], ['a reload', true]])('%s of the first comes late: the second stays on the screen', async (_, isReload) => {
    let answer!: (value: unknown) => void
    const late = new Promise(resolve => (answer = resolve))
    if (isReload) mockGet.mockResolvedValueOnce(loadedAs(99, [1, 2]))
    mockGet.mockReturnValueOnce(late).mockResolvedValueOnce(loadedAs(100, [7, 8]))
    await show('99')
    let reloaded: Promise<boolean | void> | undefined
    if (isReload) act(() => void (reloaded = mockSolvingProps.reloadQuestions()))
    await show('100')
    answer(loadedAs(99, [1, 2]))
    await settle()
    expectSecond()
    if (isReload) expect(await reloaded).toBe(false)
  })

  it('a send of the first that ends now does not reload it over the second', async () => {
    mockGet.mockResolvedValueOnce(loadedAs(99, [1, 2])).mockResolvedValueOnce(loadedAs(100, [7, 8])).mockResolvedValue(loadedAs(99, [1, 2]))
    await show('99')
    const { reloadQuestions } = mockSolvingProps
    await show('100')
    await act(async () => expect(await reloadQuestions()).toBe(false))
    expectSecond()
  })
})

it('a reload while the student answers has a time limit: it keeps the screen locked', async () => {
  mockGet.mockResolvedValue(loaded([1, 2]))
  await open()
  mockGet.mockClear()
  await reload()
  expect(mockGet.mock.calls).toEqual([[99, { timeout: 15_000 }]])
})

it('Android back is blocked while the questions load, not after leaving', async () => {
  const blockers = new Set<unknown>()
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((_: string, listener: unknown) => {
    blockers.add(listener)
    return { remove: () => blockers.delete(listener) }
  }) as any)
  let answer!: (value: unknown) => void
  mockGet.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
  let root: ReturnType<typeof create>
  const Host = () => {
    useTextbook({ textbookId: '99' })
    return null
  }
  act(() => {
    root = create(createElement(Host))
    unmount = () => root.unmount()
  })
  await settle()
  expect(blockers.size).toBe(1)
  answer(loaded([1]))
  await settle()
  expect(blockers.size).toBe(0)
  mockFocused = false
  act(() => root.update(createElement(Host)))
  await settle()
  expect(blockers.size).toBe(0)
  mockFocused = true
})
