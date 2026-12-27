import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { LibraryItem } from '@app/library/types'
import { libraryWatching, mergeWatching, readWatching, readWatchingEntries, rememberedWatching, rememberedItems, removeWatching, saveLibraryWatching, saveWatching, watchedAt, type WatchedItem } from './watching'

const real = { fetch: globalThis.fetch, storage: globalThis.localStorage }
/** An account's list as the backend keeps it. */
let db: WatchedItem[] = []
let status = 200
let sent: number[] = []
/** Requests of this method wait for `let go` before the backend sees them. */
let held: { method: string; until: Promise<void> } | null = null
const hold = (method: string) => {
  let letGo = () => {}
  held = { method, until: new Promise<void>((resolve) => (letGo = resolve)) }
  return () => {
    held = null
    letGo()
  }
}

beforeEach(() => {
  const kept = new Map<string, string>()
  globalThis.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } as unknown as Storage
  db = []
  status = 200
  sent = []
  held = null
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (held?.method === (init?.method ?? 'GET')) await held.until
    if (status !== 200) return new Response('{}', { status })
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : null
    if (String(input).endsWith('continue-watching-details')) return Response.json((body as WatchedItem[]).map((item) => ({ media: { id: item.tmdbId, title: `Film ${item.tmdbId}` }, item })))
    if (init?.method === 'POST') {
      const item = body as WatchedItem
      sent.push(item.tmdbId)
      db = [{ ...item, updatedAt: new Date().toISOString() }, ...db.filter((i) => i.tmdbId !== item.tmdbId)]
    }
    if (init?.method === 'DELETE') db = db.filter((i) => !String(input).includes(`/${i.tmdbId}/`))
    return Response.json(db)
  }) as unknown as typeof fetch
})
afterEach(() => {
  globalThis.fetch = real.fetch
  globalThis.localStorage = real.storage
})

