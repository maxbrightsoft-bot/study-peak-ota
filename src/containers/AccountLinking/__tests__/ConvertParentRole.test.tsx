import { createElement } from 'react'
import { Alert, Text } from 'react-native'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { isSessionSwitching } from '@/services/api/sessionGuard'
import { bumpSessionEpoch } from '@/services/auth/sessionEpoch'
import { trackLogout } from '@/services/auth/logoutState'
import useAccountLinkingStore from '@/store/useAccountLinkingStore'
import ConvertParentRole from '../view/ConvertParentRole'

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
const mockRoute: { params: Record<string, unknown> } = { params: {} }
const mockNavigation = {
  isFocused: () => true,
  canGoBack: () => true,
  goBack: jest.fn(),
  replace: jest.fn(),
  pop: jest.fn(),
  getState: () => ({ routes: [{ name: 'convert' }] })
}
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => mockRoute,
  CommonActions: { reset: jest.fn() }
}))
jest.mock('@/navigators/NavigationHelpers', () => ({ navigationRef: { current: null }, resetToHome: jest.fn() }))
const { resetToHome: mockResetToHome } = jest.requireMock('@/navigators/NavigationHelpers')
let mockShouldBlock: () => boolean = () => false
jest.mock('@/hooks/usePreventBack', () => ({
  __esModule: true,
  default: (condition: () => boolean) => {
    mockShouldBlock = condition
  }
}))
jest.mock('@/utils/helpers', () => ({
  toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() },
  getMessageFromError: () => 'error',
  getSafeUrl: (url: string) => url,
  checkIsStudent: () => false
}))
const { toast: mockToast } = jest.requireMock('@/utils/helpers')
jest.mock('@/utils/constants', () => ({ ACCESS_TOKEN: 'ACCESS_TOKEN', REFRESH_TOKEN: 'REFRESH_TOKEN' }))
const mockStorage: Record<string, string> = {}
jest.mock('@/utils/storage', () => ({
  getDataStorage: jest.fn(async (key: string) => mockStorage[key] ?? null),
  setDataStorage: jest.fn(async (key: string, value: string) => {
    mockStorage[key] = value
  }),
  removeDataStorage: jest.fn(async (key: string) => {
    delete mockStorage[key]
  })
}))
const { setDataStorage: mockSetStorage } = jest.requireMock('@/utils/storage')
jest.mock('@/services/api/apiClient', () => ({
  ensureValidToken: jest.fn(() => Promise.resolve()),
  waitForPendingTokenRefresh: jest.fn(() => Promise.resolve())
}))
jest.mock('@/services/socket', () => ({ disconnectSocket: jest.fn() }))
jest.mock('@/containers/Login/apiClients/authTokenService', () => ({ apiRevokeToken: jest.fn(() => Promise.resolve()) }))
const { apiRevokeToken: mockRevoke } = jest.requireMock('@/containers/Login/apiClients/authTokenService')
const mockAuth = { user: { id: 1, academyDomain: 'a', isLearningSpace: false } as object | null, setUserCustom: jest.fn(), clearRedirectUrl: jest.fn() }
jest.mock('@/store/useAuthStore', () => {
  const hook = (selector: (s: object) => unknown) => selector(mockAuth)
  hook.getState = () => mockAuth
  return { __esModule: true, default: hook }
})
jest.mock('../apiClients', () => ({
  getAccountLinkDetailApi: jest.fn(() => Promise.resolve({ data: {} })),
  getParentPendingAcademiesApi: jest.fn(),
  submitConvertAcademiesApi: jest.fn(),
  convertParentRoleAcademiesApi: jest.fn(),
  rejectLinkAccountApi: jest.fn(() => Promise.resolve({})),
  checkUnsyncedAccountLinksApi: jest.fn(() => Promise.resolve({ data: { data: false } }))
}))
const {
  convertParentRoleAcademiesApi: mockConvert,
  getParentPendingAcademiesApi: mockLoad,
  submitConvertAcademiesApi: mockSubmit,
  rejectLinkAccountApi: mockReject
} = jest.requireMock('../apiClients')
let mockShowBack: boolean | undefined
let mockBack: () => void = () => {}
jest.mock('../components/Navbar', () => ({
  __esModule: true,
  default: (props: { showBack?: boolean; onBackPress: () => void }) => {
    mockShowBack = props.showBack
    mockBack = props.onBackPress
    return null
  }
}))

