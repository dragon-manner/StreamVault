/**
 * StreamVault on the TV's own home screen (app/android/.../TvHome.java): the
 * app's row of picks, and Continue watching. Home sends both whenever its
 * rows have loaded; the TV keeps them until the next time. Each card links to
 * the player (`play=1`, see playLinkTarget), so OK on it plays the title.
 */
import type { Media } from '@/lib/config'
import type { ContinueWatchingItem } from '@/lib/api'
import { SvNative, SITE_URL, isAndroid } from '@app/native/platform'

/** One card, as TvHome.Card reads it. */
export interface TvHomeCard {
  key: string
  type: 'movie' | 'tv'
  title: string
  description: string
  poster: string
  backdrop: string
  year: string
  url: string
  progress?: number
  durationMs?: number
  watchedAt?: number
  season?: number
  episode?: number
}

/** The backend the TV asks for what's trending when it fills the row itself (TvHome.fillAtInstall). */
const API_BASE_URL: string = import.meta.env.VITE_API_URL || ''

const PICKS_MAX = 20
const CONTINUE_MAX = 12
/** The same cards aren't sent again within this long (Home re-renders, and comes back into view, often). */
const RESEND_AFTER_MS = 60 * 60_000
const SENT_KEY = 'sv:tv-home-sent'
/** Running times assumed when the title doesn't say: the home screen's progress bar only. */
const MOVIE_MS = 2 * 60 * 60_000
const EPISODE_MS = 45 * 60_000

const img = (path: string | null | undefined, size: 'w342' | 'w780') => (path ? `https://image.tmdb.org/t/p/${size}${path}` : '')

function kindOf(media: Media, fallback?: 'movie' | 'tv'): 'movie' | 'tv' {
  if (media.media_type === 'movie' || media.media_type === 'tv') return media.media_type
  if (fallback) return fallback
  return media.title !== undefined ? 'movie' : 'tv'
}

/** The link a card opens: the app's player for this title (and episode). */
export function playLink(type: 'movie' | 'tv', id: number, season?: number, episode?: number): string {
  const params = new URLSearchParams({ play: '1' })
  if (type === 'tv') {
    params.set('s', String(season ?? 1))
    params.set('e', String(episode ?? 1))
  }
  return `${SITE_URL}/watch/${type}/${id}?${params}`
}

/** A pick for the app's row. */
export function pickCard(media: Media, fallbackType?: 'movie' | 'tv'): TvHomeCard | null {
  const type = kindOf(media, fallbackType)
  const title = (type === 'movie' ? media.title : media.name) ?? media.title ?? media.name ?? ''
  if (!title || (!media.backdrop_path && !media.poster_path)) return null
  const date = (type === 'movie' ? media.release_date : media.first_air_date) ?? ''
  return {
    key: `${type}:${media.id}`,
    type,
    title,
    description: media.overview ?? '',
    poster: img(media.poster_path, 'w342'),
    backdrop: img(media.backdrop_path, 'w780'),
    year: date.slice(0, 4),
    url: playLink(type, media.id),
  }
}

/** A title part-way through, for Continue watching: most recent first, as the list comes. */
export function continueCard(media: Media, item: ContinueWatchingItem, index: number, now = Date.now()): TvHomeCard | null {
  const card = pickCard(media, item.mediaType)
  if (!card) return null
  const runtimeMin = item.mediaType === 'movie' ? media.runtime : media.episode_run_time?.[0]
  const durationMs = runtimeMin && runtimeMin > 0 ? runtimeMin * 60_000 : item.mediaType === 'movie' ? MOVIE_MS : EPISODE_MS
  return {
    ...card,
    // An episode's card is that episode's, so watching the next one makes a new card
    key: item.mediaType === 'tv' ? `tv:${item.tmdbId}:${item.season ?? 1}:${item.episode ?? 1}` : card.key,
    url: playLink(item.mediaType, item.tmdbId, item.season, item.episode),
    progress: Math.max(0, Math.min(1, item.progress)),
    durationMs,
    // The list has no times: keep its order, a minute apart
    watchedAt: now - index * 60_000,
    ...(item.mediaType === 'tv' ? { season: item.season ?? 1, episode: item.episode ?? 1 } : {}),
  }
}

/** Send the cards to the TV — skipped when they're the same as what was sent within the hour. */
export function publishTvHome({ picks, continuing }: { picks?: TvHomeCard[]; continuing?: TvHomeCard[] }): void {
  if (!isAndroid || !SvNative.publishTvHome) return
  const payload = {
    ...(picks ? { picks: picks.slice(0, PICKS_MAX) } : {}),
    ...(continuing ? { continue: continuing.slice(0, CONTINUE_MAX) } : {}),
  }
  if (!payload.picks && !payload.continue) return
  // The time-based fields change every call: what's compared is what the cards show
  const fingerprint = JSON.stringify(payload, (k, v) => (k === 'watchedAt' ? undefined : v))
  try {
    const last = JSON.parse(localStorage.getItem(SENT_KEY) ?? 'null') as { f: string; at: number } | null
    if (last && last.f === fingerprint && Date.now() - last.at < RESEND_AFTER_MS) return
    localStorage.setItem(SENT_KEY, JSON.stringify({ f: fingerprint, at: Date.now() }))
  } catch {
    // No storage: send it anyway
  }
  void SvNative.publishTvHome({ ...payload, api: API_BASE_URL }).catch(() => {})
}

/**
 * Where a link from outside the app goes in it: a card on the TV's home
 * screen (`play=1`) straight to the player, a shared title to its page.
 * Null for any other link.
 */
export function playLinkTarget(url: URL): string | null {
  const watch = /^\/watch\/(movie|tv)\/(\d+)\/?$/.exec(url.pathname)
  if (!watch) return null
  const [, type, id] = watch
  if (url.searchParams.get('play') !== '1') return `/title/${type}/${id}`
  const params = new URLSearchParams()
  if (type === 'tv') {
    const season = Number(url.searchParams.get('s'))
    const episode = Number(url.searchParams.get('e'))
    params.set('s', String(Number.isInteger(season) && season > 0 ? season : 1))
    params.set('e', String(Number.isInteger(episode) && episode > 0 ? episode : 1))
  }
  const query = params.toString()
  return `/watch/${type}/${id}${query ? `?${query}` : ''}`
}
