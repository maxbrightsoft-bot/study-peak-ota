import { createElement } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, create } from 'react-test-renderer'
import { isBackupKeyActive, runBackupFlight } from '@/utils/helpers/answerBackup'
import { PopQuizSheet } from '../../popQuizSheet'
import usePopQuizBackup from '../usePopQuizBackup'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('@/containers/DoExam/apiClients', () => ({ answerQuestionExam: jest.fn() }))
const { answerQuestionExam: mockAnswer } = jest.requireMock('@/containers/DoExam/apiClients')
jest.mock('@/services/offlineSync', () => ({ deliverBackup: jest.fn() }))
const { deliverBackup: mockDeliver } = jest.requireMock('@/services/offlineSync')
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: { getState: () => ({ user: { id: 7, academyDomain: 'acme' }, selectedAcademy: { id: 1 } }) }
}))

const KEY = 'rc.1.AB12C.7'
const DELIVERED = { data: { status: 1, data: {} } }

const sheetAt = (time: number, selected: number[] = [1]): PopQuizSheet => ({
  lastAnswerTime: time,
  runningTime: 1000,
  studentExamSessionId: 5,
  questions: [{ id: 1, selectedAnswers: selected, duration: 1000, isStar: false, answerTime: time }]
})
const stored = async () => JSON.parse((await AsyncStorage.getItem(KEY)) || 'null')
const store = (value: object) => AsyncStorage.setItem(KEY, JSON.stringify({ writtenAt: Date.now(), ...value }))

type Props = Parameters<typeof usePopQuizBackup>[0]
const mounted: ReturnType<typeof create>[] = []
const render = (initial: Partial<Props> = {}) => {
  const ref = {} as { current: ReturnType<typeof usePopQuizBackup> }
  const Host = (props: Props) => {
    ref.current = usePopQuizBackup(props)
    return null
  }
  const props = { code: 'AB12C', isFocused: true, ...initial }
  let root!: ReturnType<typeof create>
  act(() => {
    root = create(createElement(Host, props))
  })
  mounted.push(root)
  return { ref, rerender: (next: Partial<Props>) => act(() => root.update(createElement(Host, { ...props, ...next }))) }
}

beforeEach(async () => {
  jest.clearAllMocks()
  mockDeliver.mockResolvedValue('retry')
  mockAnswer.mockResolvedValue(DELIVERED)
  await AsyncStorage.clear()
})
afterEach(async () => {
  act(() => mounted.splice(0).forEach(root => root.unmount()))
  await new Promise(resolve => setTimeout(resolve, 0))
})

it('saves each tap with its time and what it replaced', async () => {
  const { ref } = render()
  await ref.current.saveTap(sheetAt(1000, [1]))
  await ref.current.saveTap(sheetAt(2000, [2]))
  const backup = await stored()
  expect(backup.lastAnswerTime).toBe(2000)
  expect(backup.earlier[0].lastAnswerTime).toBe(1000)
})

it('sends the tap time and removes the backup when delivered', async () => {
  const { ref } = render()
  await ref.current.saveTap(sheetAt(1000))
  await ref.current.send(sheetAt(1000))
  expect(mockAnswer).toHaveBeenCalledWith('AB12C', expect.objectContaining({ lastAnswerTime: 1000 }), undefined, undefined, expect.anything())
  expect(await stored()).toBeNull()
  expect(ref.current.getUnsent()).toBeNull()
})

it('gives up on a send after 20 seconds', async () => {
  const { ref } = render()
  await ref.current.send(sheetAt(1000))
  expect(mockAnswer).toHaveBeenCalledWith('AB12C', expect.anything(), undefined, undefined, { timeout: 20000 })
})

it('keeps the answer for another try after a timeout', async () => {
  mockAnswer.mockRejectedValue({ code: 'ECONNABORTED', message: 'timeout' })
  const { ref } = render()
  await ref.current.saveTap(sheetAt(1000))
  await expect(ref.current.send(sheetAt(1000))).rejects.toMatchObject({ code: 'ECONNABORTED' })
  expect(await stored()).toMatchObject({ lastAnswerTime: 1000 })
  expect((await stored()).rejected).toBeUndefined()
  expect(ref.current.getUnsent()?.lastAnswerTime).toBe(1000)
})

