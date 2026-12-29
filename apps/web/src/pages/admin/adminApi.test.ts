import { adminFetch } from './adminApi'

const mockFetch = jest.fn()
;(globalThis as { fetch: typeof fetch }).fetch = mockFetch as unknown as typeof fetch

describe('adminFetch', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    sessionStorage.clear()
  })

  it('does not use HTML gateway pages as the error message', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
      headers: {
        get: (key: string) => (key === 'content-type' ? 'text/html' : null)
      },
      json: () => Promise.reject(new Error('not json')),
      text: () => Promise.resolve('<!DOCTYPE html><html><body>Updating</body></html>')
    })

    await expect(adminFetch('/api/admin/servers')).rejects.toThrow('Service unavailable')
  })

  it('rejects a successful HTML body instead of parsing it as JSON', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: {
        get: (key: string) => (key === 'content-type' ? 'text/html' : null)
      },
      json: () => Promise.reject(new Error('not json')),
      text: () => Promise.resolve('<!DOCTYPE html>')
    })

    await expect(adminFetch('/api/admin/servers')).rejects.toThrow('Service unavailable')
  })
})
