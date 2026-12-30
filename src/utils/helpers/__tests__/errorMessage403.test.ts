import { TFunction } from 'i18next'
import { getErrorMessage, getMessageFromError, resolveIdLinkAccount } from '../index'

jest.mock('@/languages/i18n', () => ({ __esModule: true, default: { t: (key: string) => key } }))
jest.mock('react-native-toast-message', () => ({ __esModule: true, default: { show: jest.fn(), hide: jest.fn() } }))
jest.mock('@/utils/storage', () => ({ getDataStorage: jest.fn() }))
jest.mock('@/hooks/useActivityTracking', () => ({ trackErrorStandalone: jest.fn(() => Promise.resolve()) }))
jest.mock('@/store/useAuthStore', () => ({ __esModule: true, default: { getState: () => ({ user: null, parentViewMode: null }) } }))
jest.mock('@/theme', () => ({ palette: {} }))

const t = ((key: string) => `t:${key}`) as unknown as TFunction<'translation', undefined>

const problem = (status: number, code: string, withErrorKey = true) => ({
  response: { status, data: { status, title: code, ...(withErrorKey ? { errorKey: code } : {}) } }
})

describe('403 problem+json translation', () => {
  test('ParentLinkRequired (403) is translated, not shown as the raw code', () => {
    expect(getErrorMessage(t, problem(403, 'ParentLinkRequired'))).toBe('t:parent_link_required')
    expect(getMessageFromError(t, problem(403, 'ParentLinkRequired'))).toBe('t:parent_link_required')
  })

  test('UserNotInAcademy (403) is translated', () => {
    expect(getMessageFromError(t, problem(403, 'UserNotInAcademy'))).toBe('t:user_not_in_academy')
  })

  test('420 RoleIsMissing and LinkAlreadyProcessed are translated', () => {
    expect(getMessageFromError(t, problem(420, 'RoleIsMissing', false))).toBe('t:role_is_missing')
    expect(getMessageFromError(t, problem(420, 'LinkAlreadyProcessed', false))).toBe('t:link_already_processed')
  })

  test('a silent error gives no message', () => {
    expect(getMessageFromError(t, { ...problem(403, 'ParentLinkRequired'), isSilent: true })).toBe('')
  })
})

describe('429', () => {
  test('a known code is translated, an unknown code falls back to the generic text', () => {
    expect(getMessageFromError(t, problem(429, 'TooManyRequests'))).toBe('t:too_many_requests')
    expect(getMessageFromError(t, problem(429, 'Too Many Requests'))).toBe('t:too_many_requests')
    expect(getMessageFromError(t, problem(429, 'SomeUnknownCode'))).toBe('t:too_many_requests')
    expect(getMessageFromError(t, { response: { status: 429, data: 'Too many requests.' } })).toBe('t:too_many_requests')
  })

  test('a sentence from the server is shown', () => {
    expect(getMessageFromError(t, problem(429, 'You can create 10 codes in 10 minutes.'))).toBe(
      'You can create 10 codes in 10 minutes.'
    )
    expect(getMessageFromError(t, problem(429, '잠시 후 다시 시도해 주세요.'))).toBe('잠시 후 다시 시도해 주세요.')
  })
})

describe('resolveIdLinkAccount', () => {
  const academyUser = { academyDomain: 'sample', isLearningSpace: false }

  test('never returns a link id of 0 or below', () => {
    expect(resolveIdLinkAccount(academyUser, { isActive: true, linkId: 0 })).toBeUndefined()
    expect(resolveIdLinkAccount(academyUser, { isActive: true, linkId: -1 })).toBeUndefined()
    expect(resolveIdLinkAccount({ academyDomain: null }, null, () => 0)).toBeUndefined()
  })

  test('returns a valid child link id', () => {
    expect(resolveIdLinkAccount(academyUser, { isActive: true, linkId: 12 })).toBe(12)
    expect(resolveIdLinkAccount({ academyDomain: null }, null, () => 5)).toBe(5)
  })
})
