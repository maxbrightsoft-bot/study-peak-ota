import { createElement } from 'react'
import { Alert, AppState, Text } from 'react-native'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { AccountLinkStatus } from '@/utils/enums'
import { Routes } from '@/navigators/RouteName'
import useAccountLinkingStore from '@/store/useAccountLinkingStore'
import { openConvertForApprovedLink } from '../utils/openConvertForApprovedLink'
import type { AccountLinkResponse } from '../apiClients'
import ParentWaitingApproval from '../view/ParentWaitingApproval'

// The repo's react-test-renderer types do not declare these.
type TestNode = {
  props: { onPress?: () => unknown; children?: unknown }
  findAll: (predicate: (node: TestNode) => boolean) => TestNode[]
  findAllByType: (type: unknown) => TestNode[]
}
type Rendered = ReactTestRenderer & { root: TestNode; toJSON: () => unknown }

// jest-expo does not transform immer's ESM build; a shallow draft is enough for these setters.
jest.mock('zustand/middleware/immer', () => ({
  immer:
    (initializer: (set: unknown, get: unknown, api: unknown) => unknown) =>
    (set: (fn: (s: object) => object) => void, get: unknown, api: unknown) =>
      initializer(
        (partial: unknown) =>
          set((state: object) => {
            if (typeof partial !== 'function') return { ...state, ...(partial as object) }
            const draft: Record<string, unknown> = { ...state }
            const result: unknown = Reflect.apply(partial, undefined, [draft])
            return (result as object | undefined) ?? draft
          }),
        get,
        api
      )
}))
const mockT = (key: string) => key
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }))
jest.mock('@/languages/i18n', () => ({ __esModule: true, default: { t: (k: string) => k } }))
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
const mockRoute = { params: { linkData: { id: 5, status: 0, linkMethod: 0, expiredTime: '2026-12-30T10:05:00' } } }
let mockFocused = true
const mockFocusEffects: { effect: () => void | (() => void); cleanup: void | (() => void) }[] = []
const mockNavigation = { isFocused: () => mockFocused, canGoBack: () => true, goBack: jest.fn(), navigate: jest.fn() }
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => mockRoute,
  useFocusEffect: (effect: () => void | (() => void)) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { useEffect: useMockEffect } = require('react')
    useMockEffect(() => {
      const entry = { effect, cleanup: effect() }
      mockFocusEffects.push(entry)
      return () => entry.cleanup?.()
    }, [effect])
  },
  CommonActions: { reset: jest.fn() }
}))
let mockCurrentRoute: { name: string; params?: object } = { name: 'waiting' }
jest.mock('@/navigators/NavigationHelpers', () => ({
  navigationRef: { current: null },
  resetToHome: jest.fn(),
  currentRoute: () => mockCurrentRoute,
  navigate: jest.fn((name: string, params: object) => {
    mockCurrentRoute = { name, params }
    mockFocused = false
  })
}))
const { navigate: mockNavigate, resetToHome: mockResetToHome } = jest.requireMock('@/navigators/NavigationHelpers')
jest.mock('@/utils/helpers', () => ({
  toast: { info: jest.fn(), error: jest.fn(), success: jest.fn() },
  getMessageFromError: () => 'error',
  checkIsParent: () => false,
  checkIsStudent: () => false
}))
jest.mock('@/store/useAuthStore', () => {
  const state = { linkedStudents: [], setLoading: jest.fn(), clearRedirectUrl: jest.fn() }
  const hook = (selector: (s: object) => unknown) => selector(state)
  hook.getState = () => state
  return { __esModule: true, default: hook }
})
jest.mock('../apiClients', () => ({
  rejectLinkAccountApi: jest.fn(() => Promise.resolve({})),
  getAccountLinkDetailApi: jest.fn(),
  deleteLinkApi: jest.fn(),
  getParentPendingAcademiesApi: jest.fn(() => Promise.resolve({ data: {} }))
}))
const { rejectLinkAccountApi: mockReject, getAccountLinkDetailApi: mockDetail } = jest.requireMock('../apiClients')
jest.mock('../components/Navbar', () => ({ __esModule: true, default: () => null }))
jest.mock('../components/LinkedStateCard', () => ({ __esModule: true, default: () => null }))
let mockExpire: () => void = () => {}
jest.mock('../components/ExpiryProgressBar', () => ({
  __esModule: true,
  default: ({ onExpire }: { onExpire: () => void }) => {
    mockExpire = onExpire
    return null
  }
}))

