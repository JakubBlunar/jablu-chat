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

export type ErrorResponseLike = {
  status: number
  statusText?: string
  headers: { get(name: string): string | null }
  json: () => Promise<unknown>
  text: () => Promise<string>
}

export async function readApiError(res: ErrorResponseLike): Promise<ApiError> {
  const statusText = res.statusText ?? ''
  const contentType = res.headers.get('content-type') ?? ''
  const isJson = contentType.includes('application/json')
  let errBody: unknown
  let message = fallbackApiErrorMessage(res.status, statusText)

  if (isJson) {
    try {
      errBody = await res.json()
      if (errBody && typeof errBody === 'object' && 'message' in errBody) {
        const msg = (errBody as { message: unknown }).message
        if (typeof msg === 'string') message = msg
        else if (Array.isArray(msg)) message = msg.map(String).join(', ')
      }
    } catch {
      errBody = undefined
    }
  } else {
    try {
      const text = await res.text()
      if (text && !looksLikeMarkup(text) && text.length <= 280) message = text
    } catch {
      /* ignore */
    }
  }

  if (looksLikeMarkup(message)) message = fallbackApiErrorMessage(res.status, statusText)
  return new ApiError(message, res.status, errBody)
}

export function unexpectedHtmlSuccess(res: {
  status: number
  headers: { get(name: string): string | null }
}): ApiError | null {
  const contentType = res.headers.get('content-type') ?? ''
  if (!contentType.includes('text/html')) return null
  return new ApiError('Service unavailable', isGatewayStatus(res.status) ? res.status : 503, undefined)
}
