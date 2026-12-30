/**
 * Popular films, found before anyone looks for them.
 *
 * A Premium start waits on two things in turn. First the release search: the
 * indexers take 0.4-4 s for a film nobody opened in the last hour (measured
 * 2026-12-27), against a few ms from the cache. Then Real-Debrid: finding the
 * release in the account or adding it, reading it, selecting its file and
 * getting the link, 1.1-2.8 s (measured 2026-11-28). For the films most likely
 * to be opened next, the ones on the home screens' first rows, both are done
 * here ahead of time:
 *
 *   1. the search of every one of them (FILMS) is kept in the cache, asked
 *      again before it runs out;
 *   2. the releases the app would play first (lib/preloadPick) of the most
 *      popular (HELD_FILMS) wait in the Real-Debrid account, and then their
 *      links too, a few a minute: Play asks Real-Debrid nothing, and starts
 *      even while it refuses new links (lib/debridLinks).
 *
 * It asks slowly, one film at a time, and stops at the first sign that
 * Real-Debrid has had enough: viewers come first. Nothing is downloaded: a
 * release Real-Debrid doesn't already have is taken out again.
 *
 * Each torrent it adds is written down the moment it's added (a row of its own
 * in AppSetting, 'premium-preload:<torrent id>': no migration, and several
 * servers can't overwrite each other's) and removed once its film has been off
 * the lists for a few days, so the account doesn't fill up. Only what is written
 * down is ever removed: a torrent that was there already is not. While the
 * record can't be read nothing is added, but what viewers have already brought
 * into the account is still held ready.
 *
 * Runs in production; PREMIUM_PRELOAD=off turns it off, =on runs it anywhere.
 */

import * as cache from '../services/cache'
import { accountErrorMessage, deleteTorrent, holdRelease, isThrottled, preparePlayback, searchMediaReleases, DebridError, type DebridRelease } from './debrid'
import { LinkNotAhead } from './debridLinks'
import { getNetflixTop10 } from './netflixTop10'
import { PLAYER_SEARCH_LIMIT, preloadCandidates, premiumQueryTitle } from './preloadPick'
import { supabaseAdmin } from './supabase'
import { logger } from './logger'

/** Films whose search is kept ready. */
export const FILMS = 40
/** Of those, how many wait on Real-Debrid too: a release for each kind of device, most often one or two. */
export const HELD_FILMS = 20

const START_AFTER_MS = 20_000
const EVERY_MS = 2 * 60 * 60_000
/** A search is asked again once this old: a little under EVERY_MS, so each round renews the last one's. */
const SEARCH_FRESH_S = 110 * 60
/** Between films, so the indexers and Real-Debrid see a trickle. */
const PAUSE_MS = 1500
/** Between links, and before one is tried again: viewers' own come first. */
const LINK_PAUSE_MS = 15_000
/** Tries at getting links in one round: up to 25 minutes of it. */
const LINK_TRIES = 100
/** A film off the lists this long gives its torrents back. */
const KEEP_UNLISTED_MS = 3 * 24 * 60 * 60_000

const KEY_PREFIX = 'premium-preload:'

export type FetchTmdb = (endpoint: string) => Promise<unknown>

interface ListedFilm {
  id: number
  title?: string
  release_date?: string
  vote_count?: number
}

interface FilmDetails {
  title?: string
  imdb_id?: string | null
  release_date?: string
  runtime?: number | null
  original_language?: string
  genres?: { id: number }[]
}

/** A torrent this preload put in the account. */
export interface HeldTorrent {
  id: string
  hash: string
  /** Its film's TMDB id. */
  film: number
  /** When that film was last on the lists: ISO time. */
  wantedAt: string
}

export interface FilmLists {
  ids: number[]
  /** Every list answered. If one didn't, a film missing from `ids` may still be popular. */
  complete: boolean
}

/** The first of each list, then the second of each..., without repeats. */
export function interleave(lists: number[][], limit: number): number[] {
  const out = new Set<number>()
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) {
    for (const list of lists) {
      if (out.size >= limit) return [...out]
      if (list[i] !== undefined) out.add(list[i])
    }
  }
  return [...out]
}