let appStateListener: (state: 'active' | 'background') => void = () => {}
let renderer: Rendered

const mount = () =>
  act(async () => {
    renderer = create(createElement(ParentWaitingApproval)) as unknown as Rendered
  })
const foreground = () => act(async () => appStateListener('active'))
/** Another screen opens on top, then is popped. */
const coverAndRefocus = async (route: { name: string; params?: object }) => {
  mockFocused = false
  mockCurrentRoute = route
  await act(async () => mockFocusEffects.forEach((entry) => entry.cleanup?.()))
  mockFocused = true
  mockCurrentRoute = { name: 'waiting' }
  await act(async () => mockFocusEffects.forEach((entry) => void (entry.cleanup = entry.effect())))
}
const CONVERT = { name: Routes.Auth.ConvertParentRole, params: { linkId: 5 } }
const expire = () => act(async () => mockExpire())
const unmount = () => act(async () => renderer.unmount())
const answer = (status: AccountLinkStatus) => mockDetail.mockResolvedValue({ data: { data: { id: 5, status } } })
const texts = () => renderer.root.findAllByType(Text).map((node) => node.props.children)
const press = async (label: string) => {
  const button = renderer.root.findAll(
    (node) => typeof node.props.onPress === 'function' && node.findAll((n) => n.props.children === label).length > 0
  )
  await act(async () => void button[button.length - 1].props.onPress?.())
}

beforeEach(() => {
  jest.clearAllMocks()
  mockFocused = true
  mockFocusEffects.length = 0
  mockCurrentRoute = { name: 'waiting' }
  mockReject.mockResolvedValue({})
  useAccountLinkingStore.getState().reset()
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListener = listener as typeof appStateListener
    return { remove: jest.fn() }
  })
})

test('leaving the screen cancels only a still pending link', async () => {
  await mount()
  await unmount()
  expect(mockReject).toHaveBeenCalledWith(5, { onlyPending: true })
})

test('the cancel button sends an ordinary reject, once', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  await mount()
  await press('cancel_request')
  await act(async () => alert.mock.calls[0][2]?.[1].onPress?.())
  await unmount()
  expect(mockReject.mock.calls).toEqual([[5]])
})

describe('manual cancel against an approval', () => {
  const pressCancel = async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    alert.mockClear()
    await mount()
    await press('cancel_request')
    return () => act(async () => void alert.mock.calls[0][2]?.[1].onPress?.())
  }

  test('approved while the alert is open: Yes no longer rejects or leaves', async () => {
    const confirm = await pressCancel()
    await act(async () => void openConvertForApprovedLink({ id: 5 }))
    await confirm()
    expect(mockReject).not.toHaveBeenCalled()
    expect(mockNavigation.goBack).not.toHaveBeenCalled()
  })

  test('approved while the reject is in flight: the convert screen does not open', async () => {
    let resolveReject: (value: unknown) => void = () => {}
    mockReject.mockReturnValue(new Promise((resolve) => (resolveReject = resolve)))
    const confirm = await pressCancel()
    await confirm()
    let opened = true
    await act(async () => void (opened = openConvertForApprovedLink({ id: 5 })))
    expect(opened).toBe(false)
    expect(mockNavigate).not.toHaveBeenCalled()
    await act(async () => resolveReject({}))
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1)
  })
})