const LOADED = {
  data: { data: { convertAcademies: [{ id: 3, name: 'A' }], alreadyParentAcademies: [], autoAddAcademies: [] } }
}
const CONVERTED = { data: { data: { token: 'new-access', refreshToken: 'new-refresh', user: { id: 1 } } } }

let renderer: Rendered
const mount = (params: Record<string, unknown> = {}) => {
  mockRoute.params = { linkId: 5, isLinkingFlow: true, linkData: { id: 5, studentName: 'S' }, ...params }
  return act(async () => {
    renderer = create(createElement(ConvertParentRole)) as unknown as Rendered
  })
}
const texts = () => renderer.root.findAllByType(Text).map((node) => node.props.children)
const press = (label: string) => {
  const button = renderer.root.findAll(
    (node) => typeof node.props.onPress === 'function' && node.findAll((n) => n.props.children === label).length > 0
  )
  return act(async () => void button[button.length - 1].props.onPress?.())
}
const logout = () => {
  trackLogout(Promise.resolve())
  bumpSessionEpoch()
  Object.keys(mockStorage).forEach((key) => delete mockStorage[key])
  mockAuth.user = null
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.spyOn(console, 'error').mockImplementation(() => {})
  Object.keys(mockStorage).forEach((key) => delete mockStorage[key])
  mockAuth.user = { id: 1, academyDomain: 'a', isLearningSpace: false }
  useAccountLinkingStore.getState().reset()
  mockLoad.mockResolvedValue(LOADED)
  mockSubmit.mockResolvedValue(CONVERTED)
})

// Every way out of a submit must end the session switch it began.
afterEach(() => expect(isSessionSwitching()).toBe(false))

describe('load failure', () => {
  test('shows retry and no Continue; retry loads the list', async () => {
    mockLoad.mockRejectedValueOnce(new Error('Network Error'))
    await mount()
    expect(texts()).toContain('convert_academies_load_failed')
    expect(texts()).not.toContain('continue_linking')
    // Not a trap: the way out is open even in the first-time flow
    expect(mockShowBack).toBe(true)
    expect(mockShouldBlock()).toBe(false)
    act(() => mockBack())
    expect(mockResetToHome).toHaveBeenCalled()

    await press('retry')
    expect(texts()).toContain('continue_linking')
    expect(mockSubmit).not.toHaveBeenCalled()
  })
})

describe('resumed', () => {
  test('can go back; the first-time flow cannot', async () => {
    await mount({ isResumed: true })
    expect(mockShowBack).toBe(true)
    expect(mockShouldBlock()).toBe(false)
    act(() => mockBack())
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1)

    await mount()
    expect(mockShowBack).toBe(false)
    expect(mockShouldBlock()).toBe(true)
    expect(texts()).not.toContain('decline')
  })

  test('declining asks first, sends an ordinary reject and goes back', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    await mount({ isResumed: true })
    await press('decline')
    expect(mockReject).not.toHaveBeenCalled()
    await act(async () => alert.mock.calls[0][2]?.[1].onPress?.())
    expect(mockReject.mock.calls).toEqual([[5]])
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1)
  })

  test('nothing to choose: waits for the user, who may still decline', async () => {
    mockLoad.mockResolvedValue({ data: { data: { convertAcademies: [] } } })
    await mount({ isResumed: true })
    expect(mockSubmit).not.toHaveBeenCalled()
    await press('continue_linking')
    expect(mockSubmit).toHaveBeenCalledWith(5, { academyIds: [] })
  })
})

