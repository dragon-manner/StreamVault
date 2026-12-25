/**
 * A Plex Media Server as a library source, and connecting to one: the viewer
 * enters a four-letter code at plex.tv/link (no password in the app), and
 * plex.tv then says which servers the account has and where they are.
 */

import { reachableBase, requestJson } from './http'
import { AUDIO_CODECS, conversionsFor, deviceId, deviceName, deviceVersion, videoCodecs, type Conversion } from './device'
import { pause, settleShelves, standardHeight } from './jellyfin'
import { LibraryError, type LibraryItem, type LibraryPlayback, type LibraryShelf, type LibrarySource, type LibraryStream, type LibrarySubtitle, type PlaybackEvent, type ServerConnection } from './types'
import { isHomeAddress } from './streamChoice'

const PLEX_TV = 'https://plex.tv/api/v2'
export const PLEX_LINK_URL = 'https://plex.tv/link'
const SHELF_SIZE = 24

interface PlexTag {
  tag?: string
}
interface PlexStream {
  id?: number
  streamType?: number
  codec?: string
  key?: string
  languageCode?: string
  displayTitle?: string
}
interface PlexMedia {
  bitrate?: number
  height?: number
  container?: string
  videoCodec?: string
  audioCodec?: string
  Part?: { id?: number; key?: string; size?: number; container?: string; Stream?: PlexStream[] }[]
}
interface PlexItem {
  ratingKey?: string
  type?: string
  title?: string
  year?: number
  summary?: string
  thumb?: string
  art?: string
  duration?: number
  audienceRating?: number
  rating?: number
  viewOffset?: number
  viewCount?: number
  grandparentRatingKey?: string
  grandparentTitle?: string
  grandparentThumb?: string
  parentIndex?: number
  index?: number
  Genre?: PlexTag[]
  Guid?: { id?: string }[]
  Media?: PlexMedia[]
}
interface PlexAnswer {
  MediaContainer?: { Metadata?: PlexItem[]; Directory?: { key?: string; type?: string; title?: string }[]; Hub?: { type?: string; Metadata?: PlexItem[] }[] }
}

function identity(): Record<string, string> {
  return {
    'X-Plex-Product': 'StreamVault',
    'X-Plex-Client-Identifier': deviceId(),
    'X-Plex-Version': deviceVersion(),
    'X-Plex-Device-Name': deviceName(),
    'X-Plex-Platform': 'Chrome',
  }
}

// ── Connecting ──────────────────────────────────────────────────────────────

interface PlexResource {
  name?: string
  clientIdentifier?: string
  provides?: string
  accessToken?: string
  connections?: { uri?: string; local?: boolean; relay?: boolean }[]
}

const LINK_POLL_MS = 2500
const LINK_LIFE_MS = 14 * 60_000
/** How long an address gets to answer: at home the local one takes milliseconds, away it never does. */
const REACH_TIMEOUT_MS = 5000

/** The addresses of a server, best first: at home, then over the internet, Plex's own (slow) relay last. Pure. */
export function orderConnections(connections: PlexResource['connections'] = []): string[] {
  const rank = (c: { local?: boolean; relay?: boolean }) => (c.relay ? 2 : c.local ? 0 : 1)
  return connections
    .filter((c) => !!c.uri)
    .sort((a, b) => rank(a) - rank(b))
    .map((c) => c.uri!)
}

/** `onCode` gets the code for plex.tv/link; settles with the account's servers this device can reach. */
export async function linkPlex(onCode: (code: string) => void, signal: AbortSignal): Promise<ServerConnection[]> {
  const headers = { ...identity(), Accept: 'application/json' }
  const pin = await requestJson<{ id?: number; code?: string }>(`${PLEX_TV}/pins`, { method: 'POST', headers })
  if (!pin?.id || !pin.code) throw new LibraryError("Plex didn't give a code. Try again in a moment.")
  onCode(pin.code)
  const until = Date.now() + LINK_LIFE_MS
  let account: string | null = null
  while (!account) {
    if (Date.now() > until) throw new LibraryError('The code ran out. Ask for a new one.')
    await pause(LINK_POLL_MS, signal)
    account = (await requestJson<{ authToken?: string | null }>(`${PLEX_TV}/pins/${pin.id}`, { headers }))?.authToken ?? null
  }
  const resources = await requestJson<PlexResource[]>(`${PLEX_TV}/resources?includeHttps=1&includeRelay=1`, { headers: { ...headers, 'X-Plex-Token': account } })
  const servers = (resources ?? []).filter((r) => (r.provides ?? '').split(',').includes('server') && r.accessToken && r.clientIdentifier)
  if (servers.length === 0) throw new LibraryError('That Plex account has no media server.')
  const found = await Promise.all(servers.map(reachServer))
  const reachable = found.filter((s): s is ServerConnection => s !== null)
  if (reachable.length === 0) throw new LibraryError("Your Plex server isn't answering. Check that it's on, then try again.", 'offline')
  return reachable
}

