jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: (selector: any) => selector({ setLoading: jest.fn() }),
}))
jest.mock('@/utils/helpers', () => ({
  getErrorMessage: (_t: any, _e: any, fallback: string) => fallback,
  toast: { success: jest.fn(), error: jest.fn() },
}))
jest.mock('@/services/api/authService', () => ({ registerAccountApi: jest.fn() }))
jest.mock('@/languages/i18n', () => ({ default: { t: (k: string) => k } }))

import { getRegisterErrorField, getRegisterErrorMessage } from '../useRegisterEmail'

const t = (k: string) => k
const err = (data: any) => ({ response: { status: 409, data } })

describe('register errors', () => {
  it('detects a taken username in all three languages (title and message)', () => {
    const texts = [
      'This username is already taken.',
      '이미 사용 중인 아이디입니다.',
      'Tên đăng nhập này đã được sử dụng.',
      'UsernameTaken',
    ]
    for (const text of texts) {
      expect(getRegisterErrorField(err({ title: text }))).toBe('userName')
      expect(getRegisterErrorField(err({ message: text }))).toBe('userName')
      expect(getRegisterErrorMessage(t, err({ title: text }))).toBe('username_taken')
    }
  })

  it('still detects a duplicate email', () => {
    expect(getRegisterErrorField(err({ title: 'Email already exist' }))).toBe('email')
    expect(getRegisterErrorField(err({ message: '이미 존재하는 이메일' }))).toBe('email')
    expect(getRegisterErrorMessage(t, err({ title: 'Email already exist' }))).toBe('duplicate_email')
  })

  it('returns undefined for other errors', () => {
    expect(getRegisterErrorField(err({ title: 'Something else' }))).toBeUndefined()
    expect(getRegisterErrorField(undefined)).toBeUndefined()
    expect(getRegisterErrorField({})).toBeUndefined()
  })

  it('no longer maps "create user fail" to the password message', () => {
    const msg = getRegisterErrorMessage(t, err({ title: 'Create user fail' }))
    expect(msg).toBe('an_unexpected_error_has_occurred')
  })

  it('still maps the phone-number text to phone_number_is_not_valid', () => {
    expect(getRegisterErrorMessage(t, err({ title: '전화번호 형식이 올바르지 않습니다' }))).toBe('phone_number_is_not_valid')
    expect(getRegisterErrorMessage(t, err({ title: 'Invalid phone number' }))).toBe('phone_number_is_not_valid')
  })
})
