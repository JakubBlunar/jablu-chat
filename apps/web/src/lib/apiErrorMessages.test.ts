import { ApiError } from './api/errors'
import { mappedApiErrorKey, userFacingErrorMessage } from './apiErrorMessages'

describe('userFacingErrorMessage', () => {
  it('localizes gateway outages', () => {
    expect(userFacingErrorMessage(new ApiError('Service unavailable', 503, undefined), 'fallback')).toBe(
      'The server is updating or temporarily unreachable. Please wait a moment and try again.'
    )
  })

  it('localizes known API messages', () => {
    expect(mappedApiErrorKey('Invalid email or password')).toBe('apiErrors.invalidCredentials')
    expect(userFacingErrorMessage(new ApiError('Invalid email or password', 401, undefined), 'fallback')).toBe(
      'Invalid email or password'
    )
  })

  it('never surfaces markup', () => {
    expect(userFacingErrorMessage(new ApiError('<!DOCTYPE html><html></html>', 500, undefined), 'fallback')).toBe(
      'The server is updating or temporarily unreachable. Please wait a moment and try again.'
    )
  })

  it('keeps ordinary error messages and uses the fallback otherwise', () => {
    expect(userFacingErrorMessage(new Error('boom'), 'fallback')).toBe('boom')
    expect(userFacingErrorMessage('nope', 'fallback')).toBe('fallback')
  })
})
