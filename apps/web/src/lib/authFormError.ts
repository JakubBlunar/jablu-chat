import { ApiError, isGatewayStatus, looksLikeMarkup } from './api/errors'

export function authFormErrorMessage(err: unknown, translate: (key: string) => string): string {
  if (err instanceof ApiError) {
    if (isGatewayStatus(err.status) || err.message === 'Service unavailable' || looksLikeMarkup(err.message)) {
      return translate('serverUnavailable')
    }
    if (err.message.trim()) return err.message
  }
  return translate('genericError')
}