describe('submit', () => {
  test('stores the new tokens and shows the approved screen', async () => {
    await mount()
    await press('continue_linking')
    expect(mockStorage).toEqual({ ACCESS_TOKEN: 'new-access', REFRESH_TOKEN: 'new-refresh' })
    expect(mockAuth.setUserCustom).toHaveBeenCalled()
    expect(mockNavigation.replace.mock.calls[0][1]).toMatchObject({ approved: true })
  })

  test('a failed submit is not a trap: back is open and goes Home', async () => {
    mockSubmit.mockRejectedValue(new Error('Network Error'))
    await mount()
    expect(mockShouldBlock()).toBe(true)
    await press('continue_linking')
    expect(mockShowBack).toBe(true)
    expect(mockShouldBlock()).toBe(false)
    act(() => mockBack())
    expect(mockResetToHome).toHaveBeenCalledTimes(1)
  })

  test('share link: no way back while submitting, open again before and after', async () => {
    let rejectSubmit: (error: Error) => void = () => {}
    mockSubmit.mockReturnValue(new Promise((_, reject) => (rejectSubmit = reject)))
    useAccountLinkingStore.getState().setIsFromShareLink(true)
    await mount()
    expect(mockShouldBlock()).toBe(false)
    await press('continue_linking')
    expect(mockShouldBlock()).toBe(true)
    expect(mockShowBack).toBe(false)
    await act(async () => rejectSubmit(new Error('Network Error')))
    expect(mockShouldBlock()).toBe(false)
    expect(mockShowBack).toBe(true)
  })

  test('share link: a completed submit can leave although it is still finishing', async () => {
    let blockedOnLeave: boolean | undefined
    mockNavigation.replace.mockImplementationOnce(() => (blockedOnLeave = mockShouldBlock()))
    useAccountLinkingStore.getState().setIsFromShareLink(true)
    await mount()
    await press('continue_linking')
    expect(blockedOnLeave).toBe(false)
  })

  test('two taps in the same frame submit once', async () => {
    await mount()
    const button = renderer.root.findAll(
      (n) =>
        typeof n.props.onPress === 'function' && n.findAll((c) => c.props.children === 'continue_linking').length > 0
    )
    const { onPress } = button[button.length - 1].props
    await act(async () => {
      onPress?.()
      onPress?.()
    })
    expect(mockSubmit).toHaveBeenCalledTimes(1)
  })

  test('an accepted link left over from another child does not open the way back', async () => {
    useAccountLinkingStore.getState().setAcceptedLinkId(99)
    await mount()
    expect(mockShowBack).toBe(false)
    expect(mockShouldBlock()).toBe(true)
  })

  test('converting an already linked child leaves no accepted link behind', async () => {
    mockConvert.mockResolvedValue({ data: { data: null } })
    await mount({ isLinkingFlow: false })
    await press('select_all')
    await press('confirm_convert')
    expect(mockConvert).toHaveBeenCalled()
    expect(useAccountLinkingStore.getState().acceptedLinkId).toBeNull()
  })

  test('the student rejected the link: nothing blocks leaving', async () => {
    await mount()
    act(() => useAccountLinkingStore.getState().setIsCancelledByStudent(true))
    expect(mockShouldBlock()).toBe(false)
  })

  test('a logout while submitting drops the tokens and does not sign in again', async () => {
    let resolveSubmit: (value: unknown) => void = () => {}
    mockSubmit.mockReturnValue(new Promise((resolve) => (resolveSubmit = resolve)))
    await mount()
    await press('continue_linking')
    logout()
    expect(mockShouldBlock()).toBe(false)
    await act(async () => resolveSubmit(CONVERTED))
    expect(mockSetStorage).not.toHaveBeenCalled()
    expect(mockAuth.setUserCustom).not.toHaveBeenCalled()
    expect(mockRevoke).toHaveBeenCalledWith('new-refresh', 'a', false)
    expect(mockToast.success).not.toHaveBeenCalled()
    expect(mockNavigation.replace).not.toHaveBeenCalled()
  })

  test('a logout while the tokens are written removes them again', async () => {
    mockSetStorage.mockImplementationOnce(async (key: string, value: string) => {
      logout()
      mockStorage[key] = value
    })
    await mount()
    await press('continue_linking')
    expect(mockStorage).toEqual({})
    expect(mockAuth.setUserCustom).not.toHaveBeenCalled()
    expect(mockRevoke).toHaveBeenCalledWith('new-refresh', 'a', false)
  })
})
