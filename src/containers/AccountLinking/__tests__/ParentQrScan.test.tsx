import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import ParentQrScan from '../view/ParentQrScan'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), replace: jest.fn() }),
  useFocusEffect: (effect: () => void) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { useEffect: useMockEffect } = require('react')
    useMockEffect(effect, [effect])
  }
}))
jest.mock('@/navigators/NavigationHelpers', () => ({
  currentScreen: jest.fn(),
  currentRoute: jest.fn(),
  navigate: jest.fn()
}))
let mockScan: ((event: { data: string }) => Promise<void>) | undefined
jest.mock('expo-camera', () => ({
  useCameraPermissions: () => [{ granted: true }, jest.fn()],
  CameraView: (props: { onBarcodeScanned?: typeof mockScan }) => {
    mockScan = props.onBarcodeScanned
    return null
  }
}))
jest.mock('@/utils/helpers', () => ({ toast: { error: jest.fn(), info: jest.fn() }, getMessageFromError: () => 'error' }))
jest.mock('@/store/useAuthStore', () => {
  const state = { setLoading: jest.fn(), user: { superId: 1 } }
  const hook = (selector: (s: object) => unknown) => selector(state)
  hook.getState = () => state
  return { __esModule: true, default: hook }
})
jest.mock('@/store/useAccountLinkingStore', () => {
  const state = { setStudentEmail: jest.fn() }
  const hook = (selector: (s: object) => unknown) => selector(state)
  hook.getState = () => state
  return {
    __esModule: true,
    default: hook,
    buildAccountLinkingChannelName: () => 'channel',
    waitForPusherSubscribed: () => Promise.resolve(false)
  }
})
jest.mock('../utils/parseLinkQr', () => ({ parseLinkQr: () => ({ key: 'key' }) }))
jest.mock('../apiClients', () => ({
  verifyCodeLinkAccountApi: jest.fn(() => Promise.resolve({ data: { data: { id: 5, studentEmail: 's@test.dev' } } })),
  getAccountLinkDetailApi: jest.fn(),
  rejectLinkAccountApi: jest.fn(() => Promise.resolve({}))
}))
const { rejectLinkAccountApi: mockReject } = jest.requireMock('../apiClients')
jest.mock('../components/Navbar', () => ({ __esModule: true, default: () => null }))
jest.mock('../components/ParentLinkTabs', () => ({ __esModule: true, default: () => null }))

test('a scanned link that cannot be followed is cancelled only while still pending', async () => {
  let renderer: ReturnType<typeof create> | undefined
  await act(async () => {
    renderer = create(createElement(ParentQrScan))
  })
  await act(async () => void (await mockScan?.({ data: 'qr' })))
  expect(mockReject.mock.calls).toEqual([[5, { onlyPending: true }]])
  await act(async () => renderer?.unmount())
})
