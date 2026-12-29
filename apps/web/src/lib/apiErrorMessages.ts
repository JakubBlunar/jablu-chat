import i18n from 'i18next'
import { ApiError, isGatewayStatus, looksLikeMarkup } from './api/errors'

const API_ERROR_KEYS: Record<string, string> = {
  'Invalid email or password': 'apiErrors.invalidCredentials',
  'Email already in use': 'apiErrors.emailInUse',
  'Username already taken': 'apiErrors.usernameTaken',
  'An invite code is required to register': 'apiErrors.inviteRequired',
  'Invalid invite code': 'apiErrors.invalidInvite',
  'This invite code has already been used': 'apiErrors.inviteUsed',
  'This invite code has expired': 'apiErrors.inviteExpired',
  'This invite code is not for this email address': 'apiErrors.inviteEmailMismatch',
  'Invalid or expired reset token': 'apiErrors.invalidResetToken',
  'Current password is incorrect': 'apiErrors.currentPasswordIncorrect',
  'Password is incorrect': 'apiErrors.passwordIncorrect',
  'Invalid timezone': 'apiErrors.invalidTimezone',
  'Service unavailable': 'serverUnavailableBody',
  'Request failed': 'requestFailed'
}

export function mappedApiErrorKey(message: string): string | undefined {
  if (API_ERROR_KEYS[message]) return API_ERROR_KEYS[message]
  if (/^Too many attempts\. Try again in \d+ seconds\.$/.test(message)) return 'apiErrors.tooManyAttempts'
  return undefined
}

export function userFacingErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (isGatewayStatus(err.status) || err.message === 'Service unavailable' || looksLikeMarkup(err.message)) {
      return i18n.t('common:serverUnavailableBody')
    }
    const key = mappedApiErrorKey(err.message)
    if (key) return i18n.t(`common:${key}`)
    if (err.message.trim()) return err.message
  }
  if (err instanceof Error && err.message.trim() && !looksLikeMarkup(err.message)) {
    const key = mappedApiErrorKey(err.message)
    if (key) return i18n.t(`common:${key}`)
    return err.message
  }
  return fallback
}
