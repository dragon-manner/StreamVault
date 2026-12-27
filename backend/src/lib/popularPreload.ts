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
 *      popular (HELD_FILMS) wait in the Real-Debrid account, so Play only
 *      asks for the link.
 *
 * It asks slowly, one film at a time, and stops at the first sign that
 * Real-Debrid has had enough: viewers come first. Nothing is downloaded: a
 * release Real-Debrid doesn't already have is taken out again.
 *
 * The torrents it adds are written down (AppSetting 'premium-preload', no
 * migration) and removed once their film has been off the lists for a few
 * days, so the account doesn't fill up. A torrent that was already there is
 * never written down, so never removed.
 *
 * Runs in production; PREMIUM_PRELOAD=off turns it off, =on runs it anywhere.
 */

import * as cache from '../services/cache'
import { accountErrorMessage, deleteTorrent, holdRelease, isThrottled, searchMediaReleases, DebridError, type DebridRelease, type HoldResult } from './debrid'
import { getNetflixTop10 } from './netflixTop10'
import { PLAYER_SEARCH_LIMIT, preloadCandidates, premiumQueryTitle } from './preloadPick'
import { supabaseAdmin } from './supabase'
import { logger } from './logger'

/** Films whose search is kept ready. Each is ~105 KB in the cache. */
export const FILMS = 40
/** Of those, how many wait on Real-Debrid too: up to two releases each. */
export const HELD_FILMS = 20

const START_AFTER_MS = 20_000
const EVERY_MS = 2 * 60 * 60_000
/** A search is asked again once this old: a little under EVERY_MS, so each round renews the last one's. */
const SEARCH_FRESH_S = 110 * 60
/** Kept for two rounds, so one that fails leaves no gap. */
const SEARCH_KEPT_S = 4 * 60 * 60
/** Between films, so the indexers and Real-Debrid see a trickle. */
const PAUSE_MS = 1500
/** A film off the lists this long gives its torrents back. */
const KEEP_UNLISTED_MS = 3 * 24 * 60 * 60_000

export const PRELOAD_KEY = 'premium-preload'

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
  /** When its film was last on the lists: ISO time. */
  wantedAt: string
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
export async function popularFilms(fetchTmdb: FetchTmdb, limit = FILMS, now = new Date()): Promise<number[]> {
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
  const lists = await Promise.allSettled([
    // As the app's "Trending" rows: rated by someone
    fetchTmdb('/trending/movie/week').then((data) => films(data).filter((f) => (f.vote_count ?? 0) >= 20)),
    getNetflixTop10('IN', 'movie', fetchTmdb).then(films),
    fetchTmdb('/discover/movie?sort_by=popularity.desc&page=1').then(films),
    fetchTmdb(`/discover/movie?${hindi}`).then(films),
  ])
  return interleave(
    lists.map((l) => (l.status === 'fulfilled' ? l.value.filter((f) => f.release_date && f.release_date <= today).map((f) => f.id) : [])),
    limit
  )
}

/** The language a film plays in and the one its releases are in by default, as src/lib/audioLanguage has it. */
export function filmAudio(film: Pick<FilmDetails, 'original_language' | 'genres'>): { audioLang: string; audioBase: string } {
  const anime = film.original_language === 'ja' && !!film.genres?.some((g) => g.id === 16)
  if (anime) return { audioLang: 'ja', audioBase: 'ja' }
  return { audioLang: film.original_language === 'hi' ? 'hi' : 'en', audioBase: 'en' }
}

/** Splits the record into what stays and what has been off the lists for too long. */
export function sortHeld(held: HeldTorrent[], now: number): { keep: HeldTorrent[]; drop: HeldTorrent[] } {
  const expired = (t: HeldTorrent) => now - Date.parse(t.wantedAt) > KEEP_UNLISTED_MS
  return { keep: held.filter((t) => !expired(t)), drop: held.filter(expired) }
}

function readHeld(value: unknown): HeldTorrent[] {
  const torrents = (value as { torrents?: unknown } | null)?.torrents
  if (!Array.isArray(torrents)) return []
  return torrents.filter(
    (t): t is HeldTorrent =>
      typeof t?.id === 'string' && typeof t?.hash === 'string' && typeof t?.wantedAt === 'string' && !Number.isNaN(Date.parse(t.wantedAt))
  )
}

/** Everything the preload asks of the outside, so tests can answer. */
export interface PreloadDeps {
  fetchTmdb: FetchTmdb
  search: typeof searchMediaReleases
  hold: (release: { hash: string; name?: string }) => Promise<HoldResult>
  remove: (torrentId: string) => Promise<void>
  /** The torrents written down, or null when they can't be read. */
  load: () => Promise<HeldTorrent[] | null>
  save: (held: HeldTorrent[]) => Promise<boolean>
  films: (fetchTmdb: FetchTmdb) => Promise<number[]>
  pause: () => Promise<void>
  stopped: () => boolean
}

async function loadHeld(): Promise<HeldTorrent[] | null> {
  try {
    const { data, error } = await supabaseAdmin.from('AppSetting').select('value').eq('key', PRELOAD_KEY).maybeSingle()
    if (error) throw new Error(error.message)
    return readHeld((data as { value?: unknown } | null)?.value)
  } catch (err: unknown) {
    logger.warn('Premium preload: its record could not be read', { error: errorText(err) })
    return null
  }
}