/** TMDB ids of the films on the home screens' first rows (app/src/lib/catalog.ts), most prominent first. */
export async function popularFilms(fetchTmdb: FetchTmdb, limit = FILMS, now = new Date()): Promise<FilmLists> {
  const today = now.toISOString().slice(0, 10)
  const since = new Date(now)
  since.setMonth(since.getMonth() - 18)
  const hindi = new URLSearchParams({
    sort_by: 'popularity.desc',
    page: '1',
    with_original_language: 'hi',
    'vote_count.gte': '40',
    'primary_release_date.gte': since.toISOString().slice(0, 10),
    'primary_release_date.lte': today,
  })
  const films = (data: unknown) => (data as { results?: ListedFilm[] } | null)?.results ?? []
  const lists = (
    await Promise.allSettled([
      fetchTmdb('/trending/movie/week'),
      getNetflixTop10('IN', 'movie', fetchTmdb),
      fetchTmdb('/discover/movie?sort_by=popularity.desc&page=1'),
      fetchTmdb(`/discover/movie?${hindi}`),
    ])
  ).map((answer) => (answer.status === 'fulfilled' ? films(answer.value) : []))
  // As the app's "Trending" rows: rated by someone
  const [trending, ...others] = lists
  const shown = [trending.filter((f) => (f.vote_count ?? 0) >= 20), ...others]
  return {
    ids: interleave(
      shown.map((list) => list.filter((f) => f.release_date && f.release_date <= today).map((f) => f.id)),
      limit
    ),
    // TMDB's failures come back as empty lists (fetchTMDB), and none of these is ever empty
    complete: lists.every((list) => list.length > 0),
  }
}

/** The language a film plays in and the one its releases are in by default, as src/lib/audioLanguage has it. */
export function filmAudio(film: Pick<FilmDetails, 'original_language' | 'genres'>): { audioLang: string; audioBase: string } {
  const anime = film.original_language === 'ja' && !!film.genres?.some((g) => g.id === 16)
  if (anime) return { audioLang: 'ja', audioBase: 'ja' }
  return { audioLang: film.original_language === 'hi' ? 'hi' : 'en', audioBase: 'en' }
}

/** Of the torrents written down, those whose film has been off the lists for too long. */
export function forgotten(held: HeldTorrent[], listed: Set<number>, now: number): HeldTorrent[] {
  return held.filter((t) => !listed.has(t.film) && now - Date.parse(t.wantedAt) > KEEP_UNLISTED_MS)
}

