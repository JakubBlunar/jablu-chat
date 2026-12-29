import { handleAppNavigation } from './swNavigation'

const mockFetch = jest.fn()
;(globalThis as { fetch: typeof fetch }).fetch = mockFetch as unknown as typeof fetch

function fakeResponse(status: number, body: string) {
  return {
    status,
    text: async () => body
  }
}

describe('handleAppNavigation', () => {
  beforeEach(() => {
    mockFetch.mockReset()
  })

  it('returns a gateway maintenance response instead of the cached shell', async () => {
    const maintenance = fakeResponse(503, '<!DOCTYPE html><h1>Updating</h1>')
    mockFetch.mockResolvedValue(maintenance)
    const fallback = jest.fn()

    const response = await handleAppNavigation({} as Request, fallback)

    expect(response.status).toBe(503)
    expect(await response.text()).toContain('Updating')
    expect(fallback).not.toHaveBeenCalled()
  })

  it('falls back to the cached shell when the network is unreachable', async () => {
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'))
    const shell = fakeResponse(200, '<!DOCTYPE html><title>Jablu</title>')
    const fallback = jest.fn().mockResolvedValue(shell)

    const response = await handleAppNavigation({} as Request, fallback)

    expect(fallback).toHaveBeenCalledTimes(1)
    expect(response).toBe(shell)
  })
})
