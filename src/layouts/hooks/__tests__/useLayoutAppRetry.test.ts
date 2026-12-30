import { createElement } from 'react'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { AppState } from 'react-native'
import useLayoutApp from '../useLayoutApp'

// useLayoutApp with every collaborator faked: only the AppState wiring of the linked-students retry is under test.
const mockSetUserCustom = jest.fn(() => Promise.resolve())
const mockAuthState: Record<string, unknown> = {
  user: null,
  academies: [{ id: 1 }],
  setUserCustom: mockSetUserCustom,
  setLoadingWithoutOverlay: jest.fn(),
  logout: jest.fn(() => Promise.resolve()),
  setAcademies: jest.fn(),
  setSelectAcademy: jest.fn(),
  initializePusher: jest.fn(),
  pusher: null,
  subscribeChannel: jest.fn(),
  disconnectPusher: jest.fn(),
  redirectUrl: null,
  redirectParams: null,
  clearRedirectUrl: jest.fn()
}
jest.mock('@/store/useAuthStore', () => {
  const hook = (selector: (s: Record<string, unknown>) => unknown) => selector(mockAuthState)
  hook.getState = () => mockAuthState
  return { __esModule: true, default: hook }
})
jest.mock('@/store/useAccountLinkingStore', () => {
  const state = { fetchWaitingApprovalRequestsApi: jest.fn() }
  const hook = (selector: (s: Record<string, unknown>) => unknown) => selector(state)
  hook.getState = () => state
  return { __esModule: true, default: hook }
})
jest.mock('@/utils/helpers/pusher', () => ({ isPusherForOtherAcademy: jest.fn(() => false) }))
jest.mock('@/utils/helpers', () => ({
  checkIsParent: () => false,
  checkIsStudent: () => false,
  getAccessToken: jest.fn(() => Promise.resolve(null)),
  getMessageFromError: jest.fn(),
  toast: { error: jest.fn(), info: jest.fn() }
}))
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
jest.mock('@/layouts/apiClients/academyServices', () => ({ getAcademyDetailApi: jest.fn(), getUserAcademies: jest.fn() }))
jest.mock('@/containers/Login/hooks/useLogin', () => ({
  __esModule: true,
  default: () => ({ handleLoginAccessToken: jest.fn() })
}))
jest.mock('@/utils/storage', () => ({ getDataStorage: jest.fn(() => Promise.resolve(null)) }))
jest.mock('@/utils/constants', () => ({ ACADEMY_DOMAIN: 'ACADEMY_DOMAIN', LEARNING_SPACE: 'LEARNING_SPACE' }))
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn() }),
  useFocusEffect: jest.fn()
}))
jest.mock('@/navigators/NavigationHelpers', () => ({ currentScreen: jest.fn(), navigate: jest.fn() }))
jest.mock('@/navigators/RouteName', () => ({ MainRoutes: {}, Routes: { Auth: {} }, accountLinkingRoutes: [] }))
jest.mock('@/containers/DoExam/apiClients', () => ({ apiJoinExam: jest.fn() }))
jest.mock('@pusher/pusher-websocket-react-native', () => ({}))
jest.mock('@/containers/StudyTimer/hooks/useStudyTimerBadgeRefresh', () => ({ __esModule: true, default: jest.fn() }))
jest.mock('@/containers/StudyTimer/hooks/useStudyTimerGoalNotice', () => ({ __esModule: true, default: jest.fn() }))
jest.mock('@/containers/Announcements/hooks/useAnnouncementRealtime', () => ({ __esModule: true, default: jest.fn() }))
jest.mock('@/services/api/apiClient', () => ({ ensureValidToken: jest.fn(() => Promise.resolve()) }))
jest.mock('../academySwitch', () => ({ performAcademySwitch: jest.fn() }))
jest.mock('../loadSessionInfo', () => ({ loadSessionInfo: jest.fn(() => Promise.resolve()) }))
jest.mock('../joinExamAfterSwitch', () => ({ joinExamAfterSwitch: jest.fn() }))

const mockRetryListener = jest.fn()
jest.mock('../linkedStudentsRetry', () => ({ createLinkedStudentsRetry: jest.fn(() => mockRetryListener) }))
const { createLinkedStudentsRetry: mockCreateLinkedStudentsRetry } = jest.requireMock('../linkedStudentsRetry')

describe('useLayoutApp linked-students retry wiring', () => {
  test('registers the AppState listener built by createLinkedStudentsRetry with the store setUserCustom', async () => {
    const removes: jest.Mock[] = []
    const addEventListener = jest.spyOn(AppState, 'addEventListener').mockImplementation(() => {
      const remove = jest.fn()
      removes.push(remove)
      return { remove }
    })
    let renderer: ReactTestRenderer | undefined
    await act(async () => {
      renderer = create(
        createElement(() => {
          useLayoutApp()
          return null
        })
      )
    })

    expect(mockCreateLinkedStudentsRetry).toHaveBeenCalledWith(mockSetUserCustom)
    expect(addEventListener).toHaveBeenCalledWith('change', mockRetryListener)

    // Removed on unmount.
    const index = addEventListener.mock.calls.findIndex(([, listener]) => listener === mockRetryListener)
    act(() => {
      renderer?.unmount()
    })
    expect(removes[index]).toHaveBeenCalled()
    addEventListener.mockRestore()
  })
})
