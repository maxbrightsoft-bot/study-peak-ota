import AsyncStorage from '@react-native-async-storage/async-storage'
import { GUEST_SESSION_KEY } from '@/utils/constants'
import {
  clearGuestSession,
  getGuestAcademyHeaders,
  getGuestSession,
  guestAttemptScope,
  guestBackupKeys,
  guestBackupScope,
  guestKeysToDrop,
  isGuestAcademyOnlyRoute,
  isGuestTokenRoute,
  removeLegacyGuestSession,
  setGuestSession
} from '../guestSession'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)

const BASE = 'https://api.example.com'

describe('isGuestTokenRoute', () => {
  it('allows the guest result and end routes and the Pusher auth route', () => {
    expect(isGuestTokenRoute(`${BASE}/api/guest-exams/result`, 'aB3kZ')).toBe(true)
    expect(isGuestTokenRoute(`${BASE}/api/guest-exams/end`, 'aB3kZ')).toBe(true)
    expect(isGuestTokenRoute(`${BASE}/api/guest-exams/retake`, 'aB3kZ')).toBe(true)
    expect(isGuestTokenRoute(`${BASE}/api/guest-exams/select`, 'aB3kZ')).toBe(true)
    expect(isGuestTokenRoute(`${BASE}/api/auth/pusher`, 'aB3kZ')).toBe(true)
  })

  it('allows the exam routes of the guest code only, with the exact case', () => {
    ;['info', 'join', 'questions', 'answer', 'finish', 'student-pause-resume'].forEach(action =>
      expect(isGuestTokenRoute(`${BASE}/api/examSession/aB3kZ/${action}`, 'aB3kZ')).toBe(true)
    )
    expect(isGuestTokenRoute(`${BASE}/api/examSession/aB3kZ/join?auto=true`, 'aB3kZ')).toBe(true)
    expect(isGuestTokenRoute(`${BASE}/api/examSession/AB3KZ/questions`, 'aB3kZ')).toBe(false)
    expect(isGuestTokenRoute(`${BASE}/api/examSession/Other/questions`, 'aB3kZ')).toBe(false)
  })

  it('never gives the guest token to student-only or public routes', () => {
    expect(isGuestTokenRoute(`${BASE}/api/examSession/aB3kZ/status`, 'aB3kZ')).toBe(false)
    expect(isGuestTokenRoute(`${BASE}/api/examSession/aB3kZ/results`, 'aB3kZ')).toBe(false)
    expect(isGuestTokenRoute(`${BASE}/api/examSession/aB3kZ/results/percentages`, 'aB3kZ')).toBe(false)
    expect(isGuestTokenRoute(`${BASE}/api/examSession/aB3kZ/student-restart`, 'aB3kZ')).toBe(false)
    expect(isGuestTokenRoute(`${BASE}/api/guest-exams/aB3kZ`, 'aB3kZ')).toBe(false)
    expect(isGuestTokenRoute(`${BASE}/api/guest-exams/aB3kZ/start`, 'aB3kZ')).toBe(false)
    expect(isGuestTokenRoute(`${BASE}/api/guest-exams/academies`, 'aB3kZ')).toBe(false)
    expect(isGuestTokenRoute(`${BASE}/api/user/me`, 'aB3kZ')).toBe(false)
    expect(isGuestTokenRoute(`${BASE}/api/auth/time`, 'aB3kZ')).toBe(false)
    expect(isGuestTokenRoute(undefined, 'aB3kZ')).toBe(false)
  })
})

describe('guest session storage', () => {
  it('drops the session and the guest answer backups, and keeps the student keys', async () => {
    await AsyncStorage.setItem('grc.aB3kZ', '{}')
    await AsyncStorage.setItem('grb.aB3kZ', '{}')
    await AsyncStorage.setItem('rc.1.aB3kZ.7', '{}')
    setGuestSession({ token: 't', code: 'aB3kZ', domain: 'eum', isLearningSpace: false })
    expect(getGuestSession()?.code).toBe('aB3kZ')

    await clearGuestSession()

    expect(getGuestSession()).toBeUndefined()
    expect(await AsyncStorage.getAllKeys()).toEqual(['rc.1.aB3kZ.7'])
  })

  it('keeps every scope that still has undelivered answers, and sweeps rejected and 30-day-old ones', async () => {
    await AsyncStorage.clear()
    const now = Date.now()
    const answers = [{ id: 1 }]
    await AsyncStorage.setItem('grc.aB3kZ.child1', JSON.stringify({ lastAnswerTime: now, questions: answers }))
    await AsyncStorage.setItem('grb.aB3kZ.child1', '{}')
    await AsyncStorage.setItem('grc.aB3kZ.child2', JSON.stringify({ lastAnswerTime: now, questions: answers, rejected: true }))
    await AsyncStorage.setItem('grb.aB3kZ.child2', '{}')
    await AsyncStorage.setItem('grc.aB3kZ.child3', JSON.stringify({ lastAnswerTime: now - 31 * 24 * 3600 * 1000, questions: answers }))
    await AsyncStorage.setItem('grc.aB3kZ.child4', JSON.stringify({ lastAnswerTime: now, questions: [] }))

    await clearGuestSession()

    expect([...(await AsyncStorage.getAllKeys())].sort()).toEqual(['grb.aB3kZ.child1', 'grc.aB3kZ.child1'])
  })
})

