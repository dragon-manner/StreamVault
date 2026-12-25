/** A Jellyfin server as a library source (https://api.jellyfin.org), and connecting to one. */

import { reachableBase, requestJson, serverUrlCandidates } from './http'
import { AUDIO_CODECS, conversionsFor, deviceId, deviceName, deviceVersion, videoCodecs, type Conversion } from './device'
import { LibraryError, type LibraryItem, type LibraryPlayback, type LibraryShelf, type LibrarySource, type LibraryStream, type LibrarySubtitle, type PlaybackEvent, type ServerConnection } from './types'
import { isHomeAddress } from './streamChoice'

const DEFAULT_PORT = 8096
/** Jellyfin counts time in 100 ns ticks. */
const TICKS = 10_000_000
const FIELDS = 'Overview,ProviderIds,Genres'
const SHELF_SIZE = 24

interface JellyfinItem {
  Id: string
  Name?: string
  Type?: string
  ProductionYear?: number
  Overview?: string
  Genres?: string[]
  CommunityRating?: number
  RunTimeTicks?: number
  ProviderIds?: Record<string, string>
  ImageTags?: Record<string, string>
  BackdropImageTags?: string[]
  ParentBackdropItemId?: string
  ParentBackdropImageTags?: string[]
  SeriesId?: string
  SeriesName?: string
  SeriesPrimaryImageTag?: string
  ParentIndexNumber?: number
  IndexNumber?: number
  UserData?: { PlaybackPositionTicks?: number; Played?: boolean }
}

interface JellyfinStream {
  Type?: string
  Codec?: string
  Index?: number
  Height?: number
  Language?: string
  DisplayTitle?: string
  DeliveryMethod?: string
  DeliveryUrl?: string
}

interface JellyfinMediaSource {
  Id: string
  Size?: number
  Bitrate?: number
  Container?: string
  RunTimeTicks?: number
  SupportsDirectPlay?: boolean
  SupportsDirectStream?: boolean
  TranscodingUrl?: string
  MediaStreams?: JellyfinStream[]
}

interface PlaybackInfo {
  MediaSources?: JellyfinMediaSource[]
  PlaySessionId?: string
}

interface SignIn {
  AccessToken?: string
  User?: { Id?: string; Name?: string }
}

export function authorization(token?: string): string {
  const fields: Record<string, string> = { Client: 'StreamVault', Device: deviceName(), DeviceId: deviceId(), Version: deviceVersion() }
  if (token) fields.Token = token
  return `MediaBrowser ${Object.entries(fields)
    .map(([key, value]) => `${key}="${encodeURIComponent(value)}"`)
    .join(', ')}`
}

function call<T>(base: string, path: string, { token, body, method }: { token?: string; body?: unknown; method?: string } = {}): Promise<T> {
  return requestJson<T>(`${base}${path}`, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { Authorization: authorization(token), Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

// ── Connecting ──────────────────────────────────────────────────────────────

export interface FoundJellyfin {
  url: string
  id: string
  name: string
  /** The server lets a device sign in with a code approved in another Jellyfin app. */
  quickConnect: boolean
}

/** The Jellyfin server at what was typed ("192.168.1.20", "https://media.example.com/jellyfin"). */
export async function findJellyfin(address: string): Promise<FoundJellyfin> {
  const candidates = serverUrlCandidates(address, DEFAULT_PORT)
  if (candidates.length === 0) throw new LibraryError("That isn't an address. Try something like 192.168.1.20 or media.example.com.")
  let failure: unknown
  for (const url of candidates) {
    try {
      const base = await reachableBase(url)
      const info = await call<{ Id?: string; ServerName?: string; ProductName?: string }>(base, '/System/Info/Public')
      if (!info?.Id) throw new LibraryError("That address answers, but it isn't a Jellyfin server.")
      const quickConnect = await call<boolean>(base, '/QuickConnect/Enabled').catch(() => false)
      return { url, id: info.Id, name: info.ServerName || 'Jellyfin', quickConnect: quickConnect === true }
    } catch (err) {
      // A server that answered wrongly says more than one that didn't answer
      if (!failure || (err instanceof LibraryError && err.code !== 'offline')) failure = err
    }
  }
  throw failure
}

function connection(server: FoundJellyfin, signIn: SignIn): ServerConnection {
  if (!signIn?.AccessToken || !signIn.User?.Id) throw new LibraryError("The server didn't complete the sign-in. Try again.")
  return { id: `jellyfin:${server.id}`, kind: 'jellyfin', name: server.name, url: server.url, token: signIn.AccessToken, userId: signIn.User.Id, userName: signIn.User.Name }
}

/** Sign in with a name and password. The password goes to the server once and isn't kept. */
export async function signInJellyfin(server: FoundJellyfin, name: string, password: string): Promise<ServerConnection> {
  try {
    return connection(server, await call<SignIn>(await reachableBase(server.url), '/Users/AuthenticateByName', { body: { Username: name, Pw: password } }))
  } catch (err) {
    if (err instanceof LibraryError && err.code === 'signed-out') throw new LibraryError("That name and password don't match.")
    throw err
  }
}

const QUICK_CONNECT_POLL_MS = 3000
const QUICK_CONNECT_LIFE_MS = 10 * 60_000

/** Quick Connect: `onCode` gets the code to approve in another Jellyfin app; settles once it is. */
export async function quickConnectJellyfin(server: FoundJellyfin, onCode: (code: string) => void, signal: AbortSignal): Promise<ServerConnection> {
  const base = await reachableBase(server.url)
  const started = await call<{ Secret?: string; Code?: string }>(base, '/QuickConnect/Initiate', { method: 'POST' })
  if (!started?.Secret || !started.Code) throw new LibraryError("The server didn't give a code. Sign in with your password instead.")
  onCode(started.Code)
  const until = Date.now() + QUICK_CONNECT_LIFE_MS
  while (Date.now() < until) {
    await pause(QUICK_CONNECT_POLL_MS, signal)
    const state = await call<{ Authenticated?: boolean }>(base, `/QuickConnect/Connect?secret=${encodeURIComponent(started.Secret)}`)
    if (state?.Authenticated) return connection(server, await call<SignIn>(base, '/Users/AuthenticateWithQuickConnect', { body: { Secret: started.Secret } }))
  }
  throw new LibraryError('The code ran out. Ask for a new one.')
}

/** Waits `ms`; rejects at once when the viewer leaves. */
export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      reject(new DOMException('Cancelled', 'AbortError'))
    }
    if (signal.aborted) return reject(new DOMException('Cancelled', 'AbortError'))
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })
}

