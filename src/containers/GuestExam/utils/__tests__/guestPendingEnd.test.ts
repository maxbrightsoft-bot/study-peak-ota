import AsyncStorage from '@react-native-async-storage/async-storage'
import { encode } from 'base-64'
import { drainGuestEnds, guestTokenExpiry, pendingEndAfterAttempt, queueGuestEnd } from '../guestPendingEnd'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('../../apiClients', () => ({ endGuestExamApi: jest.fn() }))
const { endGuestExamApi: mockEnd } = jest.requireMock('../../apiClients')

const KEY = 'TS_GUEST_PENDING_END'
const NOW = Date.UTC(2026, 11, 8, 10)

const jwt = (payload: object) =>
  `${encode('{"alg":"HS256"}')}.${encode(JSON.stringify(payload)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.sig`

const session = (token: string) => ({ token, code: 'AB12C', domain: 'acme', isLearningSpace: false, backupScope: 'AB12C.x' })

const queued = async () => JSON.parse((await AsyncStorage.getItem(KEY)) || '[]')

beforeEach(async () => {
  jest.clearAllMocks()
  await AsyncStorage.clear()
})

describe('guestTokenExpiry', () => {
  it('reads exp (seconds) from the JWT payload', () => {
    expect(guestTokenExpiry(jwt({ exp: 1800000000 }), NOW)).toBe(1800000000 * 1000)
  })

  it('falls back to a day after now for a token it cannot read', () => {
    expect(guestTokenExpiry('not-a-jwt', NOW)).toBe(NOW + 24 * 3600 * 1000)
  })
})

describe('pendingEndAfterAttempt', () => {
  it('drops it after success, 401 and 404', () => {
    expect(pendingEndAfterAttempt(undefined)).toBe('drop')
    expect(pendingEndAfterAttempt({ response: { status: 401 } })).toBe('drop')
    expect(pendingEndAfterAttempt({ response: { status: 404 } })).toBe('drop')
  })

  it('keeps it without a response or on a temporary server error', () => {
    expect(pendingEndAfterAttempt(new Error('Network Error'))).toBe('keep')
    expect(pendingEndAfterAttempt({ response: { status: 503 } })).toBe('keep')
  })
})

describe('queueGuestEnd / drainGuestEnds', () => {
  it('queues one entry per token, without the backup scope', async () => {
    const token = jwt({ exp: NOW / 1000 + 3600 })
    await queueGuestEnd(session(token), NOW)
    await queueGuestEnd(session(token), NOW)
    expect(await queued()).toEqual([{ token, code: 'AB12C', domain: 'acme', isLearningSpace: false, expiresAt: NOW + 3600 * 1000 }])
  })

  it('retries each queued end, dropping it after success, 401/404 or the token expiry and keeping it offline', async () => {
    const live = (n: number) => jwt({ exp: NOW / 1000 + 3600, n })
    const expired = jwt({ exp: NOW / 1000 - 1 })
    for (const token of [live(1), live(2), live(3), live(4), expired]) await queueGuestEnd(session(token), NOW - 1000)
    mockEnd.mockImplementation(({ token }: { token: string }) => {
      if (token === live(1)) return Promise.resolve({})
      if (token === live(2)) return Promise.reject({ response: { status: 401 } })
      if (token === live(3)) return Promise.reject({ response: { status: 404 } })
      return Promise.reject(new Error('Network Error'))
    })

    await drainGuestEnds(NOW)

    expect(mockEnd).toHaveBeenCalledTimes(4)
    expect(mockEnd).toHaveBeenCalledWith({ token: live(1), code: 'AB12C', domain: 'acme', isLearningSpace: false })
    expect((await queued()).map((e: { token: string }) => e.token)).toEqual([live(4)])
  })

  it('removes the storage key once the queue is empty', async () => {
    await queueGuestEnd(session(jwt({ exp: NOW / 1000 + 60 })), NOW)
    mockEnd.mockResolvedValue({})
    await drainGuestEnds(NOW)
    expect(await AsyncStorage.getItem(KEY)).toBeNull()
  })
})
