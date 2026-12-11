import { createElement } from 'react'
import { AccessibilityInfo } from 'react-native'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { getGuestSession, guestBackupScope, setGuestSession } from '../../utils/guestSession'
import useGuestInfo from '../useGuestInfo'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('react-i18next', () => {
  const t = (key: string) => key
  return { useTranslation: () => ({ t }) }
})
jest.mock('@/utils/helpers', () => ({ getErrorMessage: () => 'generic' }))
jest.mock('@/store/useAuthStore', () => {
  const state = { pusher: undefined, subscribeChannel: jest.fn(), unsubscribeChannelSafe: jest.fn() }
  const useStore = (selector: (s: typeof state) => unknown) => selector(state)
  return { __esModule: true, default: Object.assign(useStore, { getState: () => state }) }
})
const mockNavigation = { replace: jest.fn(), popTo: jest.fn(), addListener: () => () => {} }
const mockRoute = {
  params: {
    exam: { code: 'AB12C', academyName: 'A', examTitle: 'E', totalQuestions: 1, durationMinutes: 1 },
    academy: { name: 'A', domain: 'acme', isLearningSpace: false }
  }
}
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation, useRoute: () => mockRoute }))
jest.mock('../../apiClients', () => ({
  endGuestExamApi: jest.fn(() => Promise.resolve()),
  joinGuestExamApi: jest.fn(),
  startGuestExamApi: jest.fn()
}))
jest.mock('../../utils/guestDevice', () => ({
  getGuestDeviceKey: () => Promise.resolve('device'),
  loadGuestResumePointer: () => Promise.resolve(undefined),
  saveGuestResumePointer: jest.fn(() => Promise.resolve())
}))
jest.mock('../../utils/guestPusher', () => ({ startGuestPusher: jest.fn(() => Promise.resolve()) }))
jest.mock('../../utils/guestNavigation', () => ({
  declineResumedAttempt: jest.fn(),
  handleGuestInfoBeforeRemove: jest.fn(),
  leaveGuestAttempt: jest.fn(),
  leaveGuestInfoScreen: jest.fn(() => Promise.resolve()),
  runAfterStart: (session: unknown, afterStart: (s: unknown) => Promise<unknown>) => afterStart(session)
}))

const api = jest.requireMock('../../apiClients') as Record<string, jest.Mock>
const { declineResumedAttempt } = jest.requireMock('../../utils/guestNavigation') as { declineResumedAttempt: jest.Mock }
const { saveGuestResumePointer } = jest.requireMock('../../utils/guestDevice') as { saveGuestResumePointer: jest.Mock }

const values = { fullName: 'Guest One', grade: 1 as const, schoolName: 'S', parentPhone: '01000000000', studentPhone: '', consent: true }
const SCOPE = guestBackupScope('AB12C', values.fullName, values.parentPhone)
const closed = { response: { status: 409, data: { message: 'GuestAttemptClosed', canRetake: true, nextAttemptNumber: 2 } } }
const started = (attemptNumber?: number) => ({ data: { accessToken: 'tok', expiresAt: '', attemptNumber } })

const ref: { current: ReturnType<typeof useGuestInfo> } = { current: undefined as never }
let root: ReactTestRenderer | undefined
let screenReaderListener: (isOn: boolean) => void = () => {}
const advance = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms))
const submit = async () => {
  await act(async () => {
    await ref.current.formik.setValues(values)
  })
  await act(() => ref.current.formik.submitForm())
}

beforeEach(async () => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  api.startGuestExamApi.mockReset()
  api.endGuestExamApi.mockResolvedValue(undefined)
  api.joinGuestExamApi.mockResolvedValue({ data: { data: {} } })
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((_, listener) => {
    screenReaderListener = listener as unknown as typeof screenReaderListener
    return { remove: () => {} } as never
  })
  setGuestSession({ token: 'old', code: 'AB12C', domain: 'acme', isLearningSpace: false })
  const Host = () => {
    ref.current = useGuestInfo()
    return null
  }
  act(() => {
    root = create(createElement(Host))
  })
  await advance(0)
})
afterEach(() => {
  act(() => root?.unmount())
  jest.useRealTimers()
})

describe('start', () => {
  it.each([
    [undefined, SCOPE],
    [1, SCOPE],
    [2, `${SCOPE}#2`]
  ])('attempt %s gets its own backup scope, in the session and the resume pointer', async (attemptNumber, backupScope) => {
    api.startGuestExamApi.mockResolvedValue(started(attemptNumber))
    await submit()

    expect(api.startGuestExamApi.mock.calls[0][2]).not.toHaveProperty('retake')
    expect(getGuestSession()).toEqual(expect.objectContaining({ token: 'tok', backupScope }))
    expect(saveGuestResumePointer).toHaveBeenCalledWith(expect.objectContaining({ backupScope }))
    expect(mockNavigation.replace).toHaveBeenCalledWith('GUEST_EXAM', { examCode: 'AB12C' })
  })
})

