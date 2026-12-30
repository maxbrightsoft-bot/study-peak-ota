import { AccountLinkStatus } from '@/utils/enums'
import { resolvePendingLink } from '../utils/pendingLinkState'
import { getSecondsLeft } from '../utils/expiry'

describe('resolvePendingLink', () => {
  test.each([
    [AccountLinkStatus.StudentApproval, 'approved'],
    [AccountLinkStatus.Accept, 'approved'],
    [AccountLinkStatus.Pending, 'pending'],
    [AccountLinkStatus.Reject, 'closed'],
    [undefined, 'closed'],
    [99 as AccountLinkStatus, 'closed']
  ])('%s is %s', (status, expected) => {
    expect(resolvePendingLink(status)).toBe(expected)
  })
})

describe('getSecondsLeft', () => {
  const now = Date.UTC(2026, 11, 30, 10, 0, 0)

  test('reads the time as UTC with or without Z', () => {
    expect(getSecondsLeft('2026-12-30T10:05:00', now)).toBe(300)
    expect(getSecondsLeft('2026-12-30T10:05:00Z', now)).toBe(300)
  })

  test('is 0 only once the time has passed', () => {
    expect(getSecondsLeft('2026-12-30T10:00:00.400Z', now)).toBe(1)
    expect(getSecondsLeft('2026-12-30T10:00:00Z', now)).toBe(0)
    expect(getSecondsLeft('2026-12-30T09:00:00Z', now)).toBe(0)
  })

  test('is null without a valid time', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    expect(getSecondsLeft(undefined, now)).toBeNull()
    expect(getSecondsLeft('garbage', now)).toBeNull()
  })
})
