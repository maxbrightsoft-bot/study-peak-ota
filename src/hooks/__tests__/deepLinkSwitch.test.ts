import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import { beginAcademySwitch, endAcademySwitch } from '@/services/auth/academySwitchState'
import { bumpSessionEpoch } from '@/services/auth/sessionEpoch'
import { useAcademyDeepLink } from '../useAcademyDeepLink'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))

const mockRouteParams: { current: Record<string, unknown> } = { current: {} }
jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({ params: mockRouteParams.current }),
  useFocusEffect: (effect: () => void | (() => void)) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { useEffect: useMockEffect } = require('react')
    useMockEffect(effect, [effect])
  },
  CommonActions: { reset: jest.fn() }
}))
jest.mock('@/navigators/NavigationHelpers', () => ({
  reset: jest.fn(),
  resetToHome: jest.fn(),
  navigationRef: { current: { dispatch: jest.fn(), canGoBack: jest.fn(() => false), goBack: jest.fn() } }
}))
const { resetToHome: mockResetToHome, navigationRef: mockNavigationRef } = jest.requireMock('@/navigators/NavigationHelpers')
jest.mock('@/navigators/RouteName', () => ({
  MainRoutes: { AuthStack: 'AuthStack' },
  Routes: {
    Auth: {
      Home: 'Home',
      MainTabs: 'MainTabs',
      AccountLinkingGroup: 'AccountLinkingGroup',
      ParentShareLinkConfirm: 'ParentShareLinkConfirm',
      ConvertParentRole: 'ConvertParentRole',
    },
  },
}))
jest.mock('@/store/useAccountLinkingStore', () => ({
  __esModule: true,
  default: {
    getState: () => ({
      clearLinkData: jest.fn(),
      setIsFromShareLink: jest.fn(),
      setTargetDomain: jest.fn(),
    }),
  },
}))
jest.mock('@/containers/AccountLinking/apiClients', () => ({
  getStudentApprovedLinkRequestsApi: jest.fn(() => Promise.resolve({ data: { data: [] } })),
}))
jest.mock('@/demoData/mockInterceptor', () => ({ setDemoMode: jest.fn() }))
jest.mock('@/containers/Setting/hooks/useSetting', () => ({
  DEMO_MODE_STORAGE_KEY: 'DEMO_MODE',
  DEMO_SESSION_BACKUP_STORAGE_KEY: 'DEMO_BACKUP',
  restorePreviousSession: jest.fn()
}))
jest.mock('@/utils/storage', () => ({
  getDataStorage: jest.fn(() => Promise.resolve(null)),
  setDataStorage: jest.fn(() => Promise.resolve()),
  removeDataStorage: jest.fn(() => Promise.resolve())
}))
jest.mock('@/utils/constants', () => ({
  ACADEMY_DOMAIN: 'ACADEMY_DOMAIN',
  LEARNING_SPACE: 'LEARNING_SPACE',
  ACCESS_TOKEN: 'ACCESS_TOKEN',
  REFRESH_TOKEN: 'REFRESH_TOKEN'
}))
jest.mock('@/services/api/apiClient', () => ({ waitForPendingTokenRefresh: () => Promise.resolve() }))
jest.mock('@/utils/helpers', () => ({
  getErrorMessage: (_t: unknown, e: Error) => e?.message,
  toast: { error: jest.fn() },
  getCurrentRole: (roles?: string[]) => (roles?.includes('Parent') ? 'Parent' : 'Student'),
  getRefreshToken: jest.fn()
}))
const { getRefreshToken: mockGetRefreshToken, toast: mockToast } = jest.requireMock('@/utils/helpers')
jest.mock('@/layouts/apiClients/academyServices', () => ({ getUserAcademies: jest.fn(), switchAcademy: jest.fn() }))
const { getUserAcademies: mockGetUserAcademies, switchAcademy: mockSwitchAcademy } =
  jest.requireMock('@/layouts/apiClients/academyServices')
jest.mock('@/containers/Login/apiClients/authTokenService', () => ({ apiRevokeToken: jest.fn(() => Promise.resolve()) }))
const { apiRevokeToken: mockApiRevokeToken } = jest.requireMock('@/containers/Login/apiClients/authTokenService')

const mockHandleLoginAccessToken = jest.fn()
jest.mock('@/containers/Login/hooks/useLogin', () => ({
  __esModule: true,
  default: () => ({ handleLoginAccessToken: (...args: unknown[]) => mockHandleLoginAccessToken(...args) })
}))

const mockState: Record<string, unknown> = {}
jest.mock('@/store/useAuthStore', () => {
  const hook = (selector: (s: Record<string, unknown>) => unknown) => selector(mockState)
  hook.getState = () => mockState
  return { __esModule: true, default: hook }
})

