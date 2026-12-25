import type { QueryClient } from '@tanstack/react-query'

/**
 * Home's catalog rows, kept on the device between launches: the app opens on
 * the rows it showed last time and refreshes them behind the scenes, rather
 * than drawing grey placeholders until the backend answers (a round trip to
 * Render takes 0.3–0.8 s from India, and much longer while it wakes up).
 *
 * Only the public catalog rows (`['app-row', …]`) — trending, genres, Top 10.
 * Nothing personal is kept: recommendations, Continue Watching and My List
 * belong to an account and are asked for afresh.
 */
const KEY = 'sv-app:rows-cache'
const VERSION = 1
/** Rows older than this are of no use as a first look: the app waits for fresh ones. */
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000
/** Past this the device's storage is better spent elsewhere (a full cache is ~200 KB). */
const MAX_BYTES = 1_500_000
const SAVE_DELAY_MS = 4000

interface Saved {
  v: number
  rows: { key: unknown[]; data: unknown; at: number }[]
}

const isRow = (key: readonly unknown[]) => key[0] === 'app-row'

/** Put last launch's rows in the cache, as they were then (stale, so they refresh when shown). */
export function restoreRowCache(client: QueryClient): void {
  let saved: Saved | null
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null
  } catch {
    return
  }
  if (!saved || saved.v !== VERSION || !Array.isArray(saved.rows)) return
  const now = Date.now()
  for (const row of saved.rows) {
    if (!Array.isArray(row.key) || !isRow(row.key) || !Array.isArray(row.data) || row.data.length === 0) continue
    if (now - row.at > MAX_AGE_MS) continue
    client.setQueryData(row.key, row.data, { updatedAt: row.at })
  }
}

/** Write the rows down a few seconds after they change — off the busy moment of a screen loading. */
export function persistRowCache(client: QueryClient): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    timer = undefined
    const rows = client
      .getQueryCache()
      .findAll({ predicate: (q) => isRow(q.queryKey) && q.state.status === 'success' && Array.isArray(q.state.data) && q.state.data.length > 0 })
      .map((q) => ({ key: q.queryKey as unknown[], data: q.state.data, at: q.state.dataUpdatedAt }))
    try {
      const json = JSON.stringify({ v: VERSION, rows } satisfies Saved)
      if (json.length <= MAX_BYTES) localStorage.setItem(KEY, json)
    } catch {
      /* storage full or unavailable: next launch simply waits for the backend */
    }
  }
  client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success' || !isRow(event.query.queryKey)) return
    // Rows restored at start are written back as they were: only a real answer counts
    if (event.action.manual) return
    if (!timer) timer = setTimeout(save, SAVE_DELAY_MS)
  })
}
