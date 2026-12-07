import { shouldExpireGuestOn401, isOwnApiUrl, beginSessionSwitch, endSessionSwitch, isSessionSwitching } from '../sessionGuard'

describe('isOwnApiUrl', () => {
  const base = 'https://api.example.com'

  it('accepts relative urls and urls under the same base', () => {
    expect(isOwnApiUrl('/api/examsession/AB12C/join', base)).toBe(true)
    expect(isOwnApiUrl('api/examsession/AB12C/join', base)).toBe(true)
    expect(isOwnApiUrl(`${base}/api/examsession/AB12C/join`, base)).toBe(true)
  })

  it('rejects another host', () => {
    expect(isOwnApiUrl('https://evil.example/api/examsession/AB12C/join', base)).toBe(false)
    expect(isOwnApiUrl('//evil.example/api/examsession/AB12C/join', base)).toBe(false)
    expect(isOwnApiUrl('https://api.example.com.evil.example/api/x', base)).toBe(false)
  })

  it('rejects an absolute url when no base is configured, and a missing url', () => {
    expect(isOwnApiUrl('https://evil.example/api/x', '')).toBe(false)
    expect(isOwnApiUrl(undefined, base)).toBe(false)
  })
})

describe('session switch flag', () => {
  it('turns on and off with begin/end', () => {
    expect(isSessionSwitching()).toBe(false)
    beginSessionSwitch()
    expect(isSessionSwitching()).toBe(true)
    endSessionSwitch()
    expect(isSessionSwitching()).toBe(false)
  })

  it('stays switching until the outermost switch ends', () => {
    beginSessionSwitch()
    beginSessionSwitch()
    endSessionSwitch()
    expect(isSessionSwitching()).toBe(true)
    endSessionSwitch()
    expect(isSessionSwitching()).toBe(false)
    // An extra end never goes negative.
    endSessionSwitch()
    beginSessionSwitch()
    expect(isSessionSwitching()).toBe(true)
    endSessionSwitch()
  })
})

describe('shouldExpireGuestOn401', () => {
  it('expires the guest session when the 401 came from the current token', () => {
    expect(shouldExpireGuestOn401('Bearer abc', 'abc')).toBe(true)
  })

  it('keeps the session when a late 401 came from an older guest token', () => {
    expect(shouldExpireGuestOn401('Bearer old', 'next')).toBe(false)
  })

  it('keeps the session when there is no current guest session or no sent token', () => {
    expect(shouldExpireGuestOn401('Bearer old', undefined)).toBe(false)
    expect(shouldExpireGuestOn401(undefined, 'next')).toBe(false)
  })
})
