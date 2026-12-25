import {
  fetchAggregatedContinueWatching,
  fetchContinueWatching,
  getGuestProgress,
  removeContinueWatching,
  removeGuestProgress,
  saveGuestProgress,
  trackProgressSave,
  updateContinueWatching,
  type ContinueWatchingItem,
} from '@/lib/api'
import type { Media } from '@/lib/config'
import { isFinished } from '@/lib/playbackPosition'
import type { LibraryItem } from '@app/library/types'

/**
 * Where the viewer left things, for Continue Watching.
 *
 * It's written on this device first and sent to the account after, and kept
 * here until the account has it: a backend that refuses or can't be reached,
 * or a sign-in that ran out, used to lose the viewer's place without a word —
 * and an account whose list couldn't be read showed no row at all.
 */

/** As the account (updatedAt) or this device (savedAt) dates it. */
export type WatchedItem = ContinueWatchingItem & { updatedAt?: string; savedAt?: number }
export type WatchingTitle = Pick<Media, 'id' | 'title' | 'name' | 'backdrop_path' | 'poster_path'>
export interface WatchingEntry {
  media: WatchingTitle
  item: WatchedItem
}
/** 'offline': the account's list couldn't be read just now. 'signed-out': its sign-in ran out. */
export type WatchingState = 'ok' | 'offline' | 'signed-out'

/** Whose list: a signed-in account, or this device's (no token to ask with). */
export interface WatchingAccount {
  key: string
  getToken: (() => Promise<string>) | null
}
export const GUEST = 'guest'

/** Titles shown in the row. */
const SHOWN = 12
/** As many as the account's own list answers with. */
const KEPT = 20
const TITLES_KEPT = 60
const WAITING_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
export const FINISHED = 0.95

const listKey = (account: string) => `sv-app:watching:${account}`
const TITLES_KEY = 'sv-app:watching-titles'
const LIBRARY_KEY = 'sv-app:library-watching'

interface Kept {
  /** The account's list, as last read. */
  list: WatchedItem[]
  /** Saved here, not yet in the account. Newest first. */
  waiting: WatchedItem[]
}

function read<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback
  } catch {
    return fallback
  }
}
function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage full or unavailable */
  }
}

const idOf = (item: Pick<ContinueWatchingItem, 'mediaType' | 'tmdbId'>) => `${item.mediaType}-${item.tmdbId}`
const without = (items: WatchedItem[], id: string) => items.filter((i) => idOf(i) !== id)

/** When it was left, epoch ms (0 when nobody noted it). The database's times are UTC, and don't say so. */
export function watchedAt(item: WatchedItem): number {
  if (item.savedAt) return item.savedAt
  if (!item.updatedAt) return 0
  const zoned = /(Z|[+-]\d\d:?\d\d)$/i.test(item.updatedAt)
  return Date.parse(zoned ? item.updatedAt : `${item.updatedAt}Z`) || 0
}

function keptFor(account: string): Kept {
  const { list = [], waiting = [] } = read<Partial<Kept>>(listKey(account), {})
  return { list, waiting: waiting.filter((i) => Date.now() - watchedAt(i) < WAITING_MAX_AGE_MS) }
}
const keep = (account: string, change: (kept: Kept) => Kept) => write(listKey(account), change(keptFor(account)))

/** The account's list with what's waiting on top, unless the account went further since (another device). Pure. */
export function mergeWatching(list: WatchedItem[], waiting: WatchedItem[]): WatchedItem[] {
  const newer = waiting.filter((w) => !list.some((i) => idOf(i) === idOf(w) && watchedAt(i) > watchedAt(w)))
  return [...newer, ...list.filter((i) => !newer.some((w) => idOf(w) === idOf(i)))]
}

const sending = new Set<string>()
/** Send one to the account; it stops waiting once it's there. */
async function send(account: WatchingAccount, item: WatchedItem): Promise<void> {
  const mark = `${account.key}|${idOf(item)}|${item.savedAt}`
  if (!account.getToken || sending.has(mark)) return
  sending.add(mark)
  try {
    const { savedAt, updatedAt: _dated, ...body } = item
    await updateContinueWatching(await account.getToken(), body)
    keep(account.key, ({ list, waiting }) => ({
      list: [item, ...without(list, idOf(item))].slice(0, KEPT),
      waiting: waiting.filter((w) => !(idOf(w) === idOf(item) && w.savedAt === savedAt)),
    }))
  } catch {
    // Kept here, and sent the next time the list is read
  } finally {
    sending.delete(mark)
  }
}

/** Keep where this was left. On the device by the time this returns; the promise is the account having it, or not. */
export function saveWatching(account: WatchingAccount, item: ContinueWatchingItem, title?: WatchingTitle): Promise<void> {
  if (title) rememberTitles([[idOf(item), title]])
  if (!account.getToken) {
    saveGuestProgress(item)
    return Promise.resolve()
  }
  const dated: WatchedItem = { ...item, savedAt: Date.now() }
  keep(account.key, ({ list, waiting }) => ({ list, waiting: [dated, ...without(waiting, idOf(item))].slice(0, KEPT) }))
  // Tracked, so the screen this one leaves for reads the list after the save, not before it
  return trackProgressSave(send(account, dated))
}

