import { createElement } from 'react'
import { AccessibilityInfo, BackHandler } from 'react-native'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { getGuestSession, GuestSession, setGuestSession } from '../../utils/guestSession'
import useGuestResult from '../useGuestResult'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('react-i18next', () => {
  const t = (key: string) => key
  return { useTranslation: () => ({ t }) }
})
jest.mock('@/utils/helpers', () => ({ getErrorMessage: () => 'generic', toast: { success: jest.fn() } }))
type RemoveEvent = { preventDefault: () => void }
const mockListeners = new Set<(e: RemoveEvent) => void>()
const mockNavigation = {
  replace: jest.fn(),
  addListener: (_: string, listener: (e: RemoveEvent) => void) => {
    mockListeners.add(listener)
    return () => mockListeners.delete(listener)
  }
}
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation }))
jest.mock('../../apiClients', () => ({
  endGuestExamApi: jest.fn(() => Promise.resolve()),
  getGuestResultApi: jest.fn(),
  retakeGuestExamApi: jest.fn(),
  selectGuestAttemptApi: jest.fn()
}))
const mockOrder: string[] = []
jest.mock('../../utils/guestBackup', () => ({
  flushGuestBackup: jest.fn((session: { backupScope?: string }) => {
    mockOrder.push(`flush ${session.backupScope}`)
    return Promise.resolve(true)
  })
}))
jest.mock('../../utils/guestDevice', () => ({
  saveGuestResumePointer: jest.fn((pointer: { backupScope?: string }) => {
    mockOrder.push(`pointer ${pointer.backupScope}`)
    return Promise.resolve()
  })
}))
jest.mock('../../utils/guestPendingEnd', () => ({ queueGuestEnd: jest.fn() }))
jest.mock('../../utils/guestNavigation', () => ({
  dropGuestState: jest.fn(() => Promise.resolve()),
  endUnusedRetake: jest.fn(() => Promise.resolve()),
  forgetGuestAttempt: jest.fn(() => Promise.resolve()),
  resetToGuestStart: jest.fn()
}))

const api = jest.requireMock('../../apiClients') as Record<string, jest.Mock>
const guestNavigation = jest.requireMock('../../utils/guestNavigation') as Record<string, jest.Mock>
const { toast } = jest.requireMock('@/utils/helpers') as { toast: { success: jest.Mock } }

const session: GuestSession = { token: 'tok-1', code: 'AB12C', domain: 'acme', isLearningSpace: false, backupScope: 'AB12C.k3x' }
const attempt = (id: number, attemptNumber: number, isSelected: boolean) => ({
  studentExamSessionId: id,
  attemptNumber,
  earned: 70,
  total: 100,
  isProvisional: false,
  isSelected
})
const result = { attemptNumber: 2, canRetake: true, canSelect: true, attempts: [attempt(12, 2, true), attempt(11, 1, false)] }
const conflict = (message: string) => ({ response: { status: 409, data: { message } } })

const ref: { current: ReturnType<typeof useGuestResult> } = { current: undefined as never }
let root: ReactTestRenderer | undefined
const advance = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms))
const unmount = () => {
  act(() => root?.unmount())
  root = undefined
}

/** True when the screen blocked its removal. */
const isRemovalBlocked = () => {
  const preventDefault = jest.fn()
  act(() => mockListeners.forEach(listener => listener({ preventDefault })))
  return preventDefault.mock.calls.length > 0
}

/** "Take again", then OK on the dialog. */
const confirmRetake = () => {
  ref.current.openRetakeConfirm()
  return ref.current.confirmRetake()
}

const mount = async () => {
  const Host = () => {
    ref.current = useGuestResult()
    return null
  }
  act(() => {
    root = create(createElement(Host))
  })
  await advance(0)
}

beforeEach(async () => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove: jest.fn() })
  api.endGuestExamApi.mockResolvedValue(undefined)
  api.getGuestResultApi.mockResolvedValue({ data: result })
  setGuestSession(session)
  await mount()
  mockOrder.length = 0
})
afterEach(() => {
  unmount()
  jest.useRealTimers()
})