/** Everything the preload asks of the outside, so tests can answer. */
export interface PreloadDeps {
  fetchTmdb: FetchTmdb
  films: (fetchTmdb: FetchTmdb) => Promise<FilmLists>
  search: typeof searchMediaReleases
  hold: typeof holdRelease
  /** Gets a held release's link. LinkNotAhead when there's no room for that now. */
  link: (release: DebridRelease) => Promise<void>
  remove: (torrentId: string) => Promise<void>
  /** The torrents written down, or null when they can't be read. */
  load: () => Promise<HeldTorrent[] | null>
  /** Writes these down, over what was there for the same torrents. */
  save: (torrents: HeldTorrent[]) => Promise<boolean>
  forget: (torrentId: string) => Promise<void>
  /** Added, but neither written down nor taken out again (both failed): kept here for the next round to write. */
  unwritten: Map<string, HeldTorrent>
  pause: (ms: number) => Promise<void>
  stopped: () => boolean
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

function isHeldTorrent(value: unknown): value is HeldTorrent {
  const t = value as Partial<HeldTorrent> | null
  return typeof t?.id === 'string' && typeof t.hash === 'string' && typeof t.film === 'number' && typeof t.wantedAt === 'string' && !Number.isNaN(Date.parse(t.wantedAt))
}

/** One of the record's database calls; false (and a line in the log) when it failed. */
async function recorded(what: string, call: () => PromiseLike<{ error: { message: string } | null }>): Promise<boolean> {
  try {
    const { error } = await call()
    if (!error) return true
    logger.warn(`Premium preload: its record could not be ${what}`, { error: error.message })
  } catch (err: unknown) {
    logger.warn(`Premium preload: its record could not be ${what}`, { error: errorText(err) })
  }
  return false
}

const record: Pick<PreloadDeps, 'load' | 'save' | 'forget'> = {
  load: async () => {
    let rows: { value?: unknown }[] = []
    const read = await recorded('read', async () => {
      const { data, error } = await supabaseAdmin.from('AppSetting').select('value').like('key', `${KEY_PREFIX}%`)
      rows = data ?? []
      return { error }
    })
    return read ? rows.map((r) => r.value).filter(isHeldTorrent) : null
  },
  save: (torrents) =>
    recorded('saved', () =>
      supabaseAdmin
        .from('AppSetting')
        .upsert(torrents.map((t) => ({ key: KEY_PREFIX + t.id, value: t, updatedAt: new Date().toISOString() })))
    ),
  forget: async (torrentId) => {
    // Still there after a failure, it's looked for on Real-Debrid again next round, found gone, and forgotten then
    await recorded('cleared', () => supabaseAdmin.from('AppSetting').delete().eq('key', KEY_PREFIX + torrentId))
  },
}

export interface PreloadSummary {
  films: number
  searched: number
  held: number
  /** Of those held, how many have their link waiting too. */
  linked: number
  added: number
  removed: number
  /** Why Real-Debrid was left alone for the rest of the round, if it was. */
  stoppedBy?: string
  /** The record couldn't be read, so nothing was added. */
  noRecord?: true
  /** A list didn't answer, so nothing was removed. */
  listsMissing?: true
}

const NO_RECORD = 'the record is unavailable'

/** One round: every popular film searched, the first ones held on Real-Debrid, the forgotten ones given back. */
export async function preloadPopularFilms(deps: PreloadDeps): Promise<PreloadSummary> {
  const { ids, complete } = await deps.films(deps.fetchTmdb)
  const summary: PreloadSummary = { films: ids.length, searched: 0, held: 0, linked: 0, added: 0, removed: 0 }
  if (!complete) summary.listsMissing = true

  const listed = new Set(ids)
  // Without its record it couldn't tell later what it added: then it adds nothing
  const before = await deps.load()
  if (!before) summary.noRecord = true
  else {
    const now = new Date().toISOString()
    // Each torrent once: a write that seemed to fail may have been made
    const wanted = new Map(before.filter((t) => listed.has(t.film)).map((t) => [t.id, { ...t, wantedAt: now }]))
    for (const t of deps.unwritten.values()) wanted.set(t.id, t)
    if (wanted.size > 0 && (await deps.save([...wanted.values()]))) deps.unwritten.clear()
  }

  const waiting: DebridRelease[] = []
  for (const [index, id] of ids.entries()) {
    if (deps.stopped()) return summary
    try {
      const film = (await deps.fetchTmdb(`/movie/${id}`)) as FilmDetails | null
      if (!film?.title || !film.imdb_id) continue
      const releases = await searchFilm(film, film.imdb_id, deps, summary)
      if (index < HELD_FILMS && !summary.stoppedBy) {
        const runtimeS = film.runtime ? film.runtime * 60 : undefined
        waiting.push(...(await holdFirst(id, preloadCandidates(releases, { ...filmAudio(film), runtimeS }), deps, summary)))
      }
    } catch (err: unknown) {
      logger.warn('Premium preload: a film was passed over', { id, error: errorText(err) })
    }
    await deps.pause(PAUSE_MS)
  }

  if (before && complete) await giveBack(forgotten(before, listed, Date.now()), deps, summary)
  await getLinks(waiting, deps, summary)
  return summary
}

/** The held releases' links, most popular film first, as there's room for them. */
async function getLinks(releases: DebridRelease[], deps: PreloadDeps, summary: PreloadSummary): Promise<void> {
  const left = [...releases]
  for (let tries = 0; left.length > 0 && tries < LINK_TRIES; tries++) {
    if (deps.stopped() || summary.stoppedBy) return
    try {
      await deps.link(left[0])
      left.shift()
      summary.linked++
    } catch (err: unknown) {
      // No room, or refused for now: the same one again later. Anything else is about this file
      if (!(err instanceof LinkNotAhead) && !isThrottled(err)) left.shift()
    }
    if (left.length > 0) await deps.pause(LINK_PAUSE_MS)
  }
}

/** Remove these from the account. Each is forgotten only once it's gone, so whatever is left is tried again next round. */
async function giveBack(torrents: HeldTorrent[], deps: PreloadDeps, summary: PreloadSummary): Promise<void> {
  for (const { id } of torrents) {
    if (deps.stopped() || summary.stoppedBy) return
    try {
      await deps.remove(id)
    } catch (err: unknown) {
      // Gone already is as good as removed
      if (!(err instanceof DebridError && err.status === 404)) {
        if (isDebridTrouble(err)) summary.stoppedBy = errorText(err)
        continue
      }
    }
    await deps.forget(id)
    summary.removed++
  }
}

/** The film's releases, exactly as the player will ask for them, looked up anew when last done a round ago. */
async function searchFilm(film: FilmDetails, imdbId: string, deps: PreloadDeps, summary: PreloadSummary): Promise<DebridRelease[]> {
  const stamp = `preloaded:${imdbId}`
  const fresh = await cache.debrid.get<boolean>(stamp)
  const releases = await deps.search({
    title: premiumQueryTitle(film.title ?? '', film.release_date?.split('-')[0]),
    imdbId,
    mediaType: 'movie',
    limit: PLAYER_SEARCH_LIMIT,
    ...filmAudio(film),
    ...(fresh ? {} : { renew: true }),
  })
  if (!fresh && releases.length > 0) {
    await cache.debrid.set(stamp, true, SEARCH_FRESH_S)
    summary.searched++
  }
  return releases
}

/** Real-Debrid can't be asked right now (busy, down, the account refused), as opposed to not having or refusing this release. */
function isDebridTrouble(err: unknown): boolean {
  return !(err instanceof DebridError) || err.status >= 500 || isThrottled(err) || accountErrorMessage(err) !== null
}

/** From each order, the first release Real-Debrid has, held and written down: which those are. At the first sign of trouble it sets `stoppedBy`. */
async function holdFirst(film: number, orders: DebridRelease[][], deps: PreloadDeps, summary: PreloadSummary): Promise<DebridRelease[]> {
  const holding: DebridRelease[] = []
  /** Held, or known not to be there: the next order that starts with it is done too. */
  const settled = new Set<string>()
  const passedOver = new Set<string>()
  for (const order of orders) {
    for (const release of order) {
      const hash = release.info_hash.toLowerCase()
      if (settled.has(hash)) break
      if (passedOver.has(hash)) continue
      if (deps.stopped()) return holding
      try {
        const result = await deps.hold(
          { hash, name: release.name },
          {
            onAdded: async (id) => {
              const torrent = { id, hash, film, wantedAt: new Date().toISOString() }
              deps.unwritten.set(id, torrent)
              if (!(await deps.save([torrent]))) throw new Error(NO_RECORD)
              deps.unwritten.delete(id)
              summary.added++
            },
            onDropped: async (id) => {
              // Not written down when that is what failed
              if (deps.unwritten.delete(id)) return
              await deps.forget(id)
              summary.added--
            },
          },
          { onlyExisting: summary.noRecord }
        )
        // The one the app would play first isn't there: a lesser one held is no use
        if (result.status === 'absent') {
          settled.add(hash)
          break
        }
        if (result.status === 'held') {
          settled.add(hash)
          holding.push(release)
          summary.held++
          break
        }
      } catch (err: unknown) {
        if (isDebridTrouble(err)) {
          summary.stoppedBy = errorText(err)
          return holding
        }
      }
      passedOver.add(hash)
    }
  }
  return holding
}

let timer: ReturnType<typeof setTimeout> | undefined
let stopped = false
/** Ends the pause the round is in, if it's in one. */
let wake: (() => void) | undefined
/** The round going on, if any. */
let round: Promise<void> = Promise.resolve()

/** Whether this server preloads: it needs the Real-Debrid key, and is production unless told otherwise. */
export function preloadEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!env.DEBRID_API_KEY || env.PREMIUM_PRELOAD === 'off') return false
  return env.PREMIUM_PRELOAD === 'on' || env.NODE_ENV === 'production' || !!env.RENDER
}

