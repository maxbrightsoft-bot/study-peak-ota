import { createReconnectDetector } from '../reconnectDetector'

const online = { isConnected: true, isInternetReachable: true }
const noInternet = { isConnected: true, isInternetReachable: false }
const offline = { isConnected: false, isInternetReachable: false }

describe('createReconnectDetector', () => {
  const onReconnect = jest.fn()
  let report: (state: object, afterMs?: number) => void
  beforeEach(() => {
    jest.useFakeTimers()
    onReconnect.mockClear()
    const detect = createReconnectDetector(onReconnect)
    report = (state, afterMs = 0) => {
      jest.advanceTimersByTime(afterMs)
      detect(state as Parameters<typeof detect>[0])
    }
  })
  afterEach(() => jest.useRealTimers())

  it('reports nothing while the network stays', () => {
    report(online)
    report(online)
    expect(onReconnect).not.toHaveBeenCalled()
  })

  it('reports one return, however many events follow it', () => {
    report(offline)
    report(online)
    report(online)
    report(online)
    expect(onReconnect).toHaveBeenCalledTimes(1)
  })

  it('waits for a reachable internet after the connection is back', () => {
    report(offline)
    report({ isConnected: true, isInternetReachable: null })
    expect(onReconnect).not.toHaveBeenCalled()
    report(online)
    expect(onReconnect).toHaveBeenCalledTimes(1)
  })

  it('ignores an internet that is not reachable for under 1.5 s', () => {
    report(noInternet)
    report(online, 1499)
    expect(onReconnect).not.toHaveBeenCalled()
    report(noInternet)
    report(online, 1500)
    expect(onReconnect).toHaveBeenCalledTimes(1)
  })
})
