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
} from './api'
import { BEAMCUBE_SERVER_ID, DEBRID_SERVER_ID, type Media } from './config'
import { nextEpisode } from './episodeNavigation'

/**
 * Where the viewer left things, for Continue Watching — the website's and the
 * app's (app/src/lib/watching.ts adds the app's Library to it).
 *
 * It's written on this device first and sent to the account after, and kept
 * here until the account has it: a backend that refuses or can't be reached,
 * or a sign-in that ran out, used to lose the viewer's place without a word —
 * and an account whose list couldn't be read showed no row at all.
 */

/** As the account (updatedAt) or this device (savedAt) dates it. */
export type WatchedItem = ContinueWatchingItem & { updatedAt?: string; savedAt?: number }
/** What a card draws, and what tells an episode's successor. */
const TITLE_FIELDS = [
  'id', 'title', 'name', 'backdrop_path', 'poster_path', 'overview', 'vote_average', 'release_date',
  'first_air_date', 'runtime', 'episode_run_time', 'seasons', 'last_episode_to_air',
] as const satisfies readonly (keyof Media)[]
export type WatchingTitle = Pick<Media, 'id' | 'title' | 'name' | 'backdrop_path' | 'poster_path'> & Partial<Pick<Media, (typeof TITLE_FIELDS)[number]>>
export interface WatchingEntry {
  media: WatchingTitle
  item: WatchedItem
  /** The episode after one watched to its end: nothing of it seen yet. */
  upNext?: boolean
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
export const KEPT = 20
const TITLES_KEPT = 60
const WAITING_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
export const FINISHED = 0.95

const listKey = (account: string) => `sv-app:watching:${account}`
const TITLES_KEY = 'sv-app:watching-titles'

interface Kept {
  /** The account's list, as last read. */
  list: WatchedItem[]
  /** Saved here, not yet in the account. Newest first. */
  waiting: WatchedItem[]
}

export function readStored<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback
  } catch {
    return fallback
  }
}
export function writeStored(key: string, value: unknown): void {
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
  const { list = [], waiting = [] } = readStored<Partial<Kept>>(listKey(account), {})
  return { list, waiting: waiting.filter((i) => Date.now() - watchedAt(i) < WAITING_MAX_AGE_MS) }
}
const keep = (account: string, change: (kept: Kept) => Kept) => writeStored(listKey(account), change(keptFor(account)))

/** The account's list with what's waiting on top, unless the account went further since (another device). Pure. */
export function mergeWatching(list: WatchedItem[], waiting: WatchedItem[]): WatchedItem[] {
  const newer = waiting.filter((w) => !list.some((i) => idOf(i) === idOf(w) && watchedAt(i) > watchedAt(w)))
  return [...newer, ...list.filter((i) => !newer.some((w) => idOf(w) === idOf(i)))]
}

const sameSave = (a: WatchedItem, b: WatchedItem) => idOf(a) === idOf(b) && a.savedAt === b.savedAt

const lines = new Map<string, Promise<void>>()
/**
 * The account hears about a title one thing at a time, in the order it
 * happened: an older place sent again mustn't land on top of a newer one, nor
 * bring back a title that was taken off the row.
 */
function inTurn(account: WatchingAccount, item: Pick<ContinueWatchingItem, 'mediaType' | 'tmdbId'>, act: () => Promise<void>): Promise<void> {
  const line = `${account.key}|${idOf(item)}`
  const turn = (lines.get(line) ?? Promise.resolve()).then(act)
  const over = turn
    .catch(() => {})
    .then(() => {
      if (lines.get(line) === over) lines.delete(line)
    })
  lines.set(line, over)
  return turn
}

