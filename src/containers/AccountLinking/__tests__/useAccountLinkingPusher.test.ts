import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import useAccountLinkingPusher from '../hooks/useAccountLinkingPusher'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
let mockCurrentRoute: { name: string; params?: object } = { name: 'waiting' }
jest.mock('@/navigators/NavigationHelpers', () => ({
  navigate: jest.fn(),
  goBack: jest.fn(),
  resetToHome: jest.fn(),
  currentRoute: () => mockCurrentRoute,
  currentScreen: () => mockCurrentRoute.name
}))
jest.mock('../utils/openConvertForApprovedLink', () => ({ openConvertForApprovedLink: jest.fn(() => true) }))
const { openConvertForApprovedLink: mockOpenConvert } = jest.requireMock('../utils/openConvertForApprovedLink')
jest.mock('@/navigators/RouteName', () => ({ Routes: { Auth: { ConvertParentRole: 'convert', ParentWaitingApproval: 'waiting' } } }))
const { goBack: mockGoBack, resetToHome: mockResetToHome } = jest.requireMock('@/navigators/NavigationHelpers')
jest.mock('@/utils/helpers', () => ({ toast: { info: jest.fn() }, checkIsParent: () => true }))
const { toast: mockToast } = jest.requireMock('@/utils/helpers')
type Handler = { eventName: string; handler: (data: unknown) => void }
const mockSubscribe = jest.fn((_pusher: unknown, _name: string, _getHandlers: () => Handler[]) => Promise.resolve({}))
const mockAuth = {
  user: { superId: 1 },
  pusher: {},
  subscribeChannel: mockSubscribe,
  unsubscribeChannelSafe: () => Promise.resolve()
}
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: (selector: (s: object) => unknown) => selector(mockAuth)
}))
const mockLinking = { studentEmail: 's@test.dev', methodLink: 0, selectedRole: null, setIsCancelledByStudent: jest.fn() }
jest.mock('@/store/useAccountLinkingStore', () => {
  const hook = (selector: (s: object) => unknown) => selector(mockLinking)
  hook.getState = () => mockLinking
  return { __esModule: true, default: hook, buildAccountLinkingChannelName: () => 'channel' }
})

const Probe = () => {
  useAccountLinkingPusher()
  return null
}
const push = async (eventName: string) => {
  await act(async () => {
    create(createElement(Probe))
  })
  const handlers = mockSubscribe.mock.calls[0][2]()
  act(() => handlers.find((item) => item.eventName === eventName)?.handler({ id: 5 }))
}

beforeEach(() => jest.clearAllMocks())

test('the student rejects while the parent chooses academies: tells the parent and goes Home', async () => {
  mockCurrentRoute = { name: 'convert', params: { linkId: 5, isLinkingFlow: true } }
  await push('student-link-cancelled')
  expect(mockToast.info).toHaveBeenCalledWith('student_cancelled_request')
  expect(mockLinking.setIsCancelledByStudent).toHaveBeenCalledWith(true)
  expect(mockResetToHome).toHaveBeenCalledTimes(1)
  expect(mockGoBack).not.toHaveBeenCalled()
})

// All parents of one student share the code channel.
test.each([
  ['waits', { name: 'waiting', params: { linkData: { id: 9 } } }],
  ['chooses academies', { name: 'convert', params: { linkId: 9, isLinkingFlow: true } }]
])("another parent's request is answered while this parent %s: nothing happens", async (_name, route) => {
  mockCurrentRoute = route
  await push('student-accepted')
  mockSubscribe.mockClear()
  await push('student-link-cancelled')
  expect(mockOpenConvert).not.toHaveBeenCalled()
  expect(mockToast.info).not.toHaveBeenCalled()
  expect(mockLinking.setIsCancelledByStudent).not.toHaveBeenCalled()
  expect(mockGoBack).not.toHaveBeenCalled()
  expect(mockResetToHome).not.toHaveBeenCalled()
})

test('the student approves the request this parent waits for: opens the convert screen', async () => {
  mockCurrentRoute = { name: 'waiting', params: { linkData: { id: 5 } } }
  await push('student-accepted')
  expect(mockOpenConvert).toHaveBeenCalledTimes(1)
})

test('the student rejects while the parent waits: goes back', async () => {
  mockCurrentRoute = { name: 'waiting' }
  await push('student-link-cancelled')
  expect(mockGoBack).toHaveBeenCalledTimes(1)
  expect(mockResetToHome).not.toHaveBeenCalled()
})
