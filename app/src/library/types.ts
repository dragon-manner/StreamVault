/**
 * StreamVault's library: films and shows the viewer may stream — their own,
 * from a Jellyfin or Plex server, and public-domain films from the Internet
 * Archive. Each source answers in these shapes, so the screens and the player
 * (LibraryScreen, LibraryPlayerScreen) don't know one from another.
 */

export type SourceKind = 'archive' | 'jellyfin' | 'plex'

export type LibraryItemKind = 'movie' | 'show' | 'episode'

export interface LibraryItem {
  /** Which connected source it's in ('archive', or a connection's id). */
  sourceId: string
  source: SourceKind
  /** The source's own id for it. */
  id: string
  kind: LibraryItemKind
  title: string
  year?: number
  overview?: string
  poster?: string
  backdrop?: string
  runtimeS?: number
  genres?: string[]
  rating?: number
  tmdbId?: number
  imdbId?: string
  /** Episodes: where they belong. */
  showId?: string
  showTitle?: string
  season?: number
  episode?: number
  /** Where the viewer left it, as the server keeps it. */
  resumeS?: number
  watched?: boolean
  /** Why it may be streamed ("Public domain"), from the Internet Archive. */
  license?: string
}

export interface LibraryShelf {
  id: string
  title: string
  items: LibraryItem[]
}

/** One way to play an item: the file as it is, or converted by the server to a lower bitrate. */
export interface LibraryStream {
  id: string
  /** "Original", "720p" */
  label: string
  detail?: string
  /** Its address — asked when it's about to play: a server starts converting only then. */
  open: () => Promise<string>
  kind: 'file' | 'hls'
  /** What it needs from the connection, in kbit/s, when known. */
  kbps: number | null
  size?: number
  /** A file's kind ("mkv"), for saving it. */
  extension?: string
}

export interface LibrarySubtitle {
  id: string
  /** Three-letter code, as lib/subtitles keeps the viewer's language ("eng"). */
  language: string
  name: string
  url: string
}

export type PlaybackEvent = 'start' | 'progress' | 'pause' | 'stop'

export interface LibraryPlayback {
  /** Best first. */
  streams: LibraryStream[]
  subtitles: LibrarySubtitle[]
  durationS: number | null
  /** The server is on the viewer's own network: how fast their internet is says nothing about it. */
  nearby?: boolean
  /** Tell the server where the viewer is, so its other apps resume there too. */
  report?: (event: PlaybackEvent, positionS: number) => Promise<void>
}

export interface LibrarySource {
  readonly id: string
  readonly kind: SourceKind
  readonly name: string
  shelves(): Promise<LibraryShelf[]>
  search(query: string): Promise<LibraryItem[]>
  item(id: string): Promise<LibraryItem>
  /** A show's episodes, in order. */
  episodes(showId: string): Promise<LibraryItem[]>
  playback(item: LibraryItem): Promise<LibraryPlayback>
}

/** A server the viewer connected, kept on this device. */
export interface ServerConnection {
  id: string
  kind: 'jellyfin' | 'plex'
  name: string
  url: string
  token: string
  /** Jellyfin: whose library it is. */
  userId?: string
  userName?: string
}

/** A failure worth showing as it is: what happened, in the viewer's words. */
export class LibraryError extends Error {
  readonly code: 'offline' | 'signed-out' | 'not-found' | 'unplayable' | 'other'
  constructor(message: string, code: LibraryError['code'] = 'other') {
    super(message)
    this.name = 'LibraryError'
    this.code = code
  }
}
