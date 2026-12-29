/** Try the network first so a 502/503 maintenance page can replace the SPA.
 *  Fall back to the precached shell only when the network itself fails. */
export async function handleAppNavigation(
  request: Request,
  fallback: () => Promise<Response>
): Promise<Response> {
  try {
    return await fetch(request)
  } catch {
    return fallback()
  }
}