describe('setGuestSession', () => {
  it('setGuestSession does not write the token to AsyncStorage', async () => {
    await AsyncStorage.clear()
    setGuestSession({ token: 'secret-token', code: 'aB3kZ', domain: 'eum', isLearningSpace: false })

    expect(getGuestSession()?.token).toBe('secret-token')
    expect(await AsyncStorage.getItem(GUEST_SESSION_KEY)).toBeNull()
    expect(await AsyncStorage.getAllKeys()).toEqual([])
  })

  it('clearGuestSession still removes a token written by an older build', async () => {
    await AsyncStorage.setItem(GUEST_SESSION_KEY, '{"token":"old"}')
    await clearGuestSession()
    expect(await AsyncStorage.getItem(GUEST_SESSION_KEY)).toBeNull()
  })
})

describe('removeLegacyGuestSession', () => {
  it('removes only the old persisted guest token key', async () => {
    await AsyncStorage.setItem(GUEST_SESSION_KEY, '{"token":"old"}')
    await AsyncStorage.setItem('grc.aB3kZ', '{}')
    await removeLegacyGuestSession()
    expect(await AsyncStorage.getItem(GUEST_SESSION_KEY)).toBeNull()
    expect(await AsyncStorage.getItem('grc.aB3kZ')).toBe('{}')
  })

  it('never throws', async () => {
    jest.spyOn(AsyncStorage, 'removeItem').mockRejectedValueOnce(new Error('x'))
    await expect(removeLegacyGuestSession()).resolves.toBeUndefined()
  })
})

describe('guest session cleanup and the device key', () => {
  it('clearGuestSession keeps TS_GUEST_DEVICE_KEY and TS_GUEST_RESUME', async () => {
    await AsyncStorage.setItem('TS_GUEST_DEVICE_KEY', 'k'.repeat(36))
    await AsyncStorage.setItem('TS_GUEST_RESUME', '{"code":"aB3kZ","domain":"acad","isLearningSpace":false}')
    setGuestSession({ token: 't', code: 'aB3kZ', domain: 'eum', isLearningSpace: false })

    await clearGuestSession()

    expect(await AsyncStorage.getItem('TS_GUEST_DEVICE_KEY')).toBe('k'.repeat(36))
    expect(await AsyncStorage.getItem('TS_GUEST_RESUME')).not.toBeNull()
  })
})

describe('getGuestAcademyHeaders', () => {
  it('sends the academy header, or the no-academy header for Study Space', () => {
    expect(getGuestAcademyHeaders('eum', false)).toEqual({ 'Academy-Headers': 'eum' })
    expect(getGuestAcademyHeaders('', true)).toEqual({ 'Accept-No-Academy': 'true' })
    expect(getGuestAcademyHeaders('', false)).toEqual({ 'Accept-No-Academy': 'true' })
  })
})

describe('isGuestAcademyOnlyRoute', () => {
  it('matches only the server clock route', () => {
    expect(isGuestAcademyOnlyRoute(`${BASE}/api/auth/time`)).toBe(true)
    expect(isGuestAcademyOnlyRoute(`${BASE}/api/Auth/Time?x=1`)).toBe(true)
    expect(isGuestAcademyOnlyRoute('/api/auth/time')).toBe(true)
  })

  it('never matches the token routes or other auth routes', () => {
    expect(isGuestAcademyOnlyRoute(`${BASE}/api/auth/pusher`)).toBe(false)
    expect(isGuestAcademyOnlyRoute(`${BASE}/api/auth/time/extra`)).toBe(false)
    expect(isGuestAcademyOnlyRoute(`${BASE}/api/auth/login`)).toBe(false)
    expect(isGuestAcademyOnlyRoute(`${BASE}/api/examSession/aB3kZ/info`)).toBe(false)
    expect(isGuestAcademyOnlyRoute(undefined)).toBe(false)
  })

  it('is not a guest-token route, so auth/time never carries the guest token', () => {
    expect(isGuestTokenRoute(`${BASE}/api/auth/time`, 'aB3kZ')).toBe(false)
  })
})