it("sends the attempt's answers knowing which attempt the result is for", async () => {
  const { flushGuestBackup } = jest.requireMock('../../utils/guestBackup') as { flushGuestBackup: jest.Mock }
  await act(async () => ref.current.handleLeave())
  expect(flushGuestBackup).toHaveBeenLastCalledWith({ ...session, studentExamSessionId: 12 })
})

describe('handleRetake', () => {
  it("sends the first attempt's answers first, then opens the exam on the new token and its own backup scope", async () => {
    api.retakeGuestExamApi.mockImplementation(async () => {
      mockOrder.push('retake')
      return { data: { accessToken: 'tok-2', expiresAt: '', attemptNumber: 2 } }
    })
    expect(getGuestSession()?.studentExamSessionId).toBe(12)
    await act(() => confirmRetake())

    expect(mockOrder).toEqual(['pointer AB12C.k3x', 'flush AB12C.k3x', 'retake', 'pointer AB12C.k3x#2'])
    expect(getGuestSession()).toEqual({ ...session, token: 'tok-2', backupScope: 'AB12C.k3x#2' })
    expect(mockNavigation.replace).toHaveBeenCalledWith('GUEST_EXAM', { examCode: 'AB12C' })
    expect(isRemovalBlocked()).toBe(false)
  })

  it('cannot be left or pressed twice while it runs, and the countdown stops', async () => {
    api.retakeGuestExamApi.mockReturnValue(new Promise(() => {}))
    act(() => {
      confirmRetake()
      confirmRetake()
    })
    await advance(15000)

    expect(api.retakeGuestExamApi).toHaveBeenCalledTimes(1)
    expect(ref.current.isRetaking).toBe(true)
    expect(isRemovalBlocked()).toBe(true)
    expect(api.endGuestExamApi).not.toHaveBeenCalled()
  })

  it('shows the error and restarts the countdown when it fails', async () => {
    await advance(7000)
    expect(ref.current.secondsLeft).toBeLessThan(10)
    api.retakeGuestExamApi.mockRejectedValue(conflict('GuestRetakeNotAllowed'))
    await act(() => confirmRetake())

    expect(ref.current.retakeError).toBe('guest_retake_not_allowed')
    expect(ref.current.isRetaking).toBe(false)
    expect(ref.current.secondsLeft).toBe(60)
    expect(getGuestSession()?.token).toBe('tok-1')
    for (let i = 0; i < 30; i++) await advance(1000)
    expect(guestNavigation.resetToGuestStart).not.toHaveBeenCalled()
    for (let i = 0; i < 31; i++) await advance(1000)
    expect(guestNavigation.resetToGuestStart).toHaveBeenCalledTimes(1)
  })

  it('cancelling the confirm after a failed retake keeps the long countdown', async () => {
    api.retakeGuestExamApi.mockRejectedValue(new Error('Network Error'))
    await act(() => confirmRetake())
    act(() => ref.current.openRetakeConfirm())
    act(() => ref.current.cancelRetakeConfirm())
    expect(ref.current.secondsLeft).toBe(60)
  })

  it('a second try while the error shows is not cut off by the countdown', async () => {
    api.retakeGuestExamApi.mockRejectedValueOnce(new Error('Network Error')).mockReturnValue(new Promise(() => {}))
    await act(() => confirmRetake())
    for (let i = 0; i < 50; i++) await advance(1000)
    act(() => {
      confirmRetake()
    })
    for (let i = 0; i < 20; i++) await advance(1000)
    expect(ref.current.isRetaking).toBe(true)
    expect(guestNavigation.resetToGuestStart).not.toHaveBeenCalled()
  })

  it('a 404 says the exam cannot be taken again, not that the code is invalid', async () => {
    api.retakeGuestExamApi.mockRejectedValue({ response: { status: 404, data: { message: 'InvalidExamCode' } } })
    await act(() => confirmRetake())
    expect(ref.current.retakeError).toBe('guest_retake_not_allowed')
  })

  it('leaving after a retake without a response keeps the resume pointer', async () => {
    api.retakeGuestExamApi.mockRejectedValue(new Error('timeout of 20000ms exceeded'))
    await act(() => confirmRetake())
    for (let i = 0; i < 61; i++) await advance(1000)

    expect(guestNavigation.forgetGuestAttempt).not.toHaveBeenCalled()
    expect(guestNavigation.dropGuestState).toHaveBeenCalledWith({ keepScope: 'AB12C.k3x' })
    expect(guestNavigation.resetToGuestStart).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a 502 retake', [{ response: { status: 502 } }]],
    ['a lost retake followed by a 429', [new Error('Network Error'), { response: { status: 429 } }]]
  ])('leaving after %s keeps the resume pointer', async (_, errors) => {
    for (const error of errors) {
      api.retakeGuestExamApi.mockRejectedValueOnce(error)
      await act(() => confirmRetake())
    }
    await act(async () => ref.current.handleLeave())

    expect(guestNavigation.forgetGuestAttempt).not.toHaveBeenCalled()
    expect(guestNavigation.dropGuestState).toHaveBeenCalledWith({ keepScope: 'AB12C.k3x' })
  })

  it('leaving after the server refused a retake clears it, also when an earlier try got no response', async () => {
    api.retakeGuestExamApi.mockRejectedValueOnce(new Error('Network Error')).mockRejectedValue(conflict('GuestRetakeNotAllowed'))
    await act(() => confirmRetake())
    await act(() => confirmRetake())
    await act(async () => ref.current.handleLeave())

    expect(guestNavigation.forgetGuestAttempt).toHaveBeenCalledTimes(1)
    expect(guestNavigation.dropGuestState).not.toHaveBeenCalled()
  })

  it('a 401 is left to the interceptor, whose reset is let through', async () => {
    api.retakeGuestExamApi.mockRejectedValue({ response: { status: 401 } })
    const session1 = jest.requireActual('../../utils/guestSession') as typeof import('../../utils/guestSession')
    await act(() => confirmRetake())
    expect(ref.current.retakeError).toBeUndefined()
    await session1.clearGuestSession()
    expect(isRemovalBlocked()).toBe(false)
    expect(mockNavigation.replace).not.toHaveBeenCalled()
  })

  it('ends a retake granted after the screen is gone, and does not navigate', async () => {
    let grant: (value: unknown) => void = () => {}
    api.retakeGuestExamApi.mockReturnValue(new Promise(resolve => (grant = resolve)))
    act(() => {
      confirmRetake()
    })
    await advance(0)
    unmount()
    grant({ data: { accessToken: 'tok-2', expiresAt: '', attemptNumber: 2 } })
    await jest.advanceTimersByTimeAsync(0)

    expect(guestNavigation.endUnusedRetake).toHaveBeenCalledWith(expect.objectContaining({ token: 'tok-2' }), 'tok-1')
    expect(getGuestSession()?.token).toBe('tok-1')
    expect(mockNavigation.replace).not.toHaveBeenCalled()
  })
})

