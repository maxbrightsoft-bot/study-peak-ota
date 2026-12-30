import { Pusher } from '@pusher/pusher-websocket-react-native'
import useAuthStore from '../useAuthStore'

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

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('@pusher/pusher-websocket-react-native', () => ({ Pusher: { getInstance: jest.fn() } }))
jest.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: { signOut: jest.fn() } }))
jest.mock('@react-native-firebase/crashlytics', () => () => ({ setUserId: jest.fn(), setAttributes: jest.fn() }))
jest.mock('@/services/socket', () => ({ disconnectSocket: jest.fn() }))
jest.mock('@/services/api/apiClient', () => ({ api: { post: jest.fn() } }))
jest.mock('@/services/auth/deviceBinding', () => ({ discardRefreshTokenIfRestored: jest.fn() }))
jest.mock('@/containers/Login/apiClients/authTokenService', () => ({ apiRevokeToken: jest.fn() }))
jest.mock('@/utils/helpers/pusher', () => ({
  autoReconnectPusher: jest.fn(),
  setPusherDisconnectRequested: jest.fn()
}))
jest.mock('@/utils/helpers', () => ({
  getRefreshToken: jest.fn(),
  toast: { error: jest.fn(), dismiss: jest.fn() }
}))

/** Like the library: one object for the whole app, and a channel it still knows is not subscribed again. */
const mockLibrary = () => {
  const channels = new Map<string, object>()
  const nativeSubscribe = jest.fn()
  return {
    channels,
    nativeSubscribe,
    init: jest.fn(async () => {}),
    connect: jest.fn(async () => {}),
    disconnect: jest.fn(async () => {}),
    getChannel: (name: string) => channels.get(name),
    subscribe: async ({ channelName }: { channelName: string }) => {
      nativeSubscribe(channelName)
      channels.set(channelName, { channelName })
      return channels.get(channelName)
    }
  }
}

test('a new connection (academy switch) subscribes again the channels the closed one had', async () => {
  const library = mockLibrary()
  ;(Pusher.getInstance as jest.Mock).mockReturnValue(library)
  const { initializePusher, subscribeChannel, disconnectPusher } = useAuthStore.getState()

  const first = await initializePusher('sample')
  await subscribeChannel(first, 'NOTIFICATIONS-SAMPLE-GENERAL-CHANNEL', () => [])
  await disconnectPusher(first, undefined)
  const second = await initializePusher('sample')
  await subscribeChannel(second, 'NOTIFICATIONS-SAMPLE-GENERAL-CHANNEL', () => [])

  expect(library.nativeSubscribe).toHaveBeenCalledTimes(2)
})
