export const INITIAL_CONNECTION_BANNER_DELAY_MS = 2500

export function shouldShowConnectionLost(options: {
  isConnected: boolean
  hasConnected: boolean
  initialWaitElapsed: boolean
}): boolean {
  if (options.isConnected) return false
  return options.hasConnected || options.initialWaitElapsed
}