describe('the confirmation before a retake', () => {
  const open = () => act(() => ref.current.openRetakeConfirm())

  it('opening it starts nothing, and the screen does not leave by itself', async () => {
    open()
    for (let i = 0; i < 30; i++) await advance(1000)
    act(() => {
      ref.current.handleLeave()
    })
    expect(ref.current.isRetakeConfirmOpen).toBe(true)
    expect(api.retakeGuestExamApi).not.toHaveBeenCalled()
    expect(api.endGuestExamApi).not.toHaveBeenCalled()
    expect(guestNavigation.resetToGuestStart).not.toHaveBeenCalled()
  })

  it('cancelling restarts the countdown', async () => {
    for (let i = 0; i < 4; i++) await advance(1000)
    expect(ref.current.secondsLeft).toBe(6)
    open()
    act(() => ref.current.cancelRetakeConfirm())
    expect(ref.current.isRetakeConfirmOpen).toBe(false)
    expect(ref.current.secondsLeft).toBe(10)
    for (let i = 0; i < 11; i++) await advance(1000)
    expect(guestNavigation.resetToGuestStart).toHaveBeenCalledTimes(1)
    expect(api.retakeGuestExamApi).not.toHaveBeenCalled()
  })

  it('closes by itself after 60 s, and a late OK does nothing', async () => {
    open()
    await advance(59000)
    expect(ref.current.isRetakeConfirmOpen).toBe(true)
    await advance(1000)
    expect(ref.current.isRetakeConfirmOpen).toBe(false)
    expect(ref.current.secondsLeft).toBe(10)
    await act(async () => ref.current.confirmRetake())
    expect(api.retakeGuestExamApi).not.toHaveBeenCalled()
  })

  it('a double tap on OK retakes once and closes it', async () => {
    api.retakeGuestExamApi.mockReturnValue(new Promise(() => {}))
    open()
    act(() => {
      ref.current.confirmRetake()
      ref.current.confirmRetake()
    })
    await advance(0)
    expect(api.retakeGuestExamApi).toHaveBeenCalledTimes(1)
    expect(ref.current.isRetakeConfirmOpen).toBe(false)
    expect(ref.current.isRetaking).toBe(true)
    open()
    expect(ref.current.isRetakeConfirmOpen).toBe(false)
  })

  it('a failure shows on the screen with the dialog closed', async () => {
    api.retakeGuestExamApi.mockRejectedValue(conflict('GuestRetakeNotAllowed'))
    open()
    await act(async () => ref.current.confirmRetake())
    expect(ref.current.isRetakeConfirmOpen).toBe(false)
    expect(ref.current.retakeError).toBe('guest_retake_not_allowed')
  })

  it('Back (hardware or gesture) only closes it', () => {
    open()
    expect(isRemovalBlocked()).toBe(true)
    expect(ref.current.isRetakeConfirmOpen).toBe(false)

    open()
    const hardwareBack = (BackHandler.addEventListener as jest.Mock).mock.calls.at(-1)?.[1] as () => boolean
    act(() => {
      expect(hardwareBack()).toBe(true)
    })
    expect(ref.current.isRetakeConfirmOpen).toBe(false)
    expect(api.endGuestExamApi).not.toHaveBeenCalled()
  })

  it('is never open together with the chooser', () => {
    act(() => {
      ref.current.openRetakeConfirm()
      ref.current.openChooser()
    })
    expect([ref.current.isRetakeConfirmOpen, ref.current.isChooserOpen]).toEqual([true, false])
    act(() => ref.current.cancelRetakeConfirm())
    act(() => {
      ref.current.openChooser()
      ref.current.openRetakeConfirm()
    })
    expect([ref.current.isRetakeConfirmOpen, ref.current.isChooserOpen]).toEqual([false, true])
  })
})

