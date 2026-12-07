import type { TFunction } from 'i18next'
import * as Yup from 'yup'

// Mirrors backend PasswordRules, the one rule for every account: not blank, length >= 8, no trimming.
export const PASSWORD_MIN_LENGTH = 8

export const isBlankPassword = (value?: string | null): boolean => !value || value.trim().length === 0

export const isValidPassword = (value?: string | null): boolean =>
  !isBlankPassword(value) && (value as string).length >= PASSWORD_MIN_LENGTH

export const newPasswordSchema = (t: TFunction) =>
  Yup.string()
    .test('required', t('new_password_required'), value => !isBlankPassword(value))
    .test('min-length', t('password_policy_violation'), value => isBlankPassword(value) || isValidPassword(value))