const flush = async () => {
  for (let i = 0; i < 30; i++) {
    await Promise.resolve()
  }
}

const render = async (domain: string) => {
  const result: { isReady?: boolean } = {}
  const Host = () => {
    result.isReady = useAcademyDeepLink('ExamResult', domain).isReady
    return null
  }
  await act(async () => {
    create(createElement(Host))
    await flush()
  })
  return result
}

beforeEach(() => {
  jest.clearAllMocks()
  for (const key of Object.keys(mockState)) delete mockState[key]
  Object.assign(mockState, {
    user: { id: 1, email: 'p@example.com', roles: ['Parent'], academyDomain: 'a' },
    parentViewMode: null,
    selectedStudentSuperId: 21,
    setLoadingWithoutOverlay: jest.fn(),
    setSelectAcademy: jest.fn(),
    setAcademies: jest.fn(),
    setSelectedStudentSuperId: jest.fn((id: number | null) => {
      mockState.selectedStudentSuperId = id
    }),
    setParentViewMode: jest.fn(),
    setPendingRedirectUrl: jest.fn(),
    clearRedirectUrl: jest.fn(),
    syncParentLinkedStudents: jest.fn(() => Promise.resolve([{ id: 7, studentSuperId: 22 }]))
  })
  mockGetRefreshToken.mockResolvedValue('old-refresh')
  mockSwitchAcademy.mockResolvedValue({ data: { accessToken: 'switch-token' } })
  mockHandleLoginAccessToken.mockImplementation(async () => {
    mockGetRefreshToken.mockResolvedValue('new-refresh')
    return true
  })
})