/** Start the rounds: the first shortly after the server is up, then every two hours. */
export function startPopularPreload(fetchTmdb: FetchTmdb): void {
  if (!preloadEnabled()) return
  stopped = false
  const deps: PreloadDeps = {
    ...record,
    fetchTmdb,
    films: popularFilms,
    search: searchMediaReleases,
    hold: holdRelease,
    link: async (release) => {
      await preparePlayback({
        hash: release.info_hash,
        name: release.name,
        fileName: release.file_name,
        fileIdx: release.file_idx,
        instantOnly: true,
        mediaWaitMs: 0,
        ahead: true,
      })
    },
    remove: deleteTorrent,
    unwritten: new Map(),
    pause: (ms) =>
      new Promise((resolve) => {
        wake = resolve
        setTimeout(resolve, ms).unref?.()
      }),
    stopped: () => stopped,
  }
  const run = async () => {
    const startedAt = Date.now()
    try {
      logger.info('Premium preload done', { ...(await preloadPopularFilms(deps)), ms: Date.now() - startedAt })
    } catch (err: unknown) {
      logger.warn('Premium preload failed', { error: errorText(err) })
    }
    schedule(EVERY_MS)
  }
  const schedule = (ms: number) => {
    if (stopped) return
    timer = setTimeout(() => (round = run()), ms)
    timer.unref?.()
  }
  schedule(START_AFTER_MS)
}

/** No more rounds. Resolves once the one going on has put its last torrent in order. */
export function stopPopularPreload(): Promise<void> {
  stopped = true
  clearTimeout(timer)
  wake?.()
  return round
}
