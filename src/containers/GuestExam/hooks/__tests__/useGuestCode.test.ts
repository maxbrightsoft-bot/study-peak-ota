import { createElement } from 'react'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { getGuestSession } from '../../utils/guestSession'
import useGuestCode from '../useGuestCode'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('react-i18next', () => {
  const t = (key: string) => key
  return { useTranslation: () => ({ t }) }
})
jest.mock('@/utils/helpers', () => ({ getErrorMessage: () => 'generic' }))
const mockNavigation = { navigate: jest.fn(), setParams: jest.fn() }
const mockRoute = { params: {} }
jest.mock('@react-navigation/native', () => {
  const { useEffect } = jest.requireActual('react')
  return { useNavigation: () => mockNavigation, useRoute: () => mockRoute, useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) }
})
jest.mock('../../apiClients', () => ({
  resumeGuestExamApi: jest.fn(),
  getGuestExamApi: jest.fn(),
  getGuestAcademyByIdApi: jest.fn(() => Promise.reject(new Error('no')))
}))
jest.mock('../../utils/guestAcademy', () => ({ loadGuestAcademy: () => Promise.resolve(undefined), saveGuestAcademy: jest.fn() }))
jest.mock('../../utils/guestDevice', () => ({
  clearGuestResumePointer: jest.fn(() => Promise.resolve()),
  getGuestDeviceKey: () => Promise.resolve('device'),
  loadGuestResumePointer: jest.fn(),
  peekGuestDeviceKey: () => Promise.resolve('device'),
  saveGuestResumePointer: jest.fn(() => Promise.resolve())
}))
jest.mock('../../utils/guestNavigation', () => ({ dropGuestState: () => Promise.resolve(), resumeOwnAttemptFirst: jest.fn() }))

const { resumeGuestExamApi, getGuestExamApi } = jest.requireMock('../../apiClients') as Record<string, jest.Mock>
const device = jest.requireMock('../../utils/guestDevice') as Record<string, jest.Mock>

let root: ReactTestRenderer | undefined
afterEach(() => act(() => root?.unmount()))

it.each([
  ['an older server', 'AB12C.k3x', undefined, 'AB12C.k3x'],
  ['attempt 1', 'AB12C.k3x', 1, 'AB12C.k3x'],
  ['attempt 2 after a lost retake response', 'AB12C.k3x', 2, 'AB12C.k3x#2'],
  ['attempt 2 again', 'AB12C.k3x#2', 2, 'AB12C.k3x#2'],
  ['attempt 2 from a pointer without a scope', undefined, 2, 'AB12C#2']
])('resumes %s on its own backup scope', async (_, saved, attemptNumber, backupScope) => {
  jest.clearAllMocks()
  const pointer = { code: 'AB12C', domain: 'acme', isLearningSpace: false, backupScope: saved }
  device.loadGuestResumePointer.mockResolvedValue(pointer)
  resumeGuestExamApi.mockResolvedValue({ data: { accessToken: 'tok', maskedFullName: 'G*', exam: { code: 'AB12C' }, attemptNumber } })
  const Host = () => {
    useGuestCode()
    return null
  }
  await act(async () => {
    root = create(createElement(Host))
  })
  await act(() => new Promise(resolve => setTimeout(resolve, 0)))

  expect(getGuestSession()).toEqual(expect.objectContaining({ token: 'tok', backupScope }))
  expect(device.saveGuestResumePointer.mock.calls).toEqual(backupScope === saved ? [] : [[{ ...pointer, backupScope }]])
  expect(mockNavigation.navigate).toHaveBeenCalledTimes(1)
})

it.each([
  [true, true],
  [undefined, undefined]
])('resume with showResult %s passes %s to the info screen', async (showResult, expected) => {
  jest.clearAllMocks()
  device.loadGuestResumePointer.mockResolvedValue({ code: 'AB12C', domain: 'acme', isLearningSpace: false, backupScope: 'AB12C.k3x' })
  resumeGuestExamApi.mockResolvedValue({ data: { accessToken: 'tok', maskedFullName: 'G*', exam: { code: 'AB12C' }, attemptNumber: 1, showResult } })
  const Host = () => {
    useGuestCode()
    return null
  }
  await act(async () => {
    root = create(createElement(Host))
  })
  await act(() => new Promise(resolve => setTimeout(resolve, 0)))

  expect(mockNavigation.navigate).toHaveBeenCalledWith('GUEST_INFO', expect.objectContaining({ resumed: true, showResult: expected }))
})

describe('handleConfirm', () => {
  const ref = {} as { current: ReturnType<typeof useGuestCode> }
  const confirmCode = async () => {
    jest.clearAllMocks()
    device.loadGuestResumePointer.mockResolvedValue(undefined)
    const Host = () => {
      ref.current = useGuestCode()
      return null
    }
    await act(async () => {
      root = create(createElement(Host))
    })
    await act(() => new Promise(resolve => setTimeout(resolve, 0)))
    act(() => {
      ref.current.handleSelectAcademy({ name: 'Acme', domain: 'acme', isLearningSpace: false })
      ref.current.handleChangeCode('AB12C')
    })
    await act(() => ref.current.handleConfirm())
  }

  it('a closed code shows its own message and stays on the code screen', async () => {
    getGuestExamApi.mockRejectedValue({ response: { status: 403, data: { message: 'ExamCodeClosed' } } })
    await confirmCode()
    expect(ref.current.error).toBe('guest_code_closed')
    expect(ref.current.isSubmitting).toBe(false)
    expect(mockNavigation.navigate).not.toHaveBeenCalled()
  })

  it('sends the device key, so a device with an attempt can still enter', async () => {
    getGuestExamApi.mockResolvedValue({ data: { code: 'AB12C' } })
    await confirmCode()
    expect(getGuestExamApi).toHaveBeenCalledWith(expect.objectContaining({ domain: 'acme' }), 'AB12C', 'device')
    expect(mockNavigation.navigate).toHaveBeenCalledWith('GUEST_INFO', expect.anything())
  })
})