test('back from another screen: reads the link again (not on the first focus)', async () => {
  answer(AccountLinkStatus.StudentApproval)
  await mount()
  expect(mockDetail).not.toHaveBeenCalled()
  await coverAndRefocus({ name: 'other' })
  expect(mockDetail).toHaveBeenCalledTimes(1)
  expect(mockNavigate).toHaveBeenCalledTimes(1)
})

test('back from the convert screen without completing: goes Home, not to the convert screen again', async () => {
  answer(AccountLinkStatus.StudentApproval)
  await mount()
  await coverAndRefocus(CONVERT)
  expect(mockResetToHome).toHaveBeenCalledTimes(1)
  expect(mockDetail).not.toHaveBeenCalled()
  expect(mockNavigate).not.toHaveBeenCalled()
  await unmount()
  expect(mockReject).not.toHaveBeenCalled()
})

test('back from the convert screen of a share link: goes back to where the link was opened', async () => {
  mockRoute.params.linkData.linkMethod = 1
  await mount()
  await coverAndRefocus(CONVERT)
  mockRoute.params.linkData.linkMethod = 0
  expect(mockNavigation.goBack).toHaveBeenCalledTimes(1)
  expect(mockNavigate).not.toHaveBeenCalled()
})

test('back from the convert screen of another link: reads this link, it was not approved', async () => {
  answer(AccountLinkStatus.Pending)
  await mount()
  await coverAndRefocus({ name: Routes.Auth.ConvertParentRole, params: { linkId: 6 } })
  expect(mockDetail).toHaveBeenCalledTimes(1)
  expect(mockResetToHome).not.toHaveBeenCalled()
  await unmount()
  expect(mockReject).toHaveBeenCalledWith(5, { onlyPending: true })
})

test('opened for a link the student already approved: goes on to the convert screen by itself', async () => {
  mockRoute.params.linkData.status = AccountLinkStatus.StudentApproval
  try {
    answer(AccountLinkStatus.StudentApproval)
    await mount()
    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith(Routes.Auth.ConvertParentRole, expect.objectContaining({ linkId: 5 }))
    await unmount()
    expect(mockReject).not.toHaveBeenCalled()
  } finally {
    mockRoute.params.linkData.status = 0
  }
})

test('back from the convert screen after completing: stays on the linked state', async () => {
  mockDetail.mockResolvedValue({ data: { data: { id: 5, status: AccountLinkStatus.Accept } } })
  await mount()
  useAccountLinkingStore.getState().setAcceptedLinkId(5)
  await coverAndRefocus(CONVERT)
  expect(mockResetToHome).not.toHaveBeenCalled()
  expect(mockNavigation.goBack).not.toHaveBeenCalled()
})

test('approved share link missed behind another screen: opens it as a share link', async () => {
  mockRoute.params.linkData.linkMethod = 1
  answer(AccountLinkStatus.StudentApproval)
  await mount()
  await coverAndRefocus({ name: 'other' })
  mockRoute.params.linkData.linkMethod = 0
  expect(mockNavigate).toHaveBeenCalledTimes(1)
  expect(useAccountLinkingStore.getState().isFromShareLink).toBe(true)
})

test('an accepted link left over from another child does not approve this request', async () => {
  useAccountLinkingStore.getState().setAcceptedLinkId(99)
  await mount()
  expect(mockDetail).not.toHaveBeenCalled()
  expect(texts()).toContain('waiting_for_child_approval')
  await unmount()
  expect(mockReject).toHaveBeenCalledWith(5, { onlyPending: true })

  useAccountLinkingStore.getState().setAcceptedLinkData({ id: 99 } as AccountLinkResponse)
  await mount()
  expect(texts()).toContain('waiting_for_child_approval')
})