/** auth0's word for a sign-in that can't be renewed: only signing in again helps. */
const SIGN_IN_ENDED = new Set(['invalid_grant', 'missing_refresh_token', 'login_required'])

/** Everything the viewer watched, finished or not, latest first. */
export async function readWatching(account: WatchingAccount): Promise<{ items: WatchedItem[]; state: WatchingState }> {
  // The device's own list is kept oldest first
  if (!account.getToken) return { items: [...getGuestProgress()].reverse(), state: 'ok' }
  const before = keptFor(account.key).waiting
  const fallback = (state: WatchingState) => {
    const { list, waiting } = keptFor(account.key)
    return { items: mergeWatching(list, waiting), state }
  }
  let token: string
  try {
    token = await account.getToken()
  } catch (err) {
    return fallback(SIGN_IN_ENDED.has((err as { error?: string } | null)?.error ?? '') ? 'signed-out' : 'offline')
  }
  let list: WatchedItem[]
  try {
    list = await fetchContinueWatching(token)
  } catch {
    return fallback('offline')
  }
  const items = mergeWatching(list, before)
  const due = before.filter((w) => items.includes(w))
  keep(account.key, ({ waiting }) => ({ list, waiting: waiting.filter((w) => due.some((d) => idOf(d) === idOf(w)) || !before.some((b) => idOf(b) === idOf(w))) }))
  // Oldest first: the account orders by when each arrives
  const waiting = keptFor(account.key).waiting
  if (waiting.length) void trackProgressSave(waiting.reduceRight((sent, item) => sent.then(() => send(account, item)), Promise.resolve()))
  return { items, state: 'ok' }
}

function rememberTitles(titles: [string, WatchingTitle][]): void {
  const all = read<Record<string, WatchingTitle>>(TITLES_KEY, {})
  for (const [id, m] of titles) {
    delete all[id]
    all[id] = { id: m.id, title: m.title, name: m.name, backdrop_path: m.backdrop_path, poster_path: m.poster_path }
  }
  write(TITLES_KEY, Object.fromEntries(Object.entries(all).slice(-TITLES_KEPT)))
}

const unfinished = (items: WatchedItem[]) => items.filter((i) => i.progress < FINISHED).slice(0, SHOWN)
function withTitles(items: WatchedItem[]): WatchingEntry[] {
  const titles = read<Record<string, WatchingTitle>>(TITLES_KEY, {})
  return items.flatMap((item) => (titles[idOf(item)] ? [{ media: titles[idOf(item)], item }] : []))
}

/** The row's cards. A title whose details can't be fetched is drawn from what the device knows of it. */
export async function readWatchingEntries(account: WatchingAccount): Promise<{ entries: WatchingEntry[]; state: WatchingState }> {
  const { items, state } = await readWatching(account)
  const shown = unfinished(items)
  if (!shown.length) return { entries: [], state }
  try {
    const details = await fetchAggregatedContinueWatching(shown)
    rememberTitles(details.map(({ media, item }) => [idOf(item), media]))
    return { entries: withTitles(shown), state }
  } catch {
    return { entries: withTitles(shown), state: state === 'ok' ? 'offline' : state }
  }
}

/** The row as this device last knew it: shown at once, while it's asked for. */
export function rememberedWatching(account: WatchingAccount): WatchingEntry[] {
  if (!account.getToken) return withTitles(unfinished([...getGuestProgress()].reverse()))
  const { list, waiting } = keptFor(account.key)
  return withTitles(unfinished(mergeWatching(list, waiting)))
}

export async function removeWatching(account: WatchingAccount, item: ContinueWatchingItem): Promise<void> {
  if (!account.getToken) return removeGuestProgress(item.tmdbId, item.mediaType)
  keep(account.key, ({ list, waiting }) => ({ list: without(list, idOf(item)), waiting: without(waiting, idOf(item)) }))
  await removeContinueWatching(await account.getToken(), item.tmdbId, item.mediaType)
}

// ── The Library's films: they have no place in the account's list, so the device keeps them ──

export interface LibraryWatching {
  item: LibraryItem
  progress: number
  at: number
}
const sameLibraryItem = (a: LibraryItem, b: LibraryItem) => a.sourceId === b.sourceId && a.id === b.id

export const libraryWatching = (): LibraryWatching[] => read<LibraryWatching[]>(LIBRARY_KEY, [])

export function forgetLibraryWatching(item: LibraryItem): void {
  write(LIBRARY_KEY, libraryWatching().filter((w) => !sameLibraryItem(w.item, item)))
}

/** One card a show: the episode last watched. A finished one leaves the row. */
export function saveLibraryWatching(item: LibraryItem, position: number, duration: number): void {
  if (!(duration > 0) || position < 30) return
  const others = libraryWatching().filter((w) => !sameLibraryItem(w.item, item) && !(item.showId && w.item.sourceId === item.sourceId && w.item.showId === item.showId))
  write(LIBRARY_KEY, isFinished(position, duration) ? others : [{ item, progress: position / duration, at: Date.now() }, ...others].slice(0, KEPT))
}
