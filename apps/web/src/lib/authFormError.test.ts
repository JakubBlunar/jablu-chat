import { ApiError } from './api/errors'
import { authFormErrorMessage } from './authFormError'

const t = (key: string) => key

describe('authFormErrorMessage', () => {
  it('localizes gateway outages instead of showing the raw client message', () => {
    expect(authFormErrorMessage(new ApiError('Service unavailable', 503, undefined), t)).toBe('serverUnavailable')
  })

  it('localizes known login failures', () => {
    expect(authFormErrorMessage(new ApiError('Invalid email or password', 401, undefined), t)).toBe('invalidCredentials')
  })

  it('keeps unmapped API validation messages', () => {
    expect(authFormErrorMessage(new ApiError('Invalid credentials', 401, undefined), t)).toBe('Invalid credentials')
  })

  it('never surfaces markup', () => {
    expect(authFormErrorMessage(new ApiError('<!DOCTYPE html><html></html>', 500, undefined), t)).toBe(
      'serverUnavailable'
    )
  })

  it('falls back for unknown failures', () => {
    expect(authFormErrorMessage(new Error('boom'), t)).toBe('genericError')
  })
})