async function reachServer(resource: PlexResource): Promise<ServerConnection | null> {
  for (const uri of orderConnections(resource.connections)) {
    try {
      await requestJson(`${await reachableBase(uri)}/identity?X-Plex-Token=${encodeURIComponent(resource.accessToken!)}`, { headers: { Accept: 'application/json' } }, { timeoutMs: REACH_TIMEOUT_MS })
      return { id: `plex:${resource.clientIdentifier}`, kind: 'plex', name: resource.name || 'Plex', url: uri, token: resource.accessToken! }
    } catch {
      // The next address
    }
  }
  return null
}

// ── The source ──────────────────────────────────────────────────────────────

/** Whether this device plays the file as it is. Pure, given the codecs. */
export function playsDirectly(media: PlexMedia, codecs: string[]): boolean {
  const container = (media.container ?? '').toLowerCase()
  return ['mp4', 'mkv', 'mov', 'm4v', 'webm'].includes(container) && codecs.includes((media.videoCodec ?? '').toLowerCase()) && (!media.audioCodec || AUDIO_CODECS.includes(media.audioCodec.toLowerCase()))
}

const externalId = (item: PlexItem, prefix: string) => item.Guid?.map((g) => g.id ?? '').find((id) => id.startsWith(prefix))?.slice(prefix.length)

