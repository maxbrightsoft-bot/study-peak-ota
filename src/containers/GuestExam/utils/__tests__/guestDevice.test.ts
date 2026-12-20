const UUID = '1b4e28ba-2fa1-11d2-883f-0016d3cca427'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => '1b4e28ba-2fa1-11d2-883f-0016d3cca427') }))
jest.mock('../guestPusher', () => ({ stopGuestPusher: jest.fn(() => Promise.resolve()), startGuestPusher: jest.fn() }))
jest.mock('@/navigators/NavigationHelpers', () => ({ navigationRef: { current: undefined } }))
jest.mock('@/languages/i18n', () => ({ __esModule: true, default: { t: (key: string) => key } }))
jest.mock('react-native-toast-message', () => ({ __esModule: true, default: { show: jest.fn() } }))
jest.mock('@/hooks/useServerTime', () => ({ resyncServerTime: jest.fn(), getServerNow: jest.fn() }))
jest.mock('../../apiClients', () => ({ endGuestExamApi: jest.fn(() => Promise.resolve()) }))

// Fresh module registry per test: the device key is memoised in a module variable.
const load = () => {
  jest.resetModules()
  return {
    storage: (() => {
      const mod = require('@react-native-async-storage/async-storage')
      return (mod.default ?? mod) as typeof import('@react-native-async-storage/async-storage').default
    })(),
    crypto: require('expo-crypto') as { randomUUID: jest.Mock },
    device: require('../guestDevice') as typeof import('../guestDevice'),
    navigation: require('../guestNavigation') as typeof import('../guestNavigation'),
    session: require('../guestSession') as typeof import('../guestSession'),
    api: require('../../apiClients') as { endGuestExamApi: jest.Mock }
  }
}

const session = { token: 't', code: 'aB3kZ', domain: 'acad', isLearningSpace: false }
const pointer = { code: 'aB3kZ', domain: 'acad', isLearningSpace: false }

describe('getGuestDeviceKey', () => {
  beforeEach(async () => {
    const { storage } = load()
    await storage.clear()
  })

  it('creates, stores and reuses one key', async () => {
    const { storage, crypto, device } = load()
    const first = await device.getGuestDeviceKey()
    const second = await device.getGuestDeviceKey()
    expect(first).toBe(UUID)
    expect(second).toBe(first)
    expect(await storage.getItem('TS_GUEST_DEVICE_KEY')).toBe(first)
    expect(crypto.randomUUID).toHaveBeenCalledTimes(1)
  })

  it('replaces an invalid stored key', async () => {
    const { storage, device } = load()
    await storage.setItem('TS_GUEST_DEVICE_KEY', 'short')
    expect(await device.getGuestDeviceKey()).toBe(UUID)
  })

  it('reuses a valid stored key', async () => {
    const { storage, crypto, device } = load()
    const stored = 'a'.repeat(40)
    await storage.setItem('TS_GUEST_DEVICE_KEY', stored)
    expect(await device.getGuestDeviceKey()).toBe(stored)
    expect(crypto.randomUUID).not.toHaveBeenCalled()
  })

  it('works when storage fails', async () => {
    const { storage, device } = load()
    jest.spyOn(storage, 'getItem').mockRejectedValue(new Error('boom'))
    jest.spyOn(storage, 'setItem').mockRejectedValue(new Error('boom'))
    const first = await device.getGuestDeviceKey()
    const second = await device.getGuestDeviceKey()
    expect(first).toBe(UUID)
    expect(second).toBe(UUID)
  })
})

describe('peekGuestDeviceKey', () => {
  beforeEach(async () => {
    const { storage } = load()
    await storage.clear()
  })

  it('never creates a key', async () => {
    const { storage, crypto, device } = load()
    expect(await device.peekGuestDeviceKey()).toBeUndefined()
    expect(crypto.randomUUID).not.toHaveBeenCalled()
    expect(await storage.getItem('TS_GUEST_DEVICE_KEY')).toBeNull()
  })

  it('returns a valid stored key and ignores an invalid one', async () => {
    const { storage, device } = load()
    await storage.setItem('TS_GUEST_DEVICE_KEY', 'short')
    expect(await device.peekGuestDeviceKey()).toBeUndefined()
    const stored = 'a'.repeat(40)
    await storage.setItem('TS_GUEST_DEVICE_KEY', stored)
    expect(await device.peekGuestDeviceKey()).toBe(stored)
  })

  it('returns the key created earlier in this run', async () => {
    const { device } = load()
    const created = await device.getGuestDeviceKey()
    expect(await device.peekGuestDeviceKey()).toBe(created)
  })
})