describe('choosing the score', () => {
  it('saves the attempt, marks it, closes and restarts the countdown', async () => {
    for (let i = 0; i < 3; i++) await advance(1000)
    expect(ref.current.secondsLeft).toBe(7)
    act(() => ref.current.openChooser())
    api.selectGuestAttemptApi.mockRejectedValueOnce(conflict('GuestRetakePending')).mockResolvedValue({})
    act(() => {
      ref.current.handleSelectAttempt(11)
    })
    await advance(3000)

    expect(api.selectGuestAttemptApi.mock.calls).toEqual([[11], [11]])
    expect(ref.current.result?.attempts?.map(i => i.isSelected)).toEqual([false, true])
    expect(ref.current.isChooserOpen).toBe(false)
    expect(ref.current.isSelecting).toBe(false)
    expect(ref.current.secondsLeft).toBe(10)
    expect(toast.success).toHaveBeenCalledWith('guest_attempt_saved')
  })

  it('keeps the old choice and shows the error in the open chooser when it fails', async () => {
    act(() => ref.current.openChooser())
    api.selectGuestAttemptApi.mockRejectedValue(conflict('GuestSelectNotAllowed'))
    await act(() => ref.current.handleSelectAttempt(11))

    expect(ref.current.selectError).toBe('guest_select_not_allowed')
    expect(ref.current.isChooserOpen).toBe(true)
    expect(ref.current.result?.attempts?.map(i => i.isSelected)).toEqual([true, false])
  })

  it('stops the countdown while open, and closes by itself after 60 s', async () => {
    await advance(3000)
    act(() => ref.current.openChooser())
    await advance(59000)
    expect(ref.current.isChooserOpen).toBe(true)
    await advance(1000)
    expect(ref.current.isChooserOpen).toBe(false)
    expect(ref.current.secondsLeft).toBe(10)
    expect(api.endGuestExamApi).not.toHaveBeenCalled()
  })

  it('Back closes the chooser first; while saving it does nothing, and neither does a retake', async () => {
    act(() => ref.current.openChooser())
    expect(isRemovalBlocked()).toBe(true)
    expect(ref.current.isChooserOpen).toBe(false)

    act(() => ref.current.openChooser())
    api.selectGuestAttemptApi.mockReturnValue(new Promise(() => {}))
    act(() => {
      ref.current.handleSelectAttempt(11)
      confirmRetake()
      ref.current.handleLeave()
    })
    expect(isRemovalBlocked()).toBe(true)
    expect(ref.current.isChooserOpen).toBe(true)
    expect(api.retakeGuestExamApi).not.toHaveBeenCalled()
    expect(api.endGuestExamApi).not.toHaveBeenCalled()
  })
})

