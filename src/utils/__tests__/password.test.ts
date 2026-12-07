import type { TFunction } from 'i18next'
import { isValidPassword, newPasswordSchema, PASSWORD_MIN_LENGTH } from '../helpers/password'

const t = ((key: string) => key) as unknown as TFunction
const errorOf = (v: string) => {
  try {
    newPasswordSchema(t).validateSync(v)
    return null
  } catch (e: any) {
    return e.errors
  }
}

describe('password rules match backend PasswordRules', () => {
  it('uses min length 8', () => expect(PASSWORD_MIN_LENGTH).toBe(8))

  it('rejects 7 chars with policy message', () => expect(errorOf('abcdefg')).toEqual(['password_policy_violation']))

  it('accepts 8 lowercase chars (no upper/digit required)', () => expect(errorOf('abcdefgh')).toBeNull())

  it('treats empty and whitespace-only as required', () => {
    expect(errorOf('')).toEqual(['new_password_required'])
    expect(errorOf('        ')).toEqual(['new_password_required'])
  })

  it('counts leading/trailing spaces and does not trim', () => {
    expect(errorOf('  abcdef  ')).toBeNull()
    expect(newPasswordSchema(t).validateSync('  abcdef  ')).toBe('  abcdef  ')
    expect(errorOf(' abcde ')).toEqual(['password_policy_violation'])
  })

  it('counts UTF-16 units like .NET string.Length', () => {
    expect(isValidPassword('비밀번호비밀번호')).toBe(true)
    expect(isValidPassword('😀😀😀😀')).toBe(true)
    expect(isValidPassword('😀😀😀')).toBe(false)
  })
})

describe('one rule for every account', () => {
  // Passwords the removed staff (strong) rule rejected: no uppercase, no digit, or digits only.
  const formerlyWeak = ['abcdefgh', 'password', '12345678', 'ABCDEFGH', 'abc def!']

  it('accepts what the old staff rule rejected, as the after-login check and the new-password form', () => {
    for (const value of formerlyWeak) {
      expect(isValidPassword(value)).toBe(true)
      expect(errorOf(value)).toBeNull()
    }
  })

  it('takes no account or role: a staff caller gets exactly the student rule', () => {
    // Even if a caller passed a role (as the removed staff rule did), the outcome must not change.
    const asStaff = (v: string) => {
      try {
        ;(newPasswordSchema as unknown as (t: TFunction, role: string) => ReturnType<typeof newPasswordSchema>)(t, 'Teacher').validateSync(v)
        return null
      } catch (e: unknown) {
        return (e as { errors?: string[] }).errors
      }
    }
    for (const value of [...formerlyWeak, 'abcdefg', '']) expect(asStaff(value)).toEqual(errorOf(value))
    expect(asStaff('abcdefgh')).toBeNull()
    expect(asStaff('abcdefg')).toEqual(['password_policy_violation'])
  })
})