describe('guest resume pointer', () => {
  beforeEach(async () => {
    const { storage } = load()
    await storage.clear()
  })

  it('round-trips and clears', async () => {
    const { storage, device } = load()
    await device.saveGuestResumePointer(pointer)
    expect(await device.loadGuestResumePointer()).toEqual(pointer)
    await device.clearGuestResumePointer()
    expect(await device.loadGuestResumePointer()).toBeUndefined()
    await storage.setItem('TS_GUEST_RESUME', '{"code":""}')
    expect(await device.loadGuestResumePointer()).toBeUndefined()
  })

  it('keeps the backup scope of the attempt, and loads an older pointer without one', async () => {
    const { storage, device } = load()
    await device.saveGuestResumePointer({ ...pointer, backupScope: 'AB12.x' })
    expect((await device.loadGuestResumePointer())?.backupScope).toBe('AB12.x')
    await storage.setItem('TS_GUEST_RESUME', '{"code":"AB12","domain":"d"}')
    expect((await device.loadGuestResumePointer())?.backupScope).toBeUndefined()
  })

  it('ignores a corrupt pointer', async () => {
    const { storage, device } = load()
    await storage.setItem('TS_GUEST_RESUME', 'not json')
    expect(await device.loadGuestResumePointer()).toBeUndefined()
  })
})

describe('forgetGuestAttempt / leaveGuestAttempt', () => {
  beforeEach(async () => {
    const { storage } = load()
    await storage.clear()
  })

  it('forgetGuestAttempt clears the pointer but keeps the device key', async () => {
    const { storage, device, navigation, session: sessionStore } = load()
    const key = await device.getGuestDeviceKey()
    await device.saveGuestResumePointer(pointer)
    await sessionStore.setGuestSession(session)

    await navigation.forgetGuestAttempt()

    expect(await device.loadGuestResumePointer()).toBeUndefined()
    expect(sessionStore.getGuestSession()).toBeUndefined()
    expect(await storage.getItem('TS_GUEST_DEVICE_KEY')).toBe(key)
  })

  it('forgetGuestAttempt clears the pointer first, even if the Pusher stop never finishes', async () => {
    const { storage, device, navigation } = load()
    const key = await device.getGuestDeviceKey()
    await device.saveGuestResumePointer(pointer)
    const pusher = require('../guestPusher') as { stopGuestPusher: jest.Mock }
    pusher.stopGuestPusher.mockReturnValueOnce(new Promise(() => {}))

    void navigation.forgetGuestAttempt()
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(await device.loadGuestResumePointer()).toBeUndefined()
    expect(await storage.getItem('TS_GUEST_DEVICE_KEY')).toBe(key)
  })

  it('dropGuestState keeps the pointer', async () => {
    const { device, navigation } = load()
    await device.saveGuestResumePointer(pointer)
    await navigation.dropGuestState()
    expect(await device.loadGuestResumePointer()).toEqual(pointer)
  })

  it('leaveGuestAttempt clears session and pointer without waiting for the end call', async () => {
    const { device, navigation, session: sessionStore, api } = load()
    api.endGuestExamApi.mockReturnValueOnce(new Promise(() => {}))
    await device.saveGuestResumePointer(pointer)
    await sessionStore.setGuestSession(session)

    await navigation.leaveGuestAttempt(session)

    expect(api.endGuestExamApi).toHaveBeenCalledWith(session)
    expect(sessionStore.getGuestSession()).toBeUndefined()
    expect(await device.loadGuestResumePointer()).toBeUndefined()
  })

  it('leaveGuestAttempt swallows a failing end call', async () => {
    const { navigation, api } = load()
    api.endGuestExamApi.mockRejectedValueOnce({ response: { status: 401 } })
    await expect(navigation.leaveGuestAttempt(session)).resolves.toBeUndefined()
  })
})
