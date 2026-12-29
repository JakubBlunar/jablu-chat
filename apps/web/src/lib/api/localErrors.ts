let localErrorDepth = 0

export function areLocalErrorsActive(): boolean {
  return localErrorDepth > 0
}

/** Suppress the global API toast while a form or dialog shows the failure inline. */
export async function withLocalErrors<T>(run: () => Promise<T>): Promise<T> {
  localErrorDepth++
  try {
    return await run()
  } finally {
    localErrorDepth--
  }
}
