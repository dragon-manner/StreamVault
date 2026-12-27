import { BEAMCUBE_SERVER_ID, DEBRID_SERVER_ID, serverOptions, type ServerOption } from '@/lib/config'

/**
 * The app offers two servers, not the website's whole lineup: Earth and
 * ⚡ Premium. Earth is Beamcube, the website's Altair and its default: no
 * pop-ups, up to 4K, 3–9 s to a picture, and it says where the film is (see
 * STREAM_PROVIDER_LIST in src/lib/config.ts). It took Sirius's (VidFast's)
 * place on 2026-12-28. A long list of embeds that mostly lag only made viewers
 * hunt; the website keeps the full list as fallbacks.
 */
export const APP_EMBED_SERVER = BEAMCUBE_SERVER_ID
const APP_EMBED_NAME = 'Earth'

/** A server's name in the app. */
export const serverName = (id: string): string => (id === DEBRID_SERVER_ID ? 'Premium' : APP_EMBED_NAME)

/** The app's server list: the embed first, ⚡ Premium last. */
export function appServerOptions(kind: 'movie' | 'tv', { unlocked = false }: { unlocked?: boolean } = {}): ServerOption[] {
  return serverOptions(kind, { unlocked })
    .filter((o) => o.id === APP_EMBED_SERVER || o.id === DEBRID_SERVER_ID)
    .map((o) => ({ ...o, name: serverName(o.id), label: o.label.replace(o.name, serverName(o.id)) }))
}

/** What a playback starts on when nothing picked one — the embed (Premium is decided in startServer). */
export function appDefaultServer(): string {
  return APP_EMBED_SERVER
}

/** True for a server the app offers; anything else (an old saved server) falls back to the default. */
export function isAppServer(kind: 'movie' | 'tv', id: string | null | undefined): boolean {
  return !!id && appServerOptions(kind).some((o) => o.id === id)
}