const sending = new Set<string>()
/** Send one to the account; it stops waiting once it's there. `again`: one that waited, which may be out of date by its turn. */
async function send(account: WatchingAccount, item: WatchedItem, again = false): Promise<void> {
  const { key, getToken } = account
  const mark = `${key}|${idOf(item)}|${item.savedAt}`
  if (!getToken || sending.has(mark)) return
  sending.add(mark)
  try {
    await inTurn(account, item, async () => {
      if (again && !keptFor(key).waiting.some((w) => sameSave(w, item))) return
      const { savedAt: _saved, updatedAt: _dated, ...body } = item
      await updateContinueWatching(await getToken(), body)
      keep(key, ({ list, waiting }) => ({
        list: [item, ...without(list, idOf(item))].slice(0, KEPT),
        waiting: waiting.filter((w) => !sameSave(w, item)),
      }))
    })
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
  // Another device went further: those stop waiting. One saved here since the list was asked for doesn't.
  const outdone = before.filter((w) => !items.includes(w))
  keep(account.key, ({ waiting }) => ({ list, waiting: waiting.filter((w) => !outdone.some((o) => sameSave(o, w))) }))
  // Oldest first: the account orders by when each arrives
  const waiting = keptFor(account.key).waiting
  if (waiting.length) void trackProgressSave(waiting.reduceRight((sent, item) => sent.then(() => send(account, item, true)), Promise.resolve()))
  return { items, state: 'ok' }
}

function rememberTitles(titles: [string, WatchingTitle][]): void {
  const all = readStored<Record<string, WatchingTitle>>(TITLES_KEY, {})
  for (const [id, m] of titles) {
    delete all[id]
    all[id] = Object.fromEntries(TITLE_FIELDS.flatMap((field) => (m[field] === undefined ? [] : [[field, m[field]]]))) as unknown as WatchingTitle
  }
  writeStored(TITLES_KEY, Object.fromEntries(Object.entries(all).slice(-TITLES_KEPT)))
}

/** Where this title was left, as far as this device knows — without asking anyone. */
export function rememberedItem(account: WatchingAccount, mediaType: 'movie' | 'tv', tmdbId: number): WatchedItem | undefined {
  return rememberedItems(account).find((i) => i.tmdbId === tmdbId && i.mediaType === mediaType)
}
/** The whole list, as far as this device knows. */
export function rememberedItems(account: WatchingAccount): WatchedItem[] {
  if (!account.getToken) return [...getGuestProgress()].reverse()
  const { list, waiting } = keptFor(account.key)
  return mergeWatching(list, waiting)
}

/** Until 2026-12-28 a title on an embedded server was put down as 0.1 once it had been open half a minute, and 0.5 on the way out. */
const isGuess = ({ progress, server }: WatchedItem) => progress === 0.1 || (progress === 0.5 && server !== BEAMCUBE_SERVER_ID && server !== DEBRID_SERVER_ID)

/** How far in (0–1) a player that can be told should start this film, or this episode: 0 when it's from the top, or nobody really knows. Pure. */
export function placeToResume(left: WatchedItem | undefined, at?: { season: number; episode: number }): number {
  if (!left || left.progress >= FINISHED || isGuess(left)) return 0
  return at && ((left.season ?? 1) !== at.season || (left.episode ?? 1) !== at.episode) ? 0 : left.progress
}

/** The episode after one watched to its end — null when it isn't finished, or nothing further is out yet. Pure. */
export function upNext(item: WatchedItem, show: Partial<Pick<Media, 'seasons' | 'last_episode_to_air'>>): WatchedItem | null {
  if (item.mediaType !== 'tv' || item.progress < FINISHED) return null
  const seasons = (show.seasons ?? []).filter((s) => s.season_number > 0)
  const at = { season: item.season ?? 1, episode: item.episode ?? 1 }
  const count = seasons.find((s) => s.season_number === at.season)?.episode_count
  if (!count) return null
  const next = nextEpisode(at, seasons, count)
  const last = show.last_episode_to_air
  if (!next || (last && (next.season > last.season_number || (next.season === last.season_number && next.episode > last.episode_number)))) return null
  return { ...item, ...next, progress: 0 }
}

/** What the row can hold: the unfinished — and, asked for up-next, the shows whose last episode was finished. */
const candidates = (items: WatchedItem[], withUpNext: boolean) =>
  withUpNext ? items.filter((i) => i.progress < FINISHED || i.mediaType === 'tv').slice(0, KEPT) : items.filter((i) => i.progress < FINISHED).slice(0, SHOWN)

function withTitles(items: WatchedItem[]): WatchingEntry[] {
  const titles = readStored<Record<string, WatchingTitle>>(TITLES_KEY, {})
  return items
    .flatMap((item): WatchingEntry[] => {
      const media = titles[idOf(item)]
      if (!media) return []
      if (item.progress < FINISHED) return [{ media, item }]
      const next = upNext(item, media)
      return next ? [{ media, item: next, upNext: true }] : []
    })
    .slice(0, SHOWN)
}

interface RowOptions {
  /** Go on to the next episode of a show whose last one was finished, rather than drop the show. */
  upNext?: boolean
}

/** The row's cards. A title whose details can't be fetched is drawn from what the device knows of it. */
export async function readWatchingEntries(account: WatchingAccount, options: RowOptions = {}): Promise<{ entries: WatchingEntry[]; state: WatchingState }> {
  const { items, state } = await readWatching(account)
  const shown = candidates(items, !!options.upNext)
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
export function rememberedWatching(account: WatchingAccount, options: RowOptions = {}): WatchingEntry[] {
  return withTitles(candidates(rememberedItems(account), !!options.upNext))
}

export async function removeWatching(account: WatchingAccount, item: ContinueWatchingItem): Promise<void> {
  const { key, getToken } = account
  if (!getToken) return removeGuestProgress(item.tmdbId, item.mediaType)
  keep(key, ({ list, waiting }) => ({ list: without(list, idOf(item)), waiting: without(waiting, idOf(item)) }))
  // Tracked like a save: a list read before it's gone would show it again
  await trackProgressSave(
    inTurn(account, item, async () => {
      await removeContinueWatching(await getToken(), item.tmdbId, item.mediaType)
      // A save that was on its way when it was taken off has listed it again
      keep(key, ({ list, waiting }) => ({ list: without(list, idOf(item)), waiting }))
    })
  )
}