it('keeps the backup when the send fails', async () => {
  mockAnswer.mockRejectedValue(new Error('Network Error'))
  const { ref } = render()
  await ref.current.saveTap(sheetAt(1000))
  await expect(ref.current.send(sheetAt(1000))).rejects.toThrow('Network Error')
  expect(await stored()).toMatchObject({ lastAnswerTime: 1000 })
  expect((await stored()).rejected).toBeUndefined()
  expect(ref.current.getUnsent()?.lastAnswerTime).toBe(1000)
})

it('sends the in-time answer when a later tap is refused', async () => {
  mockAnswer.mockRejectedValue({ response: { status: 420, data: { errorKey: 'ExamHasFinished', examEndTime: 1500 } } })
  let delivered: any
  mockDeliver.mockImplementation(async () => {
    delivered = await stored()
    return 'delivered'
  })
  const { ref } = render()
  await ref.current.saveTap(sheetAt(1000, [1]))
  await ref.current.saveTap(sheetAt(2000, [2]))
  await expect(ref.current.send(sheetAt(2000, [2]))).rejects.toMatchObject({ response: { status: 420 } })
  expect(delivered).toMatchObject({ lastAnswerTime: 1000, questions: [{ selectedAnswers: [1] }] })
})

it('keeps a tap made while sending', async () => {
  let resolveSend!: (value: unknown) => void
  mockAnswer.mockReturnValue(new Promise(resolve => (resolveSend = resolve)))
  const { ref } = render()
  await ref.current.saveTap(sheetAt(1000))
  const sending = ref.current.send(sheetAt(1000))
  await ref.current.saveTap(sheetAt(2000, [2]))
  resolveSend(DELIVERED)
  await sending
  expect((await stored()).lastAnswerTime).toBe(2000)
  expect(ref.current.getUnsent()?.lastAnswerTime).toBe(2000)
})

it('keeps a tap made while a finished send is being cleared', async () => {
  const { ref } = render()
  await ref.current.saveTap(sheetAt(1000))
  const read = await AsyncStorage.getItem(KEY)
  let release!: (value: string | null) => void
  jest.mocked(AsyncStorage.getItem).mockReturnValueOnce(new Promise(resolve => (release = resolve)))
  const sending = ref.current.send(sheetAt(1000))
  await new Promise(resolve => setTimeout(resolve, 0))
  const saving = ref.current.saveTap(sheetAt(2000, [2]))
  await new Promise(resolve => setTimeout(resolve, 0))
  release(read)
  await Promise.all([sending, saving])
  expect((await stored())?.lastAnswerTime).toBe(2000)
})

it('sends after 3 seconds when a background send hangs', async () => {
  const { ref } = render()
  let finish!: (outcome: 'retry') => void
  const background = runBackupFlight(KEY, () => new Promise(resolve => (finish = resolve)))
  jest.useFakeTimers()
  try {
    const sending = ref.current.send(sheetAt(1000))
    await jest.advanceTimersByTimeAsync(2999)
    expect(mockAnswer).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    expect(mockAnswer).toHaveBeenCalled()
    await sending
  } finally {
    jest.useRealTimers()
    finish('retry')
    await background
  }
})

it('forgets a sheet refused for another reason', async () => {
  mockAnswer.mockResolvedValue({ data: { status: 0 } })
  const { ref } = render()
  await ref.current.saveTap(sheetAt(1000))
  await ref.current.send(sheetAt(1000))
  expect((await stored()).rejected).toBe(true)
  expect(ref.current.getUnsent()).toBeNull()
})

it('remembers a refused sheet until a later one is delivered', async () => {
  mockAnswer.mockResolvedValueOnce({ data: { status: 0 } })
  const { ref } = render()
  await ref.current.saveTap(sheetAt(1000))
  await ref.current.send(sheetAt(1000))
  expect(ref.current.getRefused()?.lastAnswerTime).toBe(1000)
  await ref.current.send(sheetAt(2000))
  expect(ref.current.getRefused()).toBeNull()
})

it('does not remember a sheet refused for its time', async () => {
  mockAnswer.mockRejectedValue({ response: { status: 420, data: { errorKey: 'ExamHasFinished', examEndTime: 500 } } })
  const { ref } = render()
  await ref.current.saveTap(sheetAt(1000))
  await expect(ref.current.send(sheetAt(1000))).rejects.toBeDefined()
  expect(ref.current.getRefused()).toBeNull()
})