const film = (tmdbId: number, progress = 0.4) => ({ tmdbId, mediaType: 'movie' as const, progress })
const sam = { key: 'sam', getToken: async () => 'token' }
const guest = { key: 'guest', getToken: null }
const ids = (items: { tmdbId: number }[]) => items.map((i) => i.tmdbId)
const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('Continue Watching', () => {
  test('signed out: the last watched comes first, and is there past twelve titles', async () => {
    for (let id = 1; id <= 15; id++) await saveWatching(guest, film(id))
    const { entries } = await readWatchingEntries(guest)
    expect(ids(entries.map((e) => e.item))).toEqual([15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4])
  })

  test('a save the backend refuses is kept, shown, and sent once it answers', async () => {
    db = [{ ...film(7), updatedAt: '2026-01-01T00:00:00' }]
    await readWatchingEntries(sam)
    status = 429
    await saveWatching(sam, film(8), { id: 8, title: 'Film 8', backdrop_path: null, poster_path: null })
    const refused = await readWatchingEntries(sam)
    expect(refused.state).toBe('offline')
    expect(refused.entries.map((e) => e.media.title)).toEqual(['Film 8', 'Film 7'])
    status = 200
    expect(ids((await readWatching(sam)).items)).toEqual([8, 7])
    await settled()
    expect(sent).toEqual([8])
    expect(ids(db)).toEqual([8, 7])
    await readWatching(sam)
    await settled()
    expect(sent).toEqual([8])
  })

  test('several waiting ones arrive in the order they were watched', async () => {
    status = 500
    for (const id of [1, 2, 3]) await saveWatching(sam, film(id))
    status = 200
    await readWatching(sam)
    await settled()
    expect(sent).toEqual([1, 2, 3])
    expect(ids(db)).toEqual([3, 2, 1])
  })

  test('a sign-in that ran out says so, and loses nothing', async () => {
    const ended = { key: 'sam', getToken: () => Promise.reject(Object.assign(new Error('Unknown or invalid refresh token.'), { error: 'invalid_grant' })) }
    await saveWatching(ended, film(9))
    expect(await readWatching(ended)).toMatchObject({ state: 'signed-out', items: [{ tmdbId: 9 }] })
    await readWatching(sam)
    await settled()
    expect(ids(db)).toEqual([9])
  })

  test('another device having gone further wins over what waited here', async () => {
    status = 500
    await saveWatching(sam, film(5, 0.2))
    status = 200
    db = [{ ...film(5, 0.8), updatedAt: new Date(Date.now() + 60_000).toISOString() }]
    expect((await readWatching(sam)).items).toMatchObject([{ tmdbId: 5, progress: 0.8 }])
    await settled()
    expect(sent).toEqual([])
  })

  test('one account never sees another’s', async () => {
    status = 500
    await saveWatching(sam, film(5), { id: 5, title: 'Film 5', backdrop_path: null, poster_path: null })
    expect(rememberedWatching(sam)).toHaveLength(1)
    expect(rememberedWatching({ key: 'kim', getToken: sam.getToken })).toEqual([])
    expect(rememberedWatching(guest)).toEqual([])
  })

  test('a removed title stays away', async () => {
    status = 500
    await saveWatching(sam, film(5))
    status = 200
    await removeWatching(sam, film(5))
    expect((await readWatching(sam)).items).toEqual([])
    await settled()
    expect(sent).toEqual([])
  })

  test('an older place sent again never lands on top of a newer one', async () => {
    status = 500
    await saveWatching(sam, film(5, 0.2))
    status = 200
    const letGo = hold('POST')
    await readWatching(sam)
    await settled()
    // The old one is on its way when the viewer gets further, and only the first is held up
    const further = saveWatching(sam, film(5, 0.6))
    letGo()
    await further
    await settled()
    expect(sent).toEqual([5, 5])
    expect(db).toMatchObject([{ tmdbId: 5, progress: 0.6 }])
    expect(rememberedItems(sam)).toMatchObject([{ progress: 0.6 }])
  })

  test('one saved again before its turn is sent once, as it is now', async () => {
    status = 500
    for (const id of [1, 2]) await saveWatching(sam, film(id, 0.2))
    status = 200
    const letGo = hold('POST')
    await readWatching(sam)
    await settled()
    held = null
    await saveWatching(sam, film(2, 0.7))
    letGo()
    await settled()
    expect(sent).toEqual([2, 1])
    expect(db.find((i) => i.tmdbId === 2)).toMatchObject({ progress: 0.7 })
  })

  test('a title taken off stays off, though a place of it was being sent, or was next', async () => {
    status = 500
    for (const id of [1, 2]) await saveWatching(sam, film(id))
    status = 200
    const letGo = hold('POST')
    await readWatching(sam)
    await settled()
    const gone = Promise.all([removeWatching(sam, film(1)), removeWatching(sam, film(2))])
    letGo()
    await gone
    await settled()
    expect(sent).toEqual([1])
    expect(db).toEqual([])
    expect(rememberedItems(sam)).toEqual([])
  })

  test('a place saved while the list is being read is kept, whatever the list says', async () => {
    status = 500
    await saveWatching(sam, film(5, 0.2))
    status = 200
    db = [{ ...film(5, 0.4), updatedAt: new Date(Date.now() + 5).toISOString() }]
    const letGo = hold('GET')
    const read = readWatching(sam)
    await settled()
    const offline = { key: 'sam', getToken: () => Promise.reject(new Error('offline')) }
    await saveWatching(offline, film(5, 0.9))
    letGo()
    await read
    expect(rememberedItems(sam)).toMatchObject([{ progress: 0.9 }])
    await settled()
    expect(db).toMatchObject([{ progress: 0.9 }])
  })

  test('the database’s times are UTC', () => {
    expect(watchedAt({ ...film(1), updatedAt: '2026-12-25T13:00:00.5' })).toBe(Date.UTC(2026, 11, 25, 13, 0, 0, 500))
    expect(watchedAt({ ...film(1), updatedAt: '2026-12-25T13:00:00+00:00' })).toBe(Date.UTC(2026, 11, 25, 13))
    expect(mergeWatching([film(1)], [{ ...film(1, 0.9), savedAt: 5 }])).toMatchObject([{ progress: 0.9 }])
  })

  test('the Library: one card a show, and a finished film leaves', () => {
    const item = (id: string, showId?: string): LibraryItem => ({ sourceId: 'archive', source: 'archive', id, kind: showId ? 'episode' : 'movie', title: id, showId })
    saveLibraryWatching(item('film'), 600, 5400)
    saveLibraryWatching(item('e1', 'show'), 600, 1800)
    saveLibraryWatching(item('e2', 'show'), 60, 1800)
    expect(libraryWatching().map((w) => w.item.id)).toEqual(['e2', 'film'])
    saveLibraryWatching(item('film'), 5390, 5400)
    expect(libraryWatching().map((w) => w.item.id)).toEqual(['e2'])
  })
})