test('completed elsewhere: shows the linked state at once', async () => {
  answer(AccountLinkStatus.Accept)
  await mount()
  await foreground()
  expect(mockNavigate).not.toHaveBeenCalled()
  expect(useAccountLinkingStore.getState().acceptedLinkData?.id).toBe(5)
  expect(texts()).not.toContain('waiting_for_child_approval')
})

test('the link no longer exists (404): goes back instead of offering a retry', async () => {
  mockDetail.mockRejectedValue({ isAxiosError: true, response: { status: 404 } })
  await mount()
  await foreground()
  expect(mockNavigation.goBack).toHaveBeenCalledTimes(1)
  await unmount()
  expect(mockReject).not.toHaveBeenCalled()
})

test('approved while in the background: opens the convert screen and never cancels', async () => {
  answer(AccountLinkStatus.StudentApproval)
  await mount()
  await foreground()
  expect(mockNavigate).toHaveBeenCalledTimes(1)
  expect(mockNavigate.mock.calls[0][1]).toMatchObject({ linkId: 5, isLinkingFlow: true })
  await unmount()
  expect(mockReject).not.toHaveBeenCalled()
})

test('the push and the re-read both report the approval: navigates once', async () => {
  answer(AccountLinkStatus.StudentApproval)
  await mount()
  await foreground()
  // The late push
  expect(openConvertForApprovedLink({ id: 5 })).toBe(false)
  expect(mockNavigate).toHaveBeenCalledTimes(1)

  // The push first, during the re-read
  mockFocused = true
  mockCurrentRoute = { name: 'waiting' }
  mockNavigate.mockClear()
  let resolveRead: (value: unknown) => void = () => {}
  mockDetail.mockReturnValue(new Promise((resolve) => (resolveRead = resolve)))
  await foreground()
  await act(async () => void openConvertForApprovedLink({ id: 5 }))
  await act(async () => resolveRead({ data: { data: { id: 5, status: AccountLinkStatus.StudentApproval } } }))
  expect(mockNavigate).toHaveBeenCalledTimes(1)
})

test('a push after the link is completed does not open the convert screen again', () => {
  useAccountLinkingStore.getState().setAcceptedLinkId(5)
  expect(openConvertForApprovedLink({ id: 5 })).toBe(false)
  expect(mockNavigate).not.toHaveBeenCalled()
})

test('expired and approved at the last moment: opens the convert screen instead of going back', async () => {
  answer(AccountLinkStatus.StudentApproval)
  await mount()
  await expire()
  expect(mockNavigate).toHaveBeenCalledTimes(1)
  expect(mockNavigation.goBack).not.toHaveBeenCalled()
})

test('expired and still pending: goes back', async () => {
  answer(AccountLinkStatus.Pending)
  await mount()
  await expire()
  expect(mockNavigation.goBack).toHaveBeenCalledTimes(1)
})

test('still pending in the foreground: keeps waiting', async () => {
  answer(AccountLinkStatus.Pending)
  await mount()
  await foreground()
  expect(mockNavigation.goBack).not.toHaveBeenCalled()
  expect(texts()).not.toContain('link_status_check_failed')
})

test('a failed re-read at expiry neither cancels nor leaves; retry reads again', async () => {
  mockDetail.mockRejectedValue(new Error('Network Error'))
  await mount()
  await expire()
  expect(mockNavigation.goBack).not.toHaveBeenCalled()
  expect(mockReject).not.toHaveBeenCalled()
  expect(texts()).toContain('link_status_check_failed')

  answer(AccountLinkStatus.StudentApproval)
  await press('retry')
  expect(mockNavigate).toHaveBeenCalledTimes(1)
  expect(mockReject).not.toHaveBeenCalled()
})

test('rejected while in the background: goes back without another cancel', async () => {
  answer(AccountLinkStatus.Reject)
  await mount()
  await foreground()
  expect(mockNavigation.goBack).toHaveBeenCalledTimes(1)
  await unmount()
  expect(mockReject).not.toHaveBeenCalled()
})
