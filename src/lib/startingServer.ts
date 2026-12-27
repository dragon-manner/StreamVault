import { DEBRID_SERVER_ID, LEGACY_TORBOX_SERVER_ID, STREAM_PROVIDER_LIST, defaultServer, serverOptions, type Media, type MediaMode } from './config'
import { isAnime } from './audioLanguage'

/**
 * The server a title starts on, on the website.
 *
 * One it was already watched on (Continue Watching) is kept — that's where the
 * viewer's place is. Anything else starts on the first in the list, Altair, as
 * does a saved id that outlived the provider it named: trusting it left the
 * player blank with no matching dropdown entry. Anime starts on the next one,
 * Sirius: Altair gets it from another site, in 16–19 s, and One Piece, Naruto
 * and Spirited Away not at all (STREAM_PROVIDER_LIST in config.ts).
 *
 * ⚡ Premium (Real-Debrid, once "torbox") is admin-only on the site: a title
 * saved on it goes on there for an admin, and starts as any other for anyone
 * else rather than on a notice. It stays in the dropdown, last.
 */
export function startingServer(media: Pick<Media, 'id' | 'original_language' | 'genres' | 'genre_ids'>, mode: MediaMode, admin: boolean, saved?: string): string {
  const onPremium = saved === LEGACY_TORBOX_SERVER_ID || saved === DEBRID_SERVER_ID
  if (onPremium && admin) return DEBRID_SERVER_ID
  if (saved && !onPremium && serverOptions(mode).some(({ id }) => id === saved)) return saved
  const first = defaultServer(mode)
  return isAnime(media) ? nextServer(first) : first
}

/** The one to try when this one doesn't play: the next in the list, past those that already didn't, and round again. */
export function nextServer(server: string, failed: ReadonlySet<string> = new Set()): string {
  const ids = STREAM_PROVIDER_LIST.map((p) => p.id)
  const at = ids.indexOf(server)
  const after = [...ids.slice(at + 1), ...ids.slice(0, Math.max(at, 0))]
  return after.find((id) => !failed.has(id)) ?? after[0]
}
