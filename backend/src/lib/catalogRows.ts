/**
 * Several browse rows in one request (GET /tmdb/rows?r=…&r=…).
 *
 * A screen of the app is a dozen catalogue lists, and each used to be a
 * request of its own: twenty for one look at Home, out of the 300 an address
 * gets every 15 minutes — which a household shares, and on mobile networks
 * many households do. The app now asks for a handful of lists at a time, each
 * named by the path it has here ("/discover/movie?with_genres=28").
 *
 * Only the public catalogue lists can be asked for this way, and each is
 * checked exactly as if it had been requested alone.
 */

/** Lists answered per request. The route's own limiter (rowsRateLimiter) counts requests, so this caps the work behind each. */
export const MAX_ROWS = 8
/** The longest list the app asks for is under 300 characters. */
const MAX_PATH = 600

export interface ListAnswer {
  status: number
  body: unknown
  /** Cache-Control for the list on its own. */
  cache?: string
}

export type ListRequest =
  | { list: 'discover' | 'trending'; mediaType: string; query: Record<string, string> }
  | { list: 'top10'; country: string; category: string }

/** The list a path names, or null for anything that isn't one. Pure. */
export function parseRowPath(path: string): ListRequest | null {
  if (path.length > MAX_PATH || !path.startsWith('/')) return null
  const [pathname, search = ''] = path.split('?', 2)
  const parts = pathname.slice(1).split('/')
  const query = Object.fromEntries(new URLSearchParams(search))
  if (parts.length === 2 && (parts[0] === 'discover' || parts[0] === 'trending')) return { list: parts[0], mediaType: parts[1], query }
  if (parts.length === 3 && parts[0] === 'top10') return { list: 'top10', country: parts[1], category: parts[2] }
  return null
}

/** The `r` parameters as given: one, several, or null when there are none or too many. Pure. */
export function rowPaths(value: unknown): string[] | null {
  const paths = typeof value === 'string' ? [value] : Array.isArray(value) ? value : []
  if (paths.length === 0 || paths.length > MAX_ROWS || !paths.every((p) => typeof p === 'string')) return null
  return paths as string[]
}

const isEmpty = (body: unknown) => !((body as { results?: unknown[] } | null)?.results?.length)

/** Every list asked for, in that order; one that fails doesn't take the others with it. */
export async function answerRows(
  paths: string[],
  answer: (request: ListRequest) => Promise<ListAnswer>
): Promise<{ rows: { status: number; body: unknown }[]; cache: string }> {
  const rows = await Promise.all(
    paths.map(async (path) => {
      const request = parseRowPath(path)
      if (!request) return { status: 400, body: { error: 'Not a catalogue list' } }
      try {
        const { status, body } = await answer(request)
        return { status, body }
      } catch {
        return { status: 500, body: { error: 'Failed to fetch the list' } }
      }
    })
  )
  // An empty list may be TMDB not answering (fetchTMDB gives those back empty): not worth keeping for an hour
  const cache = rows.some((r) => r.status !== 200)
    ? 'no-store'
    : rows.some((r) => isEmpty(r.body))
      ? 'public, max-age=60'
      : 'public, max-age=3600, stale-while-revalidate=21600'
  return { rows, cache }
}
