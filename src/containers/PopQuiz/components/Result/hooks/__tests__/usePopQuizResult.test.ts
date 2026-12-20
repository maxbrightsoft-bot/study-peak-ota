import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import usePopQuizResult, { RESULT_REFRESH_DELAY_MS } from '../usePopQuizResult'

const mockT = (key: string) => key
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }))
let mockFocused = true
let mockParams: Record<string, unknown> = {}
jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({ params: mockParams }),
  useIsFocused: () => mockFocused
}))
jest.mock('@/navigators/RouteName', () => ({ Routes: { Auth: {} } }))
jest.mock('@/navigators/NavigationHelpers', () => ({ navigate: jest.fn() }))
jest.mock('@/utils/helpers', () => ({ toast: { error: jest.fn() } }))
const { toast } = jest.requireMock('@/utils/helpers')
jest.mock('@/utils/constants', () => ({ STUDENT_URL: '' }))
jest.mock('@/utils/storage', () => ({ removeDataStorage: jest.fn() }))
jest.mock('@/containers/PopQuiz/helpers', () => ({ navigateToPopQuizList: jest.fn() }))
jest.mock('@/containers/PopQuiz/components/Take/hooks/usePopQuizBackup', () => ({ popQuizBackupKey: jest.fn() }))
jest.mock('@/containers/DoExam/apiClients', () => ({ getExamResult: jest.fn(), restartExamApi: jest.fn() }))
const { getExamResult: mockGet } = jest.requireMock('@/containers/DoExam/apiClients')

const ref = {} as { current: ReturnType<typeof usePopQuizResult> }
const Host = () => {
  ref.current = usePopQuizResult()
  return null
}
let root: ReturnType<typeof create>
const wait = (ms = 0) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)))

beforeEach(() => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  jest.spyOn(console, 'error').mockImplementation(() => {})
  mockFocused = true
  mockParams = { code: 'AB12C', studentExamSessionId: 5 }
  mockGet.mockResolvedValue({ data: { data: { score: 0 } } })
})
afterEach(() => {
  act(() => root.unmount())
  jest.useRealTimers()
  jest.restoreAllMocks()
})
const open = async () => {
  act(() => {
    root = create(createElement(Host))
  })
  await wait()
}
const rerender = async () => {
  act(() => root.update(createElement(Host)))
  await wait()
}

it('loads once for a normal result', async () => {
  await open()
  await wait(RESULT_REFRESH_DELAY_MS * 2)
  expect(mockGet).toHaveBeenCalledTimes(1)
})

it('loads again after a late answer is scored, without a spinner', async () => {
  mockParams = { ...mockParams, refreshAt: 1 }
  await open()
  mockGet.mockReturnValueOnce(new Promise(resolve => setTimeout(() => resolve({ data: { data: { score: 2 } } }), 100)))
  await wait(RESULT_REFRESH_DELAY_MS)
  expect(mockGet).toHaveBeenCalledTimes(2)
  expect(ref.current.loading).toBe(false)
  await wait(100)
  expect(ref.current.resultData).toEqual({ score: 2 })
})

it('loads again when the student comes back to it', async () => {
  await open()
  mockFocused = false
  await rerender()
  mockFocused = true
  await rerender()
  expect(mockGet).toHaveBeenCalledTimes(2)
})

it("never shows another quiz's result", async () => {
  await open()
  expect(ref.current.resultData).toEqual({ score: 0 })
  mockParams = { code: 'OTHER', studentExamSessionId: 6 }
  mockGet.mockRejectedValueOnce({ response: { status: 420 } })
  await rerender()
  expect(ref.current.resultData).toBeNull()
})

it('keeps the shown result when a silent refresh fails', async () => {
  mockParams = { ...mockParams, refreshAt: 1 }
  await open()
  mockGet.mockRejectedValueOnce(new Error('Network Error'))
  await wait(RESULT_REFRESH_DELAY_MS)
  expect(ref.current.resultData).toEqual({ score: 0 })
  expect(toast.error).not.toHaveBeenCalled()
})

it('ignores a late result of another attempt', async () => {
  let finish!: (value: unknown) => void
  mockGet.mockReturnValueOnce(new Promise(resolve => (finish = resolve)))
  await open()
  mockParams = { code: 'AB12C', studentExamSessionId: 6 }
  mockGet.mockResolvedValueOnce({ data: { data: { score: 2 } } })
  await rerender()
  await act(async () => finish({ data: { data: { score: 1 } } }))
  expect(ref.current.resultData).toEqual({ score: 2 })
})

it('shows the error again when the first load failed', async () => {
  mockGet.mockRejectedValue(new Error('Network Error'))
  await open()
  mockFocused = false
  await rerender()
  mockFocused = true
  await rerender()
  expect(toast.error).toHaveBeenCalledTimes(2)
})

it('loads with a spinner when the student returns to an attempt whose other attempt failed', async () => {
  await open()
  mockParams = { code: 'AB12C', studentExamSessionId: 6 }
  mockGet.mockRejectedValueOnce(new Error('Network Error'))
  await rerender()
  mockParams = { code: 'AB12C', studentExamSessionId: 5 }
  mockGet.mockReturnValueOnce(new Promise(() => {}))
  await rerender()
  expect(ref.current.resultData).toBeNull()
  expect(ref.current.loading).toBe(true)
})

it('keeps a slow first result when the silent refresh fails first', async () => {
  let finish!: (value: unknown) => void
  mockParams = { ...mockParams, refreshAt: 1 }
  mockGet.mockReturnValueOnce(new Promise(resolve => (finish = resolve)))
  await open()
  mockGet.mockRejectedValueOnce(new Error('Network Error'))
  await wait(RESULT_REFRESH_DELAY_MS)
  expect(ref.current.loading).toBe(true)
  await act(async () => finish({ data: { data: { score: 3 } } }))
  expect(ref.current.resultData).toEqual({ score: 3 })
  expect(ref.current.loading).toBe(false)
})