describe('picking an attempt before Save', () => {
  it('starts from the counted attempt, sends nothing, and is forgotten on close', () => {
    act(() => ref.current.openChooser())
    expect(ref.current.pickedId).toBe(12)
    act(() => ref.current.setPickedId(11))
    expect(ref.current.pickedId).toBe(11)
    expect(api.selectGuestAttemptApi).not.toHaveBeenCalled()
    act(() => ref.current.closeChooser())
    act(() => ref.current.openChooser())
    expect(ref.current.pickedId).toBe(12)
  })

  it('a pick restarts the 60 s before the chooser closes itself', async () => {
    act(() => ref.current.openChooser())
    await advance(59000)
    act(() => ref.current.setPickedId(11))
    await advance(59000)
    expect(ref.current.isChooserOpen).toBe(true)
    await advance(1000)
    expect(ref.current.isChooserOpen).toBe(false)
  })
})

describe('a result that cannot load', () => {
  const mountWith = async (error: unknown) => {
    unmount()
    api.getGuestResultApi.mockRejectedValue(error)
    setGuestSession(session)
    const Host = () => {
      ref.current = useGuestResult()
      return null
    }
    act(() => {
      root = create(createElement(Host))
    })
    await advance(0)
  }

  it('a 404 (the attempt was deleted, no other) says there is no result, with no retry', async () => {
    await mountWith({ response: { status: 404, data: { message: 'ResultNotFound' } } })
    expect(ref.current.isReady).toBe(true)
    expect(ref.current.isResultUnavailable).toBe(true)
    expect(ref.current.error).toBe('guest_result_unavailable')
  })

  it('leaves from there like from any result: session and pointer cleared', async () => {
    await mountWith({ response: { status: 404, data: { message: 'ResultNotFound' } } })
    await act(async () => ref.current.handleLeave())
    expect(api.endGuestExamApi).toHaveBeenCalledTimes(1)
    expect(guestNavigation.forgetGuestAttempt).toHaveBeenCalledTimes(1)
    expect(guestNavigation.resetToGuestStart).toHaveBeenCalledTimes(1)
  })

  it('a 404 that is not the API\'s (proxy) keeps the error screen with its retry', async () => {
    await mountWith({ response: { status: 404, data: '<html>Not Found</html>' } })
    expect(ref.current.isResultUnavailable).toBe(false)
    expect(ref.current.error).toBe('generic')
  })

  it('another error keeps the error screen with its retry', async () => {
    await mountWith({ response: { status: 500, data: {} } })
    expect(ref.current.isResultUnavailable).toBe(false)
    expect(ref.current.error).toBe('generic')
  })
})