// ── What this device plays, as Jellyfin asks it ─────────────────────────────

/** With `convert`, everything is converted down to it; without, the file goes as it is where the device plays it. */
export function deviceProfile(codecs: string[], convert?: Conversion): Record<string, unknown> {
  return {
    Name: 'StreamVault',
    MaxStreamingBitrate: convert ? convert.kbps * 1000 : 200_000_000,
    DirectPlayProfiles: convert
      ? []
      : [
          { Type: 'Video', Container: 'mp4,m4v,mov,mkv', VideoCodec: codecs.join(','), AudioCodec: AUDIO_CODECS.join(',') },
          { Type: 'Video', Container: 'webm', VideoCodec: codecs.filter((c) => c === 'vp9' || c === 'av1').join(',') || 'vp8', AudioCodec: 'opus,vorbis' },
        ],
    TranscodingProfiles: [{ Type: 'Video', Context: 'Streaming', Protocol: 'hls', Container: 'ts', VideoCodec: 'h264', AudioCodec: 'aac', MaxAudioChannels: '2', MinSegments: 1, BreakOnNonKeyFrames: true }],
    CodecProfiles: convert
      ? [{ Type: 'Video', Codec: 'h264', Conditions: [{ Condition: 'LessThanEqual', Property: 'Width', Value: String(convert.width), IsRequired: false }] }]
      : [],
    SubtitleProfiles: [{ Format: 'vtt', Method: 'External' }],
  }
}

// ── The source ──────────────────────────────────────────────────────────────

