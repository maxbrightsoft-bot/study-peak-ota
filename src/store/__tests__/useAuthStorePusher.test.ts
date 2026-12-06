const events: string[] = []
let resolveDisconnect: (() => void) | null = null

const mockChannels = new Map<string, any>([['GENERAL-1-CHANNEL', { channelName: 'GENERAL-1-CHANNEL' }]])

const mockPusherInstance: {
  channels: Map<string, any>
  init: jest.Mock
  connect: jest.Mock
  disconnect: jest.Mock
  subscribe: jest.Mock
  unsubscribe: jest.Mock
  getChannel: jest.Mock
} = {
  channels: mockChannels,
  init: jest.fn(async () => {
    events.push('init')
  }),
  connect: jest.fn(async () => {
    events.push('connect')
  }),
  disconnect: jest.fn(
    () =>
      new Promise<void>((resolve) => {
        events.push('disconnect:start')
        resolveDisconnect = () => {
          events.push('disconnect:end')
          resolve()
        }
      })
  ),
  subscribe: jest.fn(async ({ channelName }: { channelName: string }) => {
    events.push(`subscribe:${channelName}`)
    const ch = { channelName }
    mockChannels.set(channelName, ch)
    return ch
  }),
  unsubscribe: jest.fn(async ({ channelName }: { channelName: string }) => {
    events.push(`unsubscribe:${channelName}`)
    mockChannels.delete(channelName)
  }),
  getChannel: jest.fn((channelName: string) => mockChannels.get(channelName))
}

jest.mock('@pusher/pusher-websocket-react-native', () => ({
  Pusher: {
    getInstance: () => mockPusherInstance
  }
}))

jest.mock('zustand/middleware/immer', () => ({
  immer:
    (initializer: (set: unknown, get: unknown, api: unknown) => unknown) =>
    (set: (fn: (s: object) => object) => void, get: unknown, api: unknown) =>
      initializer(
        (partial: unknown) =>
          set((state: object) => {
            if (typeof partial !== 'function') return { ...state, ...(partial as object) }
            const draft: Record<string, unknown> = { ...state }
            for (const [k, v] of Object.entries(draft)) if (Array.isArray(v)) draft[k] = [...v]
            const result: unknown = Reflect.apply(partial, undefined, [draft])
            return (result as object | undefined) ?? draft
          }),
        get,
        api
      )
}))

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
  removeItem: jest.fn(),
  multiRemove: jest.fn()
}))

jest.mock('@/services/api/apiClient', () => ({ api: { post: jest.fn() } }))
jest.mock('@/services/socket', () => ({ disconnectSocket: jest.fn() }))
jest.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: { signOut: jest.fn() } }))
jest.mock('@react-native-firebase/crashlytics', () => () => ({ setUserId: jest.fn(), setAttributes: jest.fn() }))
jest.mock('react-native-device-info', () => ({ getUniqueId: jest.fn(async () => 'test-device') }))
jest.mock('@/utils/helpers', () => ({
  getRefreshToken: jest.fn(),
  toast: { dismiss: jest.fn() }
}))

import useAuthStore from '../useAuthStore'

describe('useAuthStore Pusher lifecycle serialization', () => {
  beforeEach(() => {
    events.length = 0
    jest.clearAllMocks()
    resolveDisconnect = null
    mockPusherInstance.channels.clear()
    jest.clearAllMocks()
  })

  test('serializes concurrent disconnectPusher and initializePusher so init never overlaps disconnect', async () => {
    const p = await useAuthStore.getState().initializePusher('academy-a', false)
    expect(p).toBe(mockPusherInstance)
    await useAuthStore.getState().subscribeChannel(p, 'GENERAL-1-CHANNEL', () => [])

    events.length = 0
    jest.clearAllMocks()

    // Simulate simultaneous disconnects + sibling hook unsubscribes + reconnect on the same tick
    const d1 = useAuthStore.getState().disconnectPusher(p, { channelName: 'GENERAL-1-CHANNEL' } as any)
    const d2 = useAuthStore.getState().disconnectPusher(p, { channelName: 'OTHER-CHANNEL' } as any)
    await useAuthStore.getState().unsubscribeChannelSafe(p, 'same-tick-channel')
    const initNext = useAuthStore.getState().initializePusher('academy-b', false)

    // Allow queued microtasks to reach disconnect
    await new Promise((r) => setTimeout(r, 0))
    expect(events).toEqual(['unsubscribe:GENERAL-1-CHANNEL', 'disconnect:start'])
    expect(mockPusherInstance.init).not.toHaveBeenCalled()
    expect(mockPusherInstance.unsubscribe).toHaveBeenCalledTimes(1)

    // Unsubscribe from a dying hook after disconnect started must not call native unsubscribe
    await useAuthStore.getState().unsubscribeChannelSafe(p, 'announcement-a')
    expect(mockPusherInstance.unsubscribe).toHaveBeenCalledTimes(1)

    resolveDisconnect?.()
    await Promise.all([d1, d2, initNext])

    expect(events).toEqual([
      'unsubscribe:GENERAL-1-CHANNEL',
      'disconnect:start',
      'disconnect:end',
      'init',
      'connect'
    ])
    expect(mockPusherInstance.disconnect).toHaveBeenCalledTimes(1)
    expect(mockPusherInstance.channels.size).toBe(0)
    expect(useAuthStore.getState().pusherAcademyDomain).toBe('academy-b')
  })
})