describe('deep link academy switch', () => {
  test('a plain deep link switches through the revoking header path, without redirect', async () => {
    mockRouteParams.current = {}
    mockGetUserAcademies.mockResolvedValue({ data: { items: [{ id: 3, name: 'B', image: '', domain: 'b', roles: ['Student'] }] } })

    await render('b')

    expect(mockSwitchAcademy).toHaveBeenCalledWith(3, 'Student', false)
    // 6th argument = skipRedirect
    expect(mockHandleLoginAccessToken.mock.calls[0][5]).toBe(true)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('old-refresh', 'a', undefined)
    // The current child is kept.
    expect(mockState.selectedStudentSuperId).toBe(21)
  })

  test('an already-linked child switches to that child and revokes the old refresh token', async () => {
    mockRouteParams.current = { isCheckLinkAccount: 'true', idSuperStudent: '22' }
    mockGetUserAcademies.mockResolvedValue({
      data: { items: [{ id: 3, name: 'B', image: '', domain: 'b', roles: ['Parent'], children: [{ id: 7, accountLinkId: 1, studentSuperId: 22 }] }] }
    })
    mockHandleLoginAccessToken.mockImplementation(async () => {
      // setUserCustom inside the login must see the linked child.
      expect(mockState.selectedStudentSuperId).toBe(22)
      mockGetRefreshToken.mockResolvedValue('new-refresh')
      return true
    })

    await render('b')

    expect(mockSwitchAcademy).toHaveBeenCalledWith(3, 'Parent', false)
    expect(mockApiRevokeToken).toHaveBeenCalledWith('old-refresh', 'a', undefined)
    expect(mockState.selectedStudentSuperId).toBe(22)
    expect(mockState.syncParentLinkedStudents).toHaveBeenCalled()
  })

  test('a failed plain switch is reported once, stops, and leaves the current session alone', async () => {
    mockRouteParams.current = {}
    mockGetUserAcademies.mockResolvedValue({ data: { items: [{ id: 3, name: 'B', image: '', domain: 'b', roles: ['Student'] }] } })
    mockSwitchAcademy.mockRejectedValue(new Error('Network Error'))

    await render('b')

    expect(mockSwitchAcademy).toHaveBeenCalledTimes(1)
    expect(mockHandleLoginAccessToken).not.toHaveBeenCalled()
    expect(mockApiRevokeToken).not.toHaveBeenCalled()
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(mockState.setSelectAcademy).not.toHaveBeenCalled()
    expect(mockState.selectedStudentSuperId).toBe(21)
  })

  test('failedDeepLinkSwitchStopsResult: a failed switch never opens the result screen in the current academy', async () => {
    mockRouteParams.current = {}
    mockGetUserAcademies.mockResolvedValue({ data: { items: [{ id: 3, name: 'B', image: '', domain: 'b', roles: ['Student'] }] } })
    mockSwitchAcademy.mockRejectedValue(new Error('Network Error'))

    const result = await render('b')

    // Reported once (toast), the result screen stays on its loader and the user is taken back.
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(result.isReady).toBe(false)
    expect(mockResetToHome).toHaveBeenCalledTimes(1)
  })

  test('a failed switch overtaken by a newer switch leaves the navigation to that switch', async () => {
    mockRouteParams.current = {}
    mockGetUserAcademies.mockResolvedValue({ data: { items: [{ id: 3, name: 'B', image: '', domain: 'b', roles: ['Student'] }] } })
    mockHandleLoginAccessToken.mockResolvedValue(false)
    mockNavigationRef.current.canGoBack.mockReturnValue(true)
    // A newer switch is still running when this one reports its failure.
    beginAcademySwitch()
    try {
      const result = await render('b')
      expect(result.isReady).toBe(false)
    } finally {
      endAcademySwitch()
    }

    expect(mockNavigationRef.current.goBack).not.toHaveBeenCalled()
    expect(mockResetToHome).not.toHaveBeenCalled()
    mockNavigationRef.current.canGoBack.mockReturnValue(false)
  })

  test('a failed switch overtaken by a switch that already finished leaves the navigation to it', async () => {
    mockRouteParams.current = {}
    mockGetUserAcademies.mockResolvedValue({ data: { items: [{ id: 3, name: 'B', image: '', domain: 'b', roles: ['Student'] }] } })
    mockHandleLoginAccessToken.mockImplementation(async () => {
      // A newer switch starts (epoch bump), runs and ends while this one logs in: nothing is in flight afterwards.
      beginAcademySwitch()
      bumpSessionEpoch()
      endAcademySwitch()
      return false
    })

    const result = await render('b')

    expect(result.isReady).toBe(false)
    expect(mockNavigationRef.current.goBack).not.toHaveBeenCalled()
    expect(mockResetToHome).not.toHaveBeenCalled()
  })

  test('a failed switch goes back when there is a screen to go back to', async () => {
    mockRouteParams.current = {}
    mockGetUserAcademies.mockResolvedValue({ data: { items: [{ id: 3, name: 'B', image: '', domain: 'b', roles: ['Student'] }] } })
    mockHandleLoginAccessToken.mockResolvedValue(false)
    mockNavigationRef.current.canGoBack.mockReturnValueOnce(true)

    const result = await render('b')

    expect(result.isReady).toBe(false)
    expect(mockNavigationRef.current.goBack).toHaveBeenCalledTimes(1)
    expect(mockResetToHome).not.toHaveBeenCalled()
  })

  test('a failed switch does not go on to pick the child', async () => {
    mockRouteParams.current = { isCheckLinkAccount: 'true', idSuperStudent: '22' }
    mockGetUserAcademies.mockResolvedValue({
      data: { items: [{ id: 3, name: 'B', image: '', domain: 'b', roles: ['Parent'], children: [{ id: 7, accountLinkId: 1, studentSuperId: 22 }] }] }
    })
    mockSwitchAcademy.mockRejectedValue(new Error('Network Error'))

    await render('b')

    expect(mockState.selectedStudentSuperId).toBe(21)
    expect(mockState.syncParentLinkedStudents).not.toHaveBeenCalled()
  })

  test('offline getUserAcademies failure stops plain deep link switch and returns Home without opening result', async () => {
    mockRouteParams.current = {}
    mockGetUserAcademies.mockRejectedValue(new Error('Network Error'))

    const result = await render('b')

    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(mockToast.error).toHaveBeenCalledWith('Network Error')
    expect(result.isReady).toBe(false)
    expect(mockResetToHome).toHaveBeenCalledTimes(1)
    expect(mockSwitchAcademy).not.toHaveBeenCalled()
  })

  test('offline getUserAcademies failure stops share-link check without redirecting to confirm', async () => {
    mockRouteParams.current = { isCheckLinkAccount: 'true', idSuperStudent: '22' }
    mockGetUserAcademies.mockRejectedValue(new Error('Network Error'))

    const result = await render('b')

    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(mockToast.error).toHaveBeenCalledWith('Network Error')
    expect(result.isReady).toBe(false)
    expect(mockResetToHome).toHaveBeenCalledTimes(1)
    expect(mockNavigationRef.current.dispatch).not.toHaveBeenCalled()
  })

  test('missing target academy in getUserAcademies stops plain deep link and reports academy_not_found', async () => {
    mockRouteParams.current = {}
    mockGetUserAcademies.mockResolvedValue({ data: { items: [{ id: 1, name: 'A', image: '', domain: 'a', roles: ['Student'] }] } })

    const result = await render('b')

    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(mockToast.error).toHaveBeenCalledWith('academy_not_found')
    expect(result.isReady).toBe(false)
    expect(mockResetToHome).toHaveBeenCalledTimes(1)
    expect(mockSwitchAcademy).not.toHaveBeenCalled()
  })
})
