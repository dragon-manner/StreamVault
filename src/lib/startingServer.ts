import { BEAMCUBE_SERVER_ID, DEBRID_SERVER_ID, LEGACY_TORBOX_SERVER_ID, STREAM_PROVIDER_LIST, defaultServer, serverOptions, type MediaMode } from './config'

/**
 * The server a title starts on, on the website.
 *
 * One it was already watched on (Continue Watching) is kept — that's where the
 * viewer's place is. Anything else starts on the first in the list, Sol, as
 * does a saved id that outlived the provider it named: trusting it left the
 * player blank with no matching dropdown entry. So does a title saved on Altair:
 * it was the default on 2026-12-28/30, nobody's choice, and nothing has played
 * there since its video hosts were shut (STREAM_PROVIDER_LIST in config.ts).
 *
 * ⚡ Premium (Real-Debrid, once "torbox") is admin-only on the site: a title
 * saved on it goes on there for an admin, and starts as any other for anyone
 * else rather than on a notice. It stays in the dropdown, last.
 */
export function startingServer(mode: MediaMode, admin: boolean, saved?: string): string {
  const onPremium = saved === LEGACY_TORBOX_SERVER_ID || saved === DEBRID_SERVER_ID
  if (onPremium && admin) return DEBRID_SERVER_ID
  if (saved && !onPremium && saved !== BEAMCUBE_SERVER_ID && serverOptions(mode).some(({ id }) => id === saved)) return saved
  return defaultServer(mode)
}

/** The one to try when this one doesn't play: the next in the list, past those that already didn't, and round again. */
export function nextServer(server: string, failed: ReadonlySet<string> = new Set()): string {
  const ids = STREAM_PROVIDER_LIST.map((p) => p.id)
  const at = ids.indexOf(server)
  const after = [...ids.slice(at + 1), ...ids.slice(0, Math.max(at, 0))]
  return after.find((id) => !failed.has(id)) ?? after[0]
}