describe('guestAttemptScope', () => {
  it('keeps the old scope for attempt 1 or an older server', () => {
    expect(guestAttemptScope('AB12.k3x', 1)).toBe('AB12.k3x')
    expect(guestAttemptScope('AB12.k3x', undefined)).toBe('AB12.k3x')
  })

  it('gives every later attempt its own scope, replacing the previous suffix', () => {
    expect(guestAttemptScope('AB12.k3x', 2)).toBe('AB12.k3x#2')
    expect(guestAttemptScope('AB12.k3x#2', 3)).toBe('AB12.k3x#3')
  })

  it('works for a session without a scope (older pointer: the bare code)', () => {
    expect(guestAttemptScope('AB12', 2)).toBe('AB12#2')
  })

  it('keeps the first attempt\'s undelivered backup when the session moves to the second one', () => {
    const now = Date.now()
    const pending = JSON.stringify({ lastAnswerTime: now, writtenAt: now, questions: [{ id: 1 }] })
    const second = guestBackupKeys({ code: 'AB12', backupScope: 'AB12.k3x#2' })
    expect(second).toEqual({ recoverKey: 'grc.AB12.k3x#2', rollbackKey: 'grb.AB12.k3x#2' })
    const entries: [string, string | null][] = [
      ['grc.AB12.k3x', pending],
      ['grb.AB12.k3x', '{}'],
      [second.recoverKey, '{}'],
      [second.rollbackKey, '{}']
    ]
    expect(guestKeysToDrop(entries, now, 'AB12.k3x#2')).toEqual([])
    expect(guestKeysToDrop(entries, now)).toEqual([second.recoverKey, second.rollbackKey])
  })
})

describe('guestBackupScope', () => {
  it('is the same for the same child, whatever the spacing of the name or the phone format', () => {
    expect(guestBackupScope('AB12', ' Kim ', '010-1234-5678')).toBe(guestBackupScope('AB12', 'Kim', '01012345678'))
  })

  it('matches the server dedupe: case, inner spacing and Unicode form do not matter', () => {
    const scope = guestBackupScope('AB12', 'Kim Minji', '01012345678')
    expect(guestBackupScope('AB12', 'kim  minji', '01012345678')).toBe(scope)
    // Precomposed vs decomposed Hangul (a Korean IME may send either).
    const composed = guestBackupScope('AB12', '한', '01012345678')
    expect(guestBackupScope('AB12', '한', '01012345678')).toBe(composed)
  })

  it('differs for another name, another phone or another code', () => {
    const scope = guestBackupScope('AB12', 'Kim', '01012345678')
    expect(guestBackupScope('AB12', 'Lee', '01012345678')).not.toBe(scope)
    expect(guestBackupScope('AB12', 'Kim', '01099998888')).not.toBe(scope)
    expect(guestBackupScope('ZZ99', 'Kim', '01012345678')).not.toBe(scope)
  })

  it('starts with the code and never contains the name or the phone', () => {
    const scope = guestBackupScope('AB12', 'Kim', '01012345678')
    expect(scope.startsWith('AB12.')).toBe(true)
    expect(scope).not.toContain('Kim')
    expect(scope).not.toContain('0101234')
  })
})

describe('clearGuestSession keepScope', () => {
  beforeEach(async () => {
    await AsyncStorage.clear()
    await AsyncStorage.multiSet([
      ['grc.AB12.x', 'a'],
      ['grb.AB12.x', 'b'],
      ['grc.AB12.y', 'other child, same code'],
      ['grc.ZZ.x', 'c'],
      [GUEST_SESSION_KEY, 'old']
    ])
  })

  it('keeps only the backups of the attempt to resume and drops every other guest key', async () => {
    await clearGuestSession({ keepScope: 'AB12.x' })
    expect([...(await AsyncStorage.getAllKeys())].sort()).toEqual(['grb.AB12.x', 'grc.AB12.x'])
  })

  it('wipes every guest key without a code to keep', async () => {
    await clearGuestSession()
    expect(await AsyncStorage.getAllKeys()).toEqual([])
  })
})
