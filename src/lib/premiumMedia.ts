/**
 * Premium in the app, starting without Real-Debrid's media info.
 *
 * Which codecs a file has and which audio track is in which language decide
 * how it plays: as it is, or with its Dolby/DTS sound converted by the app.
 * Real-Debrid says, but it takes 1.9-2.4 s for every file (measured
 * 2026-11-28), and a start used to wait for it before the app even opened
 * the file. So the app asks for the link alone (`mediaWait: 0` — the
 * backend answers the moment the link is ready, `mediaPending`), opens the
 * file through its relay at once, and reads the tracks from the file's own
 * header (lib/mediaHeader) in the first bytes it loads — bytes the film
 * needs regardless. Real-Debrid's answer is asked for alongside
 * (GET /debrid/media/:downloadId) and taken when it comes first: an MP4
 * with its index at the end, a file the header reader doesn't know.
 *
 * Only where the app's relay can be told a file's tracks after opening it
 * (LocalStreamProvider.canConfigure — the Linux app), and where Android's
 * own player plays (lib/nativePlayer), which reads them from the file as it
 * opens it. Elsewhere every answer carries its media info, as before.
 */

import { fetchDebridMedia, type DebridMediaStreams, type DebridMediaSummary, type DebridReadyPlayback } from './debridApi'
import { localStreamProvider } from './localStream'
import { readMediaHeader, type RangeRead } from './mediaHeader'
import { nativePlayer } from './nativePlayer'
import { canDecodeVideoCodec, detectBrowserVideoSupport } from './releasePlayback'

/** Past this, the file starts with its tracks unknown (tried as it is, then converted) — as when Real-Debrid's answer was slow. */
export const PENDING_MEDIA_BUDGET_MS = 6000

/** Whether this app reads a file's tracks itself, so a start needn't wait for Real-Debrid's media info. */
export function readsTracksItself(): boolean {
  return !!nativePlayer() || !!localStreamProvider()?.canConfigure
}

/** What to ask POST /debrid/play and /warm for: the link alone, where the app reads the tracks itself. */
export function mediaWaitOption(): { mediaWait?: 0 } {
  return readsTracksItself() ? { mediaWait: 0 } : {}
}

/** Range reads of a file through the app's relay (same origin, from memory). */
export function relayRangeRead(fileUrl: string, signal?: AbortSignal): RangeRead {
  return async (start, end) => {
    const res = await fetch(fileUrl, { headers: { Range: `bytes=${start}-${end - 1}` }, signal })
    if (!res.ok) throw new Error(`relay answered ${res.status}`)
    return new Uint8Array(await res.arrayBuffer())
  }
}

/** The tracks, and where they came from. */
type Tracks = { from: 'rd'; streams: DebridMediaStreams } | { from: 'header'; media: DebridMediaSummary }

export interface ResolveMediaOptions {
  /** The file, through the app's relay: where its header is read. Null: Real-Debrid's answer only. */
  fileUrl: string | null
  token?: string
  signal?: AbortSignal
  /** Real-Debrid's answer — tests stand in for it. */
  fetchMedia?: (downloadId: string, token?: string, signal?: AbortSignal) => Promise<DebridMediaStreams | null>
  /** The header — tests stand in for it. */
  readHeader?: typeof readMediaHeader
  budgetMs?: number
}

/**
 * `playback` with its media info: from the file's header or Real-Debrid,
 * whichever comes first. The header leaves Real-Debrid's own conversion
 * (`hls`) out, so when it says this device can't decode the picture — the
 * one case that conversion is for — Real-Debrid's answer is waited for too.
 * Past the budget, the tracks stay unknown. Never throws.
 */
export async function resolvePendingMedia(playback: DebridReadyPlayback, opts: ResolveMediaOptions): Promise<DebridReadyPlayback> {
  if (!playback.mediaPending) return playback
  const settled = (streams: Partial<DebridMediaStreams> | null): DebridReadyPlayback => ({
    ...playback,
    ...(streams ?? {}),
    mediaPending: false,
  })
  const fetchMedia = opts.fetchMedia ?? fetchDebridMedia
  const readHeader = opts.readHeader ?? readMediaHeader
  const fromRd: Promise<DebridMediaStreams | null> = playback.downloadId
    ? fetchMedia(playback.downloadId, opts.token, opts.signal).catch(() => null)
    : Promise.resolve(null)
  const fromHeader = opts.fileUrl
    ? readHeader(relayRangeRead(opts.fileUrl, opts.signal), playback.fileSize).catch(() => null)
    : Promise.resolve(null)
  /** Real-Debrid's answer, when it has the tracks. */
  const rdTracks: Promise<Tracks | null> = fromRd.then((streams) => (streams?.media ? { from: 'rd', streams } : null))
  const headerTracks: Promise<Tracks | null> = fromHeader.then((media) => (media ? { from: 'header', media } : null))

  let timer: ReturnType<typeof setTimeout> | undefined
  const outOfTime = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), opts.budgetMs ?? PENDING_MEDIA_BUDGET_MS)
  })
  try {
    // Whichever has the tracks first; null only when both came back without
    const first = await Promise.race([
      outOfTime,
      headerTracks.then((h) => h ?? rdTracks),
      rdTracks.then((rd) => rd ?? headerTracks),
    ])
    if (first === 'late') return settled(null)
    if (first === null) {
      // No tracks anywhere — Real-Debrid's own conversion may still be on offer
      const rd = await fromRd
      return settled(rd ? { hls: rd.hls, ...(rd.hlsAudio ? { hlsAudio: rd.hlsAudio } : {}) } : null)
    }
    if (first.from === 'rd') return settled(first.streams)
    // The header's: the tracks, but not Real-Debrid's conversion
    const codec = first.media.videoCodec
    if (codec && !canDecodeVideoCodec(codec, detectBrowserVideoSupport())) {
      // The picture needs Real-Debrid's conversion: wait for its links (what's left of the budget)
      const rd = await Promise.race([rdTracks, outOfTime])
      if (rd && rd !== 'late' && rd.from === 'rd') return settled(rd.streams)
    }
    return settled({ media: first.media })
  } finally {
    clearTimeout(timer)
  }
}
