export class ApiError extends Error {
  readonly status: number
  readonly body: unknown

  constructor(message: string, status: number, body: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.body = body
  }
}

export function isGatewayStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504
}

export function looksLikeMarkup(text: string): boolean {
  const start = text.trimStart().slice(0, 32).toLowerCase()
  return start.startsWith('<!doctype') || start.startsWith('<html') || start.startsWith('<head') || start.startsWith('<body')
}

export function fallbackApiErrorMessage(status: number, statusText: string): string {
  if (isGatewayStatus(status)) return 'Service unavailable'
  return statusText || 'Request failed'
}