describe('showResult', () => {
  it('start with showResult opens the result and does not join', async () => {
    api.startGuestExamApi.mockResolvedValue({ data: { accessToken: 'tok', expiresAt: '', attemptNumber: 2, showResult: true } })
    await submit()

    expect(api.joinGuestExamApi).not.toHaveBeenCalled()
    expect(mockNavigation.replace).toHaveBeenCalledWith('GUEST_RESULT')
    expect(getGuestSession()).toEqual(expect.objectContaining({ token: 'tok', backupScope: `${SCOPE}#2` }))
    expect(saveGuestResumePointer).toHaveBeenCalledWith(expect.objectContaining({ backupScope: `${SCOPE}#2` }))
  })

  it('start without showResult joins as before', async () => {
    api.startGuestExamApi.mockResolvedValue(started(2))
    await submit()

    expect(api.joinGuestExamApi).toHaveBeenCalledTimes(1)
    expect(mockNavigation.replace).toHaveBeenCalledWith('GUEST_EXAM', { examCode: 'AB12C' })
  })

  describe('resume card', () => {
    const baseParams = mockRoute.params
    beforeEach(async () => {
      act(() => root?.unmount())
      setGuestSession({ token: 'res', code: 'AB12C', domain: 'acme', isLearningSpace: false })
      ;(mockRoute as { params: unknown }).params = { ...baseParams, resumed: true, showResult: true }
      const Host = () => {
        ref.current = useGuestInfo()
        return null
      }
      act(() => {
        root = create(createElement(Host))
      })
      await advance(0)
    })
    afterEach(() => {
      ;(mockRoute as { params: unknown }).params = baseParams
    })

    it('Continue with showResult opens the result', async () => {
      await act(() => ref.current.continueResume())

      expect(api.joinGuestExamApi).not.toHaveBeenCalled()
      expect(mockNavigation.replace).toHaveBeenCalledWith('GUEST_RESULT')
    })

    it('"Not me" with showResult still ends the session', async () => {
      await act(() => ref.current.declineResume())

      expect(declineResumedAttempt).toHaveBeenCalledWith(expect.objectContaining({ token: 'res' }))
      expect(mockNavigation.replace).not.toHaveBeenCalled()
    })
  })
})

describe('retake offer', () => {
  beforeEach(async () => {
    api.startGuestExamApi.mockRejectedValueOnce(closed).mockResolvedValue(started(2))
    await submit()
  })

  it('asks first, then starts with retake: true on the new scope, once', async () => {
    expect(ref.current.retakeOffer?.attemptNumber).toBe(2)
    expect(api.startGuestExamApi).toHaveBeenCalledTimes(1)
    await act(async () => {
      await Promise.all([ref.current.confirmRetake(), ref.current.confirmRetake()])
    })

    expect(api.startGuestExamApi).toHaveBeenCalledTimes(2)
    expect(api.startGuestExamApi.mock.calls[1][2]).toEqual(expect.objectContaining({ fullName: values.fullName, retake: true }))
    expect(getGuestSession()?.backupScope).toBe(`${SCOPE}#2`)
  })

  it('cancelling starts nothing and keeps the form', () => {
    act(() => ref.current.cancelRetake())
    expect(ref.current.retakeOffer).toBeUndefined()
    expect(ref.current.submitError).toBe('guest_attempt_closed')
    expect(ref.current.formik.values.fullName).toBe(values.fullName)
    expect(api.startGuestExamApi).toHaveBeenCalledTimes(1)
  })

  it('untouched for 60 s: cancels and clears the form', async () => {
    await advance(59000)
    expect(ref.current.retakeOffer).toBeDefined()
    await advance(1000)
    expect(ref.current.retakeOffer).toBeUndefined()
    expect(ref.current.submitError).toBe('guest_attempt_closed')
    expect(ref.current.formik.values).toEqual({ fullName: '', grade: '', schoolName: '', parentPhone: '', studentPhone: '', consent: false })
    expect(ref.current.formik.submitCount).toBe(0)
  })

  it('stays open with a screen reader on', async () => {
    act(() => screenReaderListener(true))
    await advance(61000)
    expect(ref.current.retakeOffer).toBeDefined()
    expect(ref.current.formik.values.fullName).toBe(values.fullName)
  })

  it('a normal cancel does not clear the form later', async () => {
    act(() => ref.current.cancelRetake())
    await advance(61000)
    expect(ref.current.formik.values.fullName).toBe(values.fullName)
  })
})