describe('the choice got no clear answer', () => {
  beforeEach(() => act(() => ref.current.openChooser()))
  const saved = { ...result, attempts: [attempt(12, 2, false), attempt(11, 1, true)] }

  it.each([['no response', new Error('Network Error')], ['500', { response: { status: 500, data: {} } }]])(
    '%s: keeps the error and shows what the server has',
    async (_, failure) => {
      api.selectGuestAttemptApi.mockRejectedValue(failure)
      api.getGuestResultApi.mockClear().mockResolvedValue({ data: saved })
      await act(() => ref.current.handleSelectAttempt(11))
      await advance(0)
      expect(ref.current.selectError).toBe('generic')
      expect(ref.current.isChooserOpen).toBe(true)
      // Its 401 (a retake revoked the token meanwhile) must not end the session.
      expect(api.getGuestResultApi.mock.calls).toEqual([[{ guestIgnoreUnauthorized: true }]])
      expect(ref.current.result?.attempts?.map(i => i.isSelected)).toEqual([false, true])
    }
  )

  it('409: does not read it again', async () => {
    api.selectGuestAttemptApi.mockRejectedValue(conflict('GuestSelectNotAllowed'))
    api.getGuestResultApi.mockClear()
    await act(() => ref.current.handleSelectAttempt(11))
    expect(api.getGuestResultApi).not.toHaveBeenCalled()
  })

  it('a failed read keeps the result on screen', async () => {
    api.selectGuestAttemptApi.mockRejectedValue(new Error('Network Error'))
    api.getGuestResultApi.mockRejectedValue(new Error('Network Error'))
    await act(() => ref.current.handleSelectAttempt(11))
    await advance(0)
    expect(ref.current.error).toBeUndefined()
    expect(ref.current.result).toEqual(result)
  })

  it('a late read does not overwrite the next choice', async () => {
    let answer: (response: unknown) => void = () => {}
    api.selectGuestAttemptApi.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue({})
    api.getGuestResultApi.mockReturnValue(new Promise(resolve => (answer = resolve)))
    await act(() => ref.current.handleSelectAttempt(11))
    await act(() => ref.current.handleSelectAttempt(11))
    answer({ data: result })
    await advance(0)
    expect(ref.current.result?.attempts?.map(i => i.isSelected)).toEqual([false, true])
  })
})

describe('with a screen reader on', () => {
  const mountWithReader = async () => {
    unmount()
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValueOnce(true)
    await mount()
  }

  it('the chooser does not close by itself', async () => {
    await mountWithReader()
    act(() => ref.current.openChooser())
    await advance(61000)
    expect(ref.current.isChooserOpen).toBe(true)
  })

  it('the retake confirmation does not close by itself', async () => {
    await mountWithReader()
    act(() => ref.current.openRetakeConfirm())
    await advance(61000)
    expect(ref.current.isRetakeConfirmOpen).toBe(true)
  })

  it('turned on during the countdown: the screen stays', async () => {
    const listen = jest.spyOn(AccessibilityInfo, 'addEventListener')
    unmount()
    await mount()
    await advance(3000)
    act(() => listen.mock.calls.forEach(([, listener]) => (listener as unknown as (isOn: boolean) => void)(true)))
    for (let i = 0; i < 30; i++) await advance(1000)
    expect(guestNavigation.resetToGuestStart).not.toHaveBeenCalled()
    listen.mockRestore()
  })

  it('the screen does not leave by itself', async () => {
    await mountWithReader()
    for (let i = 0; i < 30; i++) await advance(1000)
    expect(ref.current.secondsLeft).toBe(10)
    expect(guestNavigation.resetToGuestStart).not.toHaveBeenCalled()
  })
})
