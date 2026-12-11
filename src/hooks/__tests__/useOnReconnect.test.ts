import { createElement } from 'react'
import { AppState } from 'react-native'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import NetInfo from '@react-native-community/netinfo'
import useOnReconnect from '../useOnReconnect'

jest.mock('@react-native-community/netinfo', () => ({ __esModule: true, default: { addEventListener: jest.fn() } }))

const addNetListener = NetInfo.addEventListener as jest.Mock
const onReconnect = jest.fn()
let report: (isConnected: boolean) => void
let changeAppState: (state: string) => void
let addAppListener: jest.SpyInstance
let root: ReactTestRenderer

const mount = (enabled: boolean) => {
  const Host = () => {
    useOnReconnect(onReconnect, enabled)
    return null
  }
  act(() => {
    root = create(createElement(Host))
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  addNetListener.mockImplementation(listener => {
    report = isConnected => listener({ isConnected, isInternetReachable: isConnected ? null : false })
    return () => {}
  })
  addAppListener = jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    changeAppState = listener as (state: string) => void
    return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>
  })
})
afterEach(() => {
  act(() => root.unmount())
  addAppListener.mockRestore()
})

it('does not fire for the first report', () => {
  mount(true)
  report(true)
  expect(onReconnect).not.toHaveBeenCalled()
})

it('fires once when the network comes back', () => {
  mount(true)
  report(false)
  report(true)
  report(true)
  expect(onReconnect).toHaveBeenCalledTimes(1)
})

it('fires when the app returns to the foreground', () => {
  mount(true)
  changeAppState('background')
  changeAppState('active')
  expect(onReconnect).toHaveBeenCalledTimes(1)
})

it('does nothing when disabled', () => {
  mount(false)
  expect(addNetListener).not.toHaveBeenCalled()
  expect(addAppListener).not.toHaveBeenCalled()
})