async function saveHeld(torrents: HeldTorrent[]): Promise<boolean> {
  try {
    const { error } = await supabaseAdmin
      .from('AppSetting')
      .upsert({ key: PRELOAD_KEY, value: { torrents }, updatedAt: new Date().toISOString() })
    if (error) throw new Error(error.message)
    return true
  } catch (err: unknown) {
    logger.warn('Premium preload: its record could not be saved', { error: errorText(err) })
    return false
  }
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export interface PreloadSummary {
  films: number
  searched: number
  held: number
  added: number
  removed: number
  /** Why Real-Debrid was left alone for the rest of the round, if it was. */
  stoppedBy?: string
}

/** One round: every popular film searched, the first ones held on Real-Debrid, the forgotten ones given back. */
export async function preloadPopularFilms(deps: PreloadDeps): Promise<PreloadSummary> {
  const summary: PreloadSummary = { films: 0, searched: 0, held: 0, added: 0, removed: 0 }
  const ids = await deps.films(deps.fetchTmdb)
  summary.films = ids.length

  // Without its record it couldn't tell later what it added: then it only searches
  let record = await deps.load()
  if (!record) summary.stoppedBy = 'record unavailable'

  /** Writes a torrent down as wanted now; one that was in the account before is left out. */
  const note = async (hash: string, result: Held): Promise<void> => {
    const known = record?.some((t) => t.id === result.torrentId)
    if (!record || (!result.added && !known)) return
    record = [...record.filter((t) => t.id !== result.torrentId), { id: result.torrentId, hash, wantedAt: new Date().toISOString() }]
    if (!result.added) return
    summary.added++
    // At once: a deploy in the middle of a round mustn't leave torrents nobody remembers
    if (await deps.save(record)) return
    await deps.remove(result.torrentId).catch(() => {})
    record = null
    summary.stoppedBy = 'record unavailable'
  }

  for (const [index, id] of ids.entries()) {
    if (deps.stopped()) return summary
    try {
      const film = (await deps.fetchTmdb(`/movie/${id}`)) as FilmDetails | null
      if (!film?.title || !film.imdb_id) continue
      const releases = await searchFilm(film, film.imdb_id, deps, summary)
      if (index < HELD_FILMS && record && !summary.stoppedBy) {
        const runtimeS = film.runtime ? film.runtime * 60 : undefined
        const { held, trouble } = await holdFirst(preloadCandidates(releases, { ...filmAudio(film), runtimeS }), deps)
        if (trouble) summary.stoppedBy = trouble
        for (const [hash, result] of held) {
          summary.held++
          await note(hash, result)
        }
      }
    } catch (err: unknown) {
      logger.warn('Premium preload: a film was passed over', { id, error: errorText(err) })
    }
    await deps.pause()
  }

  if (record && !summary.stoppedBy) {
    const { keep, drop } = sortHeld(record, Date.now())
    for (const torrent of drop) {
      if (deps.stopped()) break
      try {
        await deps.remove(torrent.id)
      } catch (err: unknown) {
        // Already gone is as good as removed; anything else is tried again next round
        if (!(err instanceof DebridError && err.status === 404)) {
          keep.push(torrent)
          continue
        }
      }
      summary.removed++
    }
    record = keep
  }
  if (record) await deps.save(record)
  return summary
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
    ...(fresh ? {} : { renewForS: SEARCH_KEPT_S }),
  })
  if (!fresh && releases.length > 0) {
    await cache.debrid.set(stamp, true, SEARCH_FRESH_S)
    summary.searched++
  }
  return releases
}

type Held = Extract<HoldResult, { status: 'held' }>

/** Real-Debrid can't be asked right now (busy, down, the account refused), as opposed to not having or refusing this release. */
function isDebridTrouble(err: unknown): boolean {
  return !(err instanceof DebridError) || err.status >= 500 || isThrottled(err) || accountErrorMessage(err) !== null
}

/** From each order, the first release Real-Debrid has, held: hash → what became of it. Stops at `trouble`, with what it held until then. */
async function holdFirst(orders: DebridRelease[][], deps: PreloadDeps): Promise<{ held: Map<string, Held>; trouble?: string }> {
  const held = new Map<string, Held>()
  const passedOver = new Set<string>()
  for (const order of orders) {
    for (const release of order) {
      const hash = release.info_hash.toLowerCase()
      if (held.has(hash)) break
      if (passedOver.has(hash)) continue
      try {
        const result = await deps.hold({ hash, name: release.name })
        if (result.status === 'held') {
          held.set(hash, result)
          break
        }
      } catch (err: unknown) {
        if (isDebridTrouble(err)) return { held, trouble: errorText(err) }
      }
      passedOver.add(hash)
    }
  }
  return { held }
}

let timer: ReturnType<typeof setTimeout> | undefined
let stopped = false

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
    fetchTmdb,
    search: searchMediaReleases,
    hold: holdRelease,
    remove: deleteTorrent,
    load: loadHeld,
    save: saveHeld,
    films: popularFilms,
    pause: () => new Promise((resolve) => setTimeout(resolve, PAUSE_MS)),
    stopped: () => stopped,
  }
  const round = async () => {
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
    timer = setTimeout(() => void round(), ms)
    timer.unref?.()
  }
  schedule(START_AFTER_MS)
}

export function stopPopularPreload(): void {
  stopped = true
  clearTimeout(timer)
}
