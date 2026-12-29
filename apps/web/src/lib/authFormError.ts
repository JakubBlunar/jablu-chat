import { ApiError, isGatewayStatus, looksLikeMarkup } from './api/errors'

const AUTH_ERROR_KEYS: Record<string, string> = {
  'Invalid email or password': 'invalidCredentials',
  'Email already in use': 'emailInUse',
  'Username already taken': 'usernameTaken',
  'An invite code is required to register': 'inviteRequired',
  'Invalid invite code': 'invalidInvite',
  'This invite code has already been used': 'inviteUsed',
  'This invite code has expired': 'inviteExpired',
  'This invite code is not for this email address': 'inviteEmailMismatch',
  'Invalid or expired reset token': 'invalidResetLink',
  'Current password is incorrect': 'currentPasswordIncorrect',
  'Password is incorrect': 'passwordIncorrect'
}

export function authFormErrorMessage(err: unknown, translate: (key: string) => string): string {
  if (err instanceof ApiError) {
    if (isGatewayStatus(err.status) || err.message === 'Service unavailable' || looksLikeMarkup(err.message)) {
      return translate('serverUnavailable')
    }
    if (AUTH_ERROR_KEYS[err.message]) return translate(AUTH_ERROR_KEYS[err.message])
    if (/^Too many attempts\. Try again in \d+ seconds\.$/.test(err.message)) return translate('tooManyAttempts')
    if (err.message.trim()) return err.message
  }
  return translate('genericError')
}