export function createPlexSource(server: ServerConnection): LibrarySource {
  const withToken = (path: string, params: Record<string, string> = {}) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams({ ...params, 'X-Plex-Token': server.token })}`
  const ask = async <T = PlexAnswer>(path: string, params?: Record<string, string>): Promise<T> =>
    requestJson<T>(`${await reachableBase(server.url)}${withToken(path, params)}`, { headers: { Accept: 'application/json' } })

  const toItem = (raw: PlexItem, base: string): LibraryItem | null => {
    const kind = raw.type === 'movie' ? 'movie' : raw.type === 'show' ? 'show' : raw.type === 'episode' ? 'episode' : null
    if (!kind || !raw.ratingKey) return null
    const image = (path: string | undefined, width: number, height: number) =>
      path ? `${base}${withToken('/photo/:/transcode', { url: path, width: String(width), height: String(height), minSize: '1', upscale: '1' })}` : undefined
    return {
      source: 'plex',
      sourceId: server.id,
      id: raw.ratingKey,
      kind,
      title: raw.title ?? 'Untitled',
      year: raw.year,
      overview: raw.summary || undefined,
      poster: image(kind === 'episode' ? raw.grandparentThumb : raw.thumb, 400, 600),
      backdrop: kind === 'episode' ? image(raw.thumb, 640, 360) : image(raw.art, 1600, 900),
      runtimeS: raw.duration ? raw.duration / 1000 : undefined,
      genres: raw.Genre?.map((g) => g.tag ?? '').filter(Boolean),
      rating: raw.audienceRating ?? raw.rating,
      tmdbId: Number(externalId(raw, 'tmdb://')) || undefined,
      imdbId: externalId(raw, 'imdb://'),
      showId: raw.grandparentRatingKey,
      showTitle: raw.grandparentTitle,
      season: kind === 'episode' ? raw.parentIndex : undefined,
      episode: kind === 'episode' ? raw.index : undefined,
      resumeS: raw.viewOffset ? raw.viewOffset / 1000 : undefined,
      watched: !!raw.viewCount,
    }
  }
  const toItems = async (raw: PlexItem[] | undefined): Promise<LibraryItem[]> => {
    const base = await reachableBase(server.url)
    return (raw ?? []).map((x) => toItem(x, base)).filter((x): x is LibraryItem => x !== null)
  }
  const list = async (path: string, params: Record<string, string> = {}, size = SHELF_SIZE) =>
    toItems((await ask(path, { includeGuids: '1', 'X-Plex-Container-Start': '0', 'X-Plex-Container-Size': String(size), ...params }))?.MediaContainer?.Metadata)

  return {
    id: server.id,
    kind: 'plex',
    name: server.name,

    async shelves(): Promise<LibraryShelf[]> {
      const sections = (await ask('/library/sections'))?.MediaContainer?.Directory ?? []
      const libraries = sections.filter((d) => d.key && (d.type === 'movie' || d.type === 'show'))
      return settleShelves([
        ['resume', 'Continue Watching', list('/library/onDeck')],
        ...libraries.map((d): [string, string, Promise<LibraryItem[]>] => [`new-${d.key}`, `Recently Added in ${d.title}`, list(`/library/sections/${d.key}/all`, { sort: 'addedAt:desc' })]),
        ...libraries.map((d): [string, string, Promise<LibraryItem[]>] => [`all-${d.key}`, `All ${d.title}`, list(`/library/sections/${d.key}/all`, { sort: 'titleSort' }, 100)]),
      ])
    },

    async search(text) {
      const answer = await ask('/hubs/search', { query: text.trim(), limit: '40', includeGuids: '1' })
      const hubs = (answer?.MediaContainer?.Hub ?? []).filter((h) => h.type === 'movie' || h.type === 'show')
      return toItems(hubs.flatMap((h) => h.Metadata ?? []))
    },

    async item(id) {
      const [item] = await list(`/library/metadata/${encodeURIComponent(id)}`)
      if (!item) throw new LibraryError("The server doesn't have that any more.", 'not-found')
      return item
    },

    episodes: (showId) => list(`/library/metadata/${encodeURIComponent(showId)}/allLeaves`, {}, 2000),

    async playback(item): Promise<LibraryPlayback> {
      const base = await reachableBase(server.url)
      const raw = (await ask(`/library/metadata/${encodeURIComponent(item.id)}`))?.MediaContainer?.Metadata?.[0]
      const media = raw?.Media?.[0]
      const part = media?.Part?.[0]
      if (!media || !part?.key) throw new LibraryError('The server has no file for this.', 'unplayable')
      const key = `/library/metadata/${item.id}`
      const kbps = media.bitrate ?? null
      const direct = playsDirectly(media, videoCodecs())
      const session = { id: crypto.randomUUID() }

      const convertUrl = async (convert: Conversion | null) => {
        // Its own session each time: the server drops the last one's conversion
        session.id = crypto.randomUUID()
        const params: Record<string, string> = {
          ...identity(),
          path: key,
          mediaIndex: '0',
          partIndex: '0',
          protocol: 'hls',
          fastSeek: '1',
          directPlay: '0',
          directStream: convert ? '0' : '1',
          directStreamAudio: '0',
          subtitles: 'none',
          session: session.id,
          'X-Plex-Session-Identifier': session.id,
          'X-Plex-Client-Profile-Extra': 'add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=h264&audioCodec=aac)',
          ...(convert ? { maxVideoBitrate: String(convert.kbps), videoResolution: `${convert.width}x${convert.height}`, videoQuality: '100' } : {}),
        }
        return `${base}${withToken('/video/:/transcode/universal/start.m3u8', params)}`
      }

      const label = media.height ? standardHeight(media.height) : 'Original'
      const streams: LibraryStream[] = [
        direct
          ? { id: 'original', label, detail: 'Original', kind: 'file', kbps, size: part.size, extension: media.container, open: async () => `${base}${withToken(part.key!)}` }
          : { id: 'server', label, detail: 'Converted by your server', kind: 'hls', kbps, open: () => convertUrl(null) },
        ...conversionsFor(kbps, media.height ?? null).map((convert) => ({ id: convert.id, label: convert.label, detail: 'Converted by your server', kind: 'hls' as const, kbps: convert.kbps, open: () => convertUrl(convert) })),
      ]

      const subtitles: LibrarySubtitle[] = (part.Stream ?? [])
        .filter((s) => s.streamType === 3 && s.key && ['srt', 'subrip', 'vtt', 'webvtt'].includes((s.codec ?? '').toLowerCase()))
        .map((s) => ({ id: `plex:${s.id}`, language: s.languageCode || 'und', name: s.displayTitle || 'Subtitles', url: `${base}${withToken(s.key!)}` }))

      const durationMs = raw?.duration ?? 0
      return {
        nearby: isHomeAddress(server.url),
        streams,
        subtitles,
        durationS: durationMs ? durationMs / 1000 : null,
        report: async (event: PlaybackEvent, positionS: number) => {
          await ask('/:/timeline', {
            ...identity(),
            ratingKey: item.id,
            key,
            state: event === 'stop' ? 'stopped' : event === 'pause' ? 'paused' : 'playing',
            time: String(Math.round(positionS * 1000)),
            duration: String(durationMs),
            'X-Plex-Session-Identifier': session.id,
          })
        },
      }
    },
  }
}
