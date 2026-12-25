/**
 * The catalogue lists a screen asks for, sent together.
 *
 * Home alone is about twenty lists. Those asked for in the same moment go to
 * the backend as one or two requests (GET /tmdb/rows, up to 8 lists each)
 * instead of one each: it lets 300 requests through per address every 15
 * minutes, which everyone behind the same router shares. The loaders don't
 * know: each still gets the answer to the address it asked for.
 */

/** As many as the backend answers at once (backend/src/lib/catalogRows.ts). */
const MAX_ROWS = 8
/** Lists asked for within this of each other go together. */
const GATHER_MS = 12
const LISTS = /^\/(discover\/(movie|tv)\?|trending\/(movie|tv)(\?|$)|top10\/[A-Z]{2}\/(movie|tv)$)/

type Fetch = typeof window.fetch

interface Waiting {
  path: string
  resolve: (res: Response) => void
  reject: (err: unknown) => void
}

/** When the backend last turned a list down or couldn't be reached. */
let refusedAt = 0

/** The backend didn't answer: what a list would have held isn't known, which is not the same as empty. */
export class CatalogUnavailable extends Error {
  constructor() {
    super('The catalogue isn’t answering right now.')
    this.name = 'CatalogUnavailable'
  }
}

/** The path of a list on the backend ("/trending/tv"), or null for any other request. Pure. */
export function listPath(url: string, apiBase: string): string | null {
  const base = `${apiBase.replace(/\/+$/, '')}/tmdb`
  if (!url.startsWith(`${base}/`)) return null
  const path = url.slice(base.length)
  return LISTS.test(path) ? path : null
}

const answer = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** `fetch`, with the lists gathered. Exported for its tests; the app installs it with batchCatalogRequests. */
export function createCatalogFetch(original: Fetch, apiBase: string, gatherMs = GATHER_MS): Fetch {
  const base = `${apiBase.replace(/\/+$/, '')}/tmdb`
  let waiting: Waiting[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  /** False once the backend turned out not to know /tmdb/rows (one from before 3.0's update). */
  let grouped = true

  const alone = async (path: string) => {
    try {
      const res = await original(`${base}${path}`)
      if (!res.ok) refusedAt = Date.now()
      return res
    } catch (err) {
      refusedAt = Date.now()
      throw err
    }
  }

  const send = async (group: Waiting[]) => {
    // The same list wanted twice in the moment (two rows start from this week's trending) is asked for once
    const paths = [...new Set(group.map((w) => w.path))]
    const each = () => {
      for (const path of paths) {
        const same = group.filter((w) => w.path === path)
        alone(path).then(
          (res) => same.forEach((w, i) => w.resolve(i === same.length - 1 ? res : res.clone())),
          (err) => same.forEach((w) => w.reject(err))
        )
      }
    }
    if (!grouped || paths.length === 1) return each()
    let res: Response
    try {
      res = await original(`${base}/rows?${paths.map((p) => `r=${encodeURIComponent(p)}`).join('&')}`)
    } catch (err) {
      refusedAt = Date.now()
      return group.forEach((w) => w.reject(err))
    }
    if (res.status === 404) {
      grouped = false
      return each()
    }
    const rows = res.ok ? ((await res.json().catch(() => null)) as { rows?: { status: number; body: unknown }[] } | null)?.rows : undefined
    for (const w of group) {
      const row = rows?.[paths.indexOf(w.path)]
      if (!row || row.status !== 200) refusedAt = Date.now()
      w.resolve(row ? answer(row.body, row.status) : answer({ error: 'Unavailable' }, res.ok ? 502 : res.status))
    }
  }

  const flush = () => {
    timer = undefined
    const all = waiting
    waiting = []
    for (let i = 0; i < all.length; i += MAX_ROWS) void send(all.slice(i, i + MAX_ROWS))
  }

  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : ''
    const path = init ? null : listPath(url, apiBase)
    if (!path) return original(input, init)
    return new Promise<Response>((resolve, reject) => {
      waiting.push({ path, resolve, reject })
      timer ??= setTimeout(flush, gatherMs)
    })
  }) as Fetch
}

export function batchCatalogRequests(apiBase: string = import.meta.env.VITE_API_URL): void {
  if (!apiBase || typeof window === 'undefined') return
  window.fetch = createCatalogFetch(window.fetch.bind(window), apiBase)
}

/**
 * Runs a row's loader, telling "nothing there" from "no answer": the loaders
 * turn a refused request into an empty list, which was then kept as the row —
 * and had Home ask for its whole endless feed, looking for something to show.
 */
export async function loadRow<T>(load: () => Promise<T[]>): Promise<T[]> {
  const started = Date.now()
  const items = await load()
  if (items.length === 0 && refusedAt >= started) throw new CatalogUnavailable()
  return items
}

/** A row that couldn't load asks again by itself, this often. */
const TRY_AGAIN_MS = 60_000

/** For the queries behind rows: what's shown stays while the backend isn't answering, and they come back on their own. */
export const rowQueryOptions = {
  retry: (count: number, err: Error) => count < 1 && !(err instanceof CatalogUnavailable),
  refetchInterval: (query: { state: { status: string } }) => (query.state.status === 'error' ? TRY_AGAIN_MS : false),
} as const
