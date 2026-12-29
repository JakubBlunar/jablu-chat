import { shouldShowConnectionLost } from './connectionBanner'

describe('shouldShowConnectionLost', () => {
  it('stays hidden while the first connection is still in progress', () => {
    expect(
      shouldShowConnectionLost({ isConnected: false, hasConnected: false, initialWaitElapsed: false })
    ).toBe(false)
  })

  it('appears if the first connection never succeeds', () => {
    expect(
      shouldShowConnectionLost({ isConnected: false, hasConnected: false, initialWaitElapsed: true })
    ).toBe(true)
  })

  it('appears after a later disconnect', () => {
    expect(
      shouldShowConnectionLost({ isConnected: false, hasConnected: true, initialWaitElapsed: false })
    ).toBe(true)
  })

  it('hides once the socket is connected', () => {
    expect(
      shouldShowConnectionLost({ isConnected: true, hasConnected: false, initialWaitElapsed: true })
    ).toBe(false)
  })
})
