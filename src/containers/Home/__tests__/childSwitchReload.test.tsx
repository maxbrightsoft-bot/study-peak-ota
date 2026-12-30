import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import useHomeNotice from '../hooks/useHomeNotice'
import MyWrongNoteCard from '../components/MyWrongNoteCard'
import StudyTimerCard from '../components/StudyTimerCard'
import useRecentTextbook from '../hooks/useRecentTextbook'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null, AntDesign: () => null }))
jest.mock('@/components/Card/CustomCard', () => ({ __esModule: true, default: () => null }))
jest.mock('@/containers/StudyTimer/components/StudyTimerUnreadDot', () => ({ __esModule: true, default: () => null }))
jest.mock('react-native-size-matters', () => ({ ScaledSheet: { create: (s: object) => s }, ms: (n: number) => n }))
jest.mock('@/utils/constants', () => ({ FEATURE_STUDYTIMER: false }))
jest.mock('@react-navigation/native', () => ({
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  useFocusEffect: (effect: () => void | (() => void)) => require('react').useEffect(() => effect(), [effect])
}))
const mockState: Record<string, unknown> = {}
jest.mock('@/store/useAuthStore', () => {
  const useStore = (selector?: (s: Record<string, unknown>) => unknown) => (selector ? selector(mockState) : mockState)
  useStore.getState = () => mockState
  return { __esModule: true, default: useStore }
})
jest.mock('@/navigators/NavigationHelpers', () => ({ navigate: jest.fn() }))
jest.mock('@/utils/storage', () => ({ getDataStorage: jest.fn(async () => null), setDataStorage: jest.fn() }))
jest.mock('@/utils/helpers', () => ({ getErrorMessage: () => '', toast: { error: jest.fn() }, parseUTC: () => 0 }))
jest.mock('@/hooks/useServerTime', () => ({ __esModule: true, default: () => ({ getServerNow: () => new Date() }) }))
jest.mock('@/layouts/hooks/useAlarm', () => ({ __esModule: true, default: () => ({}) }))
const mockGetTimers = jest.fn()
jest.mock('@/layouts/hooks/useTimer', () => ({
  __esModule: true,
  default: () => ({ getTimers: mockGetTimers, studyTimerProps: { subjects: [], time: 0 } })
}))
jest.mock('@/containers/MyWrongNote/hooks/useNowTick', () => ({ __esModule: true, default: () => 0 }))
const mockSummary = jest.fn(() => Promise.reject(new Error('off')))
jest.mock('@/containers/MyWrongNote/apiClients', () => ({ getMyWrongNoteSummaryApi: () => mockSummary() }))
const mockNotices = jest.fn(async () => ({ data: { items: [] } }))
jest.mock('../apiClients', () => ({ getListNotificationApi: () => mockNotices(), getListNoteApi: async () => ({ data: { items: [] } }) }))
const mockTextbooks = jest.fn(async () => ({ data: { items: [{ id: 1 }] } }))
jest.mock('../apiClients/textbookService', () => ({ getTextbookListApi: () => mockTextbooks(), startPageApi: jest.fn() }))
jest.mock('@/containers/Textbook/apiClients/textbookService', () => ({ startTextbook: jest.fn() }))

const subscribeChannel = jest.fn()
const unsubscribeChannelSafe = jest.fn()
const NoticeProbe = () => (useHomeNotice(), null)
const TextbookProbe = () => (useRecentTextbook(), null)

beforeEach(() => {
  jest.clearAllMocks()
  Object.assign(mockState, {
    user: { id: 7, roles: ['Parent'], academyDomain: 'sample' },
    selectedAcademy: { id: 3, domain: 'sample' },
    parentViewMode: { linkId: 1 },
    pusher: {},
    setLoading: jest.fn(),
    subscribeChannel,
    unsubscribeChannelSafe
  })
})

const cases: [string, () => unknown, jest.Mock][] = [
  ['notice', NoticeProbe, mockNotices],
  ['wrong-answer note', MyWrongNoteCard, mockSummary],
  ['study timer', StudyTimerCard, mockGetTimers],
  ['recent textbook', TextbookProbe, mockTextbooks]
]

test.each(cases)('%s card: loads again for another child of the same academy, only then', async (_name, Card, api) => {
  let tree!: { update: (element: unknown) => void }
  await act(async () => {
    tree = create(createElement(Card as never)) as unknown as typeof tree
  })
  const first = api.mock.calls.length
  expect(first).toBeGreaterThan(0)
  await act(async () => tree.update(createElement(Card as never)))
  expect(api).toHaveBeenCalledTimes(first)

  mockState.parentViewMode = { linkId: 2 }
  await act(async () => tree.update(createElement(Card as never)))
  expect(api.mock.calls.length).toBeGreaterThan(first)
})

test('switching child keeps the live notice channels subscribed', async () => {
  let tree!: { update: (element: unknown) => void }
  await act(async () => {
    tree = create(createElement(NoticeProbe)) as unknown as typeof tree
  })
  mockState.parentViewMode = { linkId: 2 }
  await act(async () => tree.update(createElement(NoticeProbe)))
  expect(subscribeChannel).toHaveBeenCalledTimes(3)
  expect(unsubscribeChannelSafe).not.toHaveBeenCalled()
})