it('forgets a refused sheet when the screen loses focus', async () => {
  mockAnswer.mockResolvedValue({ data: { status: 0 } })
  const { ref, rerender } = render()
  await ref.current.send(sheetAt(1000))
  rerender({ isFocused: false })
  expect(ref.current.getRefused()).toBeNull()
})

it('hands the backup to the app sync when the screen loses focus', async () => {
  const { ref, rerender } = render()
  await ref.current.saveTap(sheetAt(1000))
  expect(isBackupKeyActive(KEY)).toBe(true)
  rerender({ isFocused: false })
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(isBackupKeyActive(KEY)).toBe(false)
  expect(mockDeliver).toHaveBeenCalledWith(KEY)
  expect((await stored()).lastAnswerTime).toBe(1000)
})

it('stops waiting for a slow flush after 3 seconds', async () => {
  mockDeliver.mockReturnValue(new Promise(() => {}))
  const { ref } = render()
  jest.useFakeTimers()
  try {
    let done = false
    ref.current.flush().then(() => (done = true))
    await jest.advanceTimersByTimeAsync(2999)
    expect(done).toBe(false)
    await jest.advanceTimersByTimeAsync(1)
    expect(done).toBe(true)
  } finally {
    jest.useRealTimers()
  }
})

it("recovers only the same attempt's unsent sheet", async () => {
  await store(sheetAt(1000))
  const { ref } = render()
  expect(await ref.current.recover(6)).toBeNull()
  expect(await ref.current.recover(5)).toMatchObject({ lastAnswerTime: 1000 })
  expect(ref.current.getUnsent()?.lastAnswerTime).toBe(1000)
})

it('recovers a sheet that a slow send delivers after the quiz is loaded', async () => {
  await store(sheetAt(1000))
  const { ref } = render()
  await ref.current.deliver()
  // The quiz is loaded here, without this answer; then the slow send succeeds.
  await AsyncStorage.removeItem(KEY)
  expect(await ref.current.recover(5)).toMatchObject({ lastAnswerTime: 1000 })
})

it('does not recover a sheet refused after the quiz is loaded', async () => {
  await store(sheetAt(1000))
  const { ref } = render()
  await ref.current.deliver()
  await store({ ...sheetAt(1000), rejected: true })
  expect(await ref.current.recover(5)).toBeNull()
})

it('sends newer answers after an older background send', async () => {
  let finish!: (outcome: 'delivered') => void
  const { ref } = render()
  const background = runBackupFlight(KEY, () => new Promise(resolve => (finish = resolve)))
  const flushing = ref.current.flush()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(mockDeliver).not.toHaveBeenCalled()
  finish('delivered')
  await Promise.all([background, flushing])
  expect(mockDeliver).toHaveBeenCalledWith(KEY)
})

it('ignores a refusal that arrives after the quiz was reopened', async () => {
  let refuse!: (value: unknown) => void
  mockAnswer.mockReturnValueOnce(new Promise(resolve => (refuse = resolve)))
  const { ref } = render()
  const sending = ref.current.send(sheetAt(1000))
  await new Promise(resolve => setTimeout(resolve, 0))
  await ref.current.recover(5)
  refuse({ data: { status: 0 } })
  await sending
  expect(ref.current.getRefused()).toBeNull()
})

it('does not recover after the screen is left', async () => {
  await store(sheetAt(1000))
  const { ref, rerender } = render()
  const read = await AsyncStorage.getItem(KEY)
  let release!: (value: string | null) => void
  jest.mocked(AsyncStorage.getItem).mockReturnValueOnce(new Promise(resolve => (release = resolve)))
  const recovering = ref.current.recover(5)
  rerender({ isFocused: false })
  release(read)
  expect(await recovering).toBeNull()
  expect(ref.current.getUnsent()).toBeNull()
})

it('does not recover a refused sheet', async () => {
  await store({ ...sheetAt(1000), rejected: true })
  const { ref } = render()
  expect(await ref.current.recover(5)).toBeNull()
})

it('discards the backup on a restart', async () => {
  const { ref } = render()
  await ref.current.saveTap(sheetAt(1000))
  await ref.current.discard()
  expect(await stored()).toBeNull()
  expect(ref.current.getUnsent()).toBeNull()
})

it('saves nothing without a code', async () => {
  const { ref } = render({ code: undefined })
  await ref.current.saveTap(sheetAt(1000))
  expect(await AsyncStorage.getAllKeys()).toEqual([])
})