export function createJellyfinSource(server: ServerConnection): LibrarySource {
  const { token, userId = '' } = server
  const uid = encodeURIComponent(userId)

  const ask = async <T>(path: string, body?: unknown): Promise<T> => call<T>(await reachableBase(server.url), path, { token, body })
  /** Servers before 10.9 keep a user's lists under /Users/{id}. */
  const askEither = async <T>(path: string, older: string): Promise<T> => {
    try {
      return await ask<T>(path)
    } catch (err) {
      if (err instanceof LibraryError && err.code === 'not-found') return ask<T>(older)
      throw err
    }
  }

  const toItem = (raw: JellyfinItem, base: string): LibraryItem | null => {
    const kind = raw.Type === 'Movie' ? 'movie' : raw.Type === 'Series' ? 'show' : raw.Type === 'Episode' ? 'episode' : null
    if (!kind) return null
    const image = (id: string, type: string, tag: string, width: number) => `${base}/Items/${id}/Images/${type}?fillWidth=${width}&quality=90&tag=${encodeURIComponent(tag)}`
    const primary = raw.ImageTags?.Primary
    // An episode's own picture is a landscape still; its show's poster stands for it in a row
    const poster =
      kind === 'episode' && raw.SeriesId && raw.SeriesPrimaryImageTag
        ? image(raw.SeriesId, 'Primary', raw.SeriesPrimaryImageTag, 400)
        : primary
          ? image(raw.Id, 'Primary', primary, 400)
          : undefined
    const backdrop = raw.BackdropImageTags?.[0]
      ? image(raw.Id, 'Backdrop/0', raw.BackdropImageTags[0], 1600)
      : raw.ParentBackdropItemId && raw.ParentBackdropImageTags?.[0]
        ? image(raw.ParentBackdropItemId, 'Backdrop/0', raw.ParentBackdropImageTags[0], 1600)
        : undefined
    const position = (raw.UserData?.PlaybackPositionTicks ?? 0) / TICKS
    return {
      source: 'jellyfin',
      sourceId: server.id,
      id: raw.Id,
      kind,
      title: raw.Name ?? 'Untitled',
      year: raw.ProductionYear,
      overview: raw.Overview,
      poster,
      backdrop: kind === 'episode' && primary ? image(raw.Id, 'Primary', primary, 640) : backdrop,
      runtimeS: raw.RunTimeTicks ? raw.RunTimeTicks / TICKS : undefined,
      genres: raw.Genres,
      rating: raw.CommunityRating,
      tmdbId: Number(raw.ProviderIds?.Tmdb) || undefined,
      imdbId: raw.ProviderIds?.Imdb,
      showId: raw.SeriesId,
      showTitle: raw.SeriesName,
      season: kind === 'episode' ? raw.ParentIndexNumber : undefined,
      episode: kind === 'episode' ? raw.IndexNumber : undefined,
      resumeS: position > 0 ? position : undefined,
      watched: raw.UserData?.Played,
    }
  }
  const toItems = async (list: JellyfinItem[] | { Items?: JellyfinItem[] } | undefined): Promise<LibraryItem[]> => {
    const base = await reachableBase(server.url)
    const rows = Array.isArray(list) ? list : (list?.Items ?? [])
    return rows.map((raw) => toItem(raw, base)).filter((x): x is LibraryItem => x !== null)
  }

  const listing = async (params: Record<string, string>) => {
    const qs = new URLSearchParams({ recursive: 'true', fields: FIELDS, limit: String(SHELF_SIZE), ...params })
    return toItems(await askEither<{ Items?: JellyfinItem[] }>(`/Items?userId=${uid}&${qs}`, `/Users/${uid}/Items?${qs}`))
  }

  return {
    id: server.id,
    kind: 'jellyfin',
    name: server.name,

    async shelves(): Promise<LibraryShelf[]> {
      const resume = `limit=${SHELF_SIZE}&mediaTypes=Video&fields=${FIELDS}`
      const shelves: [string, string, Promise<LibraryItem[]>][] = [
        ['resume', 'Continue Watching', askEither<{ Items?: JellyfinItem[] }>(`/UserItems/Resume?userId=${uid}&${resume}`, `/Users/${uid}/Items/Resume?${resume}`).then(toItems)],
        ['next', 'Next Up', ask<{ Items?: JellyfinItem[] }>(`/Shows/NextUp?userId=${uid}&limit=${SHELF_SIZE}&fields=${FIELDS}`).then(toItems)],
        ['new-movies', 'Recently Added Films', listing({ includeItemTypes: 'Movie', sortBy: 'DateCreated', sortOrder: 'Descending' })],
        ['new-shows', 'Recently Added Shows', listing({ includeItemTypes: 'Series', sortBy: 'DateCreated', sortOrder: 'Descending' })],
        ['movies', 'All Films', listing({ includeItemTypes: 'Movie', sortBy: 'SortName', limit: '100' })],
        ['shows', 'All Shows', listing({ includeItemTypes: 'Series', sortBy: 'SortName', limit: '100' })],
      ]
      return settleShelves(shelves)
    },

    search: (text) => listing({ searchTerm: text.trim(), includeItemTypes: 'Movie,Series', limit: '40' }),

    async item(id) {
      const raw = await askEither<JellyfinItem>(`/Items/${encodeURIComponent(id)}?userId=${uid}`, `/Users/${uid}/Items/${encodeURIComponent(id)}`)
      const item = toItem(raw, await reachableBase(server.url))
      if (!item) throw new LibraryError("That isn't a film or an episode.", 'unplayable')
      return item
    },

    episodes: async (showId) =>
      (await toItems(await ask<{ Items?: JellyfinItem[] }>(`/Shows/${encodeURIComponent(showId)}/Episodes?userId=${uid}&fields=${FIELDS}`))).filter((e) => e.kind === 'episode'),

    async playback(item): Promise<LibraryPlayback> {
      const base = await reachableBase(server.url)
      const codecs = videoCodecs()
      const path = `/Items/${encodeURIComponent(item.id)}/PlaybackInfo?userId=${uid}`
      const info = (convert?: Conversion, mediaSourceId?: string) =>
        ask<PlaybackInfo>(path, {
          DeviceProfile: deviceProfile(codecs, convert),
          MaxStreamingBitrate: convert ? convert.kbps * 1000 : 200_000_000,
          EnableDirectPlay: !convert,
          EnableDirectStream: !convert,
          EnableTranscoding: true,
          AutoOpenLiveStream: true,
          ...(mediaSourceId ? { MediaSourceId: mediaSourceId } : {}),
        })

      const original = await info()
      const file = original?.MediaSources?.[0]
      if (!file) throw new LibraryError('The server has no file for this.', 'unplayable')
      /** Which stream is playing, for the server's own record of it. */
      const session = { id: original.PlaySessionId, method: 'DirectPlay' }

      const kbps = file.Bitrate ? Math.round(file.Bitrate / 1000) : null
      const picture = file.MediaStreams?.find((s) => s.Type === 'Video')
      const auth = `api_key=${encodeURIComponent(token)}`
      const streams: LibraryStream[] = []
      if (file.SupportsDirectPlay) {
        streams.push({
          id: 'original',
          label: picture?.Height ? `${standardHeight(picture.Height)}` : 'Original',
          detail: 'Original',
          kind: 'file',
          kbps,
          size: file.Size,
          extension: file.Container?.split(',')[0],
          open: async () => {
            session.id = original.PlaySessionId
            session.method = 'DirectPlay'
            return `${base}/Videos/${encodeURIComponent(item.id)}/stream?static=true&mediaSourceId=${encodeURIComponent(file.Id)}&${auth}`
          },
        })
      } else if (file.TranscodingUrl) {
        const url = file.TranscodingUrl
        streams.push({ id: 'server', label: picture?.Height ? standardHeight(picture.Height) : 'Best', detail: 'Converted by your server', kind: 'hls', kbps, open: async () => {
          session.id = original.PlaySessionId
          session.method = 'Transcode'
          return `${base}${url}`
        } })
      }
      for (const convert of conversionsFor(kbps, picture?.Height ?? null)) {
        streams.push({
          id: convert.id,
          label: convert.label,
          detail: 'Converted by your server',
          kind: 'hls',
          kbps: convert.kbps,
          open: async () => {
            const answer = await info(convert, file.Id)
            const url = answer?.MediaSources?.[0]?.TranscodingUrl
            if (!url) throw new LibraryError("The server can't convert this film.", 'unplayable')
            session.id = answer.PlaySessionId
            session.method = 'Transcode'
            return `${base}${url}`
          },
        })
      }

      const subtitles: LibrarySubtitle[] = (file.MediaStreams ?? [])
        .filter((s) => s.Type === 'Subtitle' && s.DeliveryMethod === 'External' && s.DeliveryUrl)
        .map((s) => ({ id: `${file.Id}:${s.Index}`, language: s.Language || 'und', name: s.DisplayTitle || s.Language || 'Subtitles', url: /^https?:/i.test(s.DeliveryUrl!) ? s.DeliveryUrl! : `${base}${s.DeliveryUrl}` }))

      return {
        nearby: isHomeAddress(server.url),
        streams,
        subtitles,
        durationS: file.RunTimeTicks ? file.RunTimeTicks / TICKS : (item.runtimeS ?? null),
        report: async (event: PlaybackEvent, positionS: number) => {
          const at = event === 'start' ? '/Sessions/Playing' : event === 'stop' ? '/Sessions/Playing/Stopped' : '/Sessions/Playing/Progress'
          await ask(at, {
            ItemId: item.id,
            MediaSourceId: file.Id,
            PlaySessionId: session.id,
            PlayMethod: session.method,
            PositionTicks: Math.round(positionS * TICKS),
            IsPaused: event === 'pause',
            CanSeek: true,
          })
        },
      }
    },
  }
}

/** "1080p" for 1080 lines — or 800, a wide film cropped to its picture. */
export function standardHeight(height: number): string {
  if (height > 1440) return '4K'
  if (height > 720) return '1080p'
  if (height > 480) return '720p'
  return `${height}p`
}

/** The shelves that answered, in order, without the empty ones. Rejects only when none did. */
export async function settleShelves(shelves: [id: string, title: string, items: Promise<LibraryItem[]>][]): Promise<LibraryShelf[]> {
  const settled = await Promise.allSettled(shelves.map(([, , items]) => items))
  const failure = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected')
  // Signed out answers some requests and not others: say so rather than show half a library
  if (failure && (settled.every((r) => r.status === 'rejected') || (failure.reason instanceof LibraryError && failure.reason.code === 'signed-out'))) throw failure.reason
  return shelves.map(([id, title], i) => ({ id, title, items: settled[i].status === 'fulfilled' ? (settled[i] as PromiseFulfilledResult<LibraryItem[]>).value : [] })).filter((s) => s.items.length > 0)
}

