/**
 * Playing a Real-Debrid file through the StreamVault app (app/) — what makes
 * Premium in the app play like Sol, where the website can't.
 *
 * Real-Debrid's download servers send no CORS headers, so a web page can't
 * read a file's bytes: only hand its address to a <video>, which keeps ~10 s
 * loaded and stalls whenever the server goes quiet, and can't play the
 * Dolby/DTS audio most WEB-DLs carry (no browser decodes it). The app's own
 * process isn't a web page. It runs a small server on the device
 * (app/electron/rdStream.cjs on Linux, RdStreamServer.java on Android) that:
 *
 *   - relays the file (`fileUrl`): range requests answered from memory,
 *     the film loaded minutes ahead over several connections, and a
 *     connection that goes quiet dropped and asked again;
 *   - converts it (`convertUrl`): the audio turned into AAC by ffmpeg, the
 *     video copied as it is — so a Dolby file plays at its own quality,
 *     instead of through Real-Debrid's live conversion of the whole film.
 *
 * The app registers itself here (setLocalStreamProvider); on the website
 * there's no provider and nothing changes.
 */

import type { DebridMediaSummary, DebridReadyPlayback } from './debridApi'
import { nativePlayer } from './nativePlayer'

export interface LocalStream {
  /** The file through the app: range requests, loaded minutes ahead. */
  fileUrl: string
  /** The file with its audio converted to AAC and the video copied — `?t=<seconds>` starts it there. Null when the app can't convert. */
  convertUrl: string | null
  /** A file opened ahead of Play (`preroll`) is being played: the app loads it ahead in full from now on. */
  play?(): void
  /** What a file opened before its tracks were known holds (lib/premiumMedia) — where the app can be told. */
  configure?(media: LocalStreamMedia): void
  /** Done with the file: the app lets go of what it loaded. */
  close(): void
}

/** A file's tracks, as the app's server needs them: what it converts, and how far ahead it loads. */
export interface LocalStreamMedia {
  duration: number | null
  audioIndex: number
  videoCodec: string | null
}

export interface LocalStreamRequest {
  /** The file's links, best first (the nearest server's, then the one Real-Debrid gave). */
  urls: string[]
  size: number
  /** Seconds, when Real-Debrid said. */
  duration: number | null
  /** The audio track to convert, by its place among the file's audio tracks. */
  audioIndex: number
  /** Real-Debrid's name for the video codec ("h264", "hevc", ...), when known. */
  videoCodec: string | null
  /**
   * Opened ahead of Play (lib/premiumPreroll): the app loads only the film's
   * start until `play()` — the viewer may never press Play.
   */
  preroll?: boolean
}

export interface LocalStreamProvider {
  /** The app can convert Dolby/DTS audio (it has ffmpeg) — not just relay the file. */
  readonly canConvert: boolean
  /**
   * A file can be opened before its tracks are known and told them after
   * (`LocalStream.configure`) — so a start needn't wait for Real-Debrid's
   * media info (lib/premiumMedia). The Linux app; not Android's (yet).
   */
  readonly canConfigure?: boolean
  open(request: LocalStreamRequest): Promise<LocalStream | null>
}

/** The audio track and codecs of `media`, as the app's server takes them. */
export function localStreamMedia(media: DebridMediaSummary | null): LocalStreamMedia {
  return {
    duration: media?.duration ?? null,
    audioIndex: media ? Math.max(0, media.audioTracks.findIndex((t) => t.id === media.selectedAudio)) : 0,
    videoCodec: media?.videoCodec ?? null,
  }
}

/**
 * Whether the app this runs in plays Dolby/DTS audio itself (false on the
 * website): it converts it (Linux, Windows), or Android's own player decodes
 * it (lib/nativePlayer) — either way the audio track of the viewer's language.
 */
export function appConvertsAudio(): boolean {
  if (nativePlayer()) return true
  return !!provider?.canConvert && canFeedConverted(null)
}

let provider: LocalStreamProvider | null = null

/** Called by the app at startup; the website never does. */
export function setLocalStreamProvider(next: LocalStreamProvider | null): void {
  provider = next
}

export function localStreamProvider(): LocalStreamProvider | null {
  return provider
}

/**
 * Open a ready Real-Debrid file through the app: its nearest server's link
 * first (`nearUrl`), then the one Real-Debrid gave. Null on the website.
 * The conversion is left out where this browser can't take what it makes.
 */
export async function openAppStream(
  playback: DebridReadyPlayback,
  nearUrl: string | null,
  { preroll = false }: { preroll?: boolean } = {}
): Promise<LocalStream | null> {
  const app = provider
  if (!app) return null
  const { duration, audioIndex, videoCodec } = localStreamMedia(playback.media)
  const stream = await app.open({
    urls: [...new Set([nearUrl, playback.directUrl].filter((u): u is string => !!u))],
    size: playback.fileSize,
    duration,
    audioIndex,
    videoCodec,
    ...(preroll ? { preroll: true } : {}),
  })
  return stream && stream.convertUrl && !canFeedConverted(videoCodec) ? { ...stream, convertUrl: null } : stream
}

// ---------------------------------------------------------------------------
// The converted stream, fed to the <video> through Media Source Extensions
// ---------------------------------------------------------------------------

/** Loaded ahead of the playhead before the feed waits (the app goes on loading the file meanwhile). */
const MAX_AHEAD_S = 90
/** Kept behind the playhead, for a jump back; older is let go as the film plays. */
const KEEP_BEHIND_S = 30
/**
 * The browser holds only so much of a Media Source stream: Chrome refuses
 * more past ~150 MB of video on a computer (measured 2026-11-29: a 20 Mbit/s
 * film, refused at 155 MB, 64 s in) and less on a low-end phone. The feed
 * used to load 90 s ahead whatever the bitrate, and three refusals in a row
 * gave up the app's conversion — a Dolby film then went to Real-Debrid's
 * conversion of the whole film, minutes before it played. So the stretch
 * ahead and behind is sized in bytes too, from the stream's own bitrate.
 */
const MAX_AHEAD_BYTES = 64 * 1024 * 1024
const MAX_BEHIND_BYTES = 24 * 1024 * 1024
/** After a refusal anyway (a smaller cap than ours), the stretch ahead is cut to this share of what was loaded — never below MIN_AHEAD_BYTES. */
const REFUSED_SHARE = 0.6
const MIN_AHEAD_BYTES = 8 * 1024 * 1024
/** At least this much ahead, however heavy the film: less, and the feed would wait on every fragment. */
const MIN_AHEAD_S = 8
/** The film's bitrate is read once this much of it is in (before that, the time limits alone). */
const RATE_AFTER_S = 4
/** How often a waiting feed looks whether the playhead has moved on. */
const WAIT_STEP_MS = 500
/**
 * A jump past what's loaded restarts the app's conversion there once the
 * jumps stop for this long: six presses of → used to be six ffmpeg restarts
 * in 0.6 s, each one seeking in the file afresh (spinners of 1-13 s).
 */
export const SEEK_SETTLE_MS = 250
/**
 * A restart begins at the keyframe at or before the spot jumped to (the
 * video is copied, never re-encoded), and the browser then decodes every
 * frame from there to the spot before it shows one: up to 10 s of film in a
 * Blu-ray encode, 2-3 s of a 4.6 s far jump in the desktop app (measured
 * 2026-12-07). A far jump (`exact: false` — the seek bar, a number key)
 * lands on that keyframe instead when it's at most this far before the spot:
 * the picture is there at once. A press of ← → stays exact.
 */
const SNAP_MAX_S = 12

/** Codec strings for the source buffer: the app always sends AAC audio, and the video as the file has it. */
function mimeFor(videoCodec: string | null): string {
  const video = videoCodec && /^(hevc|h265)$/i.test(videoCodec) ? 'hvc1.1.6.L150.B0' : 'avc1.640029'
  return `video/mp4; codecs="${video},mp4a.40.2"`
}

/** Whether this browser can play the converted stream of a file with this video codec. */
export function canFeedConverted(videoCodec: string | null): boolean {
  try {
    return typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported(mimeFor(videoCodec))
  } catch {
    return false
  }
}

function withStart(url: string, at: number): string {
  return `${url}${url.includes('?') ? '&' : '?'}t=${startSecond(at)}`
}

/** The whole second a converted stream is asked to start at. */
function startSecond(at: number): number {
  return Math.max(0, Math.floor(at))
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError'
}

/** One read of a converted stream. */
interface ConvertedRead {
  done: boolean
  value?: Uint8Array
}

/** A converted stream being read: where it starts in the film, and its bytes. */
interface ConvertedBody {
  /** Seconds into the film (`X-Start-Time`), null when the app didn't say. */
  startTime: number | null
  read(): Promise<ConvertedRead>
  cancel(): void
}

/**
 * The start of the app's converted stream, loaded ahead of Play
 * (lib/premiumPreroll): asked for at `at`, read up to `limitBytes` and then
 * left waiting — the app's ffmpeg waits with it — until the player takes it
 * over (`take`) and plays what's loaded at once, the rest following on the
 * same request.
 */
export class ConvertedPrefetch {
  readonly at: number
  private readonly ctrl = new AbortController()
  private readonly opened: Promise<ReadableStreamDefaultReader<Uint8Array> | null>
  private chunks: Uint8Array[] = []
  private bytes = 0
  private startTime: number | null = null
  /** The loading run, until it has `limitBytes` (or the stream ends, fails or is taken). */
  private filling: Promise<void> | null = null
  private ended = false
  private failure: unknown = null
  private taken = false

  constructor(
    url: string,
    at: number,
    private readonly limitBytes: number
  ) {
    this.at = startSecond(at)
    this.opened = this.open(withStart(url, this.at))
  }

  /** Bytes loaded so far — tests. */
  get loaded(): number {
    return this.bytes
  }

  /**
   * The stream, for the player: what's loaded first, then the rest as it
   * comes. Null when it couldn't be had (the player asks afresh). Once only.
   */
  async take(): Promise<ConvertedBody | null> {
    if (this.taken) return null
    this.taken = true
    const reader = await this.opened
    if (!reader || this.ctrl.signal.aborted) return null
    return {
      startTime: this.startTime,
      read: async () => {
        // A read still under way lands in `chunks` first
        if (this.chunks.length === 0 && this.filling) await this.filling
        const next = this.chunks.shift()
        if (next) return { done: false, value: next }
        if (this.failure) throw this.failure
        if (this.ended) return { done: true, value: undefined }
        return reader.read()
      },
      cancel: () => this.dispose(),
    }
  }

  /** Not wanted any more: the app's conversion stops. */
  dispose(): void {
    this.taken = true
    this.chunks = []
    this.ctrl.abort()
  }

  private async open(url: string): Promise<ReadableStreamDefaultReader<Uint8Array> | null> {
    try {
      const res = await fetch(url, { signal: this.ctrl.signal, cache: 'no-store' })
      if (!res.ok || !res.body) throw new Error(`the app answered ${res.status}`)
      const startTime = Number(res.headers.get('X-Start-Time'))
      this.startTime = Number.isFinite(startTime) ? startTime : null
      const reader = res.body.getReader()
      this.filling = this.fill(reader).finally(() => {
        this.filling = null
      })
      return reader
    } catch {
      return null
    }
  }

  private async fill(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
    try {
      while (!this.taken && this.bytes < this.limitBytes) {
        const { done, value } = await reader.read()
        if (done) {
          this.ended = true
          return
        }
        this.chunks.push(value)
        this.bytes += value.byteLength
      }
    } catch (err) {
      this.failure = err
    }
  }
}

/**
 * Feeds `video` the app's converted stream. The stream carries the film's
 * own time (each restart says where it begins, `X-Start-Time`), so the
 * element's clock is the film's: a jump within what's loaded is an ordinary
 * seek, and what was loaded before a restart stays usable.
 */
export class ConvertedFeed {
  private readonly ms = new MediaSource()
  private readonly objectUrl: string
  private sb: SourceBuffer | null = null
  private readonly ready: Promise<void>
  private ctrl: AbortController | null = null
  /** Loaded ahead of Play, until the first start takes it (or passes it over). */
  private prefetched: ConvertedPrefetch | null
  /** Bumped by every (re)start: an older feed stops at its next step. */
  private generation = 0
  private destroyed = false
  /** This run's bytes appended and where its film time began — the stream's bitrate, for sizing in bytes. */
  private runBytes = 0
  private runFrom = 0
  /** The most to load ahead, in bytes: MAX_AHEAD_BYTES until the browser refuses sooner. */
  private aheadCap = MAX_AHEAD_BYTES
  /** Where the latest (re)start begins, in seconds of the film. */
  private runAt = -1
  /** A restart waiting for the jumps to stop (SEEK_SETTLE_MS). */
  private restartTimer: ReturnType<typeof setTimeout> | null = null
  /** The jump waiting to restart was a far one: it may land on the keyframe the restart begins at (SNAP_MAX_S). */
  private snapNext = false

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly opts: {
      url: string
      /** The film's length in seconds (0 when unknown). */
      duration: number
      videoCodec: string | null
      /** The stream can't be played (the app refused it, or the browser can't decode it). */
      onFatal: (reason: string) => void
      /** Its start, loaded ahead of Play (lib/premiumPreroll) — used when the first start is at the same spot. */
      prefetched?: ConvertedPrefetch | null
    }
  ) {
    this.prefetched = opts.prefetched ?? null
    this.objectUrl = URL.createObjectURL(this.ms)
    this.ready = new Promise((resolve, reject) => {
      this.ms.addEventListener(
        'sourceopen',
        () => {
          try {
            this.sb = this.ms.addSourceBuffer(mimeFor(opts.videoCodec))
            if (opts.duration > 0) this.ms.duration = opts.duration
            resolve()
          } catch (err) {
            reject(err)
          }
        },
        { once: true }
      )
    })
    this.ready.catch(() => {})
    video.addEventListener('seeking', this.onSeeking)
    video.src = this.objectUrl
  }

  /**
   * The playhead moved somewhere this feed isn't loading, however it got
   * there (not only through `seek`): restart there. Left alone, the run kept
   * appending behind the playhead and letting it go again at once, at full
   * CPU, and the film never came.
   */
  private readonly onSeeking = () => {
    if (this.destroyed) return
    const at = this.video.currentTime
    if (this.covers(at) || Math.abs(at - this.runAt) < 1) {
      if (this.covers(at)) this.cancelRestart()
      return
    }
    this.restartSoon()
  }

  /** Stop the run under way now, and start again where the playhead is once the jumps stop. */
  private restartSoon(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer)
    // The old run would only load what's no longer wanted
    this.generation++
    this.ctrl?.abort()
    this.runAt = -1
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      const snap = this.snapNext
      this.snapNext = false
      if (!this.destroyed) void this.start(this.video.currentTime, { snap })
    }, SEEK_SETTLE_MS)
  }

  private cancelRestart(): void {
    if (!this.restartTimer) return
    clearTimeout(this.restartTimer)
    this.restartTimer = null
    // The run was stopped for the jump away: carry on from the end of what's loaded here
    void this.start(this.loadedUntil(), { keepPlayhead: true })
  }

  /** Whether the film is loaded at `time` (seconds). */
  covers(time: number): boolean {
    const { buffered } = this.video
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) <= time + 0.05 && time < buffered.end(i) - 0.25) return true
    }
    return false
  }

  /** Where the loaded stretch the playhead is in ends (the playhead itself when it's in none). */
  loadedUntil(): number {
    const at = this.video.currentTime
    const { buffered } = this.video
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) <= at + 0.05 && at <= buffered.end(i)) return buffered.end(i)
    }
    return at
  }

  /**
   * Jump to `time`: within what's loaded, as is; anywhere else, the app
   * converts from there once the jumps stop — a far jump (`exact: false`)
   * landing on the keyframe the conversion begins at (SNAP_MAX_S).
   */
  seek(time: number, { exact = true }: { exact?: boolean } = {}): void {
    const target = Math.max(0, time)
    this.video.currentTime = target
    if (!this.covers(target)) {
      // The last jump of a run decides (six presses of → are exact, whatever came before)
      this.snapNext = !exact
      this.restartSoon()
    }
  }

  /** Where the stretch just loaded begins, when it begins between `from` (its keyframe) and `at` (the spot asked for). */
  private loadedStartBetween(from: number, at: number): number | null {
    const { buffered } = this.video
    for (let i = 0; i < buffered.length; i++) {
      const start = buffered.start(i)
      if (start >= from - 0.5 && start < at && buffered.end(i) > start + 0.5) return start
    }
    return null
  }

  /**
   * (Re)start the stream at `at` seconds into the film — the playhead moved
   * there too, unless `keepPlayhead` (loading on from the end of what's in).
   * `snap`: a far jump, which may land where the stream begins (SNAP_MAX_S).
   */
  async start(at: number, { keepPlayhead = false, snap = false } = {}): Promise<void> {
    const generation = ++this.generation
    this.ctrl?.abort()
    this.runAt = at
    const ctrl = (this.ctrl = new AbortController())
    const live = () => generation === this.generation && !this.destroyed
    // Loaded ahead of Play: only the first start can use it, and only at the same spot
    const prefetched = this.prefetched
    this.prefetched = null
    /** Reading the stream loaded ahead of Play — it may have gone stale while it waited. */
    let fromPrefetch = false
    try {
      await this.ready
      if (!live()) {
        prefetched?.dispose()
        return
      }
      if (!keepPlayhead && at > 0 && Math.abs(this.video.currentTime - at) > 0.5) this.video.currentTime = at
      let body = prefetched && prefetched.at === startSecond(at) ? await prefetched.take() : null
      fromPrefetch = !!body
      if (!body) {
        prefetched?.dispose()
        body = await this.request(at, ctrl.signal)
      }
      const reader = body
      ctrl.signal.addEventListener('abort', () => reader.cancel(), { once: true })
      const { startTime } = reader
      if (!live()) {
        reader.cancel()
        return
      }
      await this.idle()
      const sb = this.sourceBuffer()
      // A new stream: drop whatever of the last one was half-read, and place it at the film's time.
      if (this.ms.readyState === 'open') sb.abort()
      sb.timestampOffset = startTime !== null && Number.isFinite(startTime) && startTime >= 0 ? startTime : at
      this.runBytes = 0
      this.runFrom = sb.timestampOffset
      // A far jump lands on the keyframe this stream begins at, once its first frames are in (SNAP_MAX_S)
      let snapping = snap && !keepPlayhead && startTime !== null && startTime < at - 0.25 && at - startTime <= SNAP_MAX_S
      for (;;) {
        while (live() && this.loadedUntil() - this.video.currentTime > this.aheadLimit()) await sleep(WAIT_STEP_MS)
        const { done, value } = await reader.read()
        if (!live()) {
          reader.cancel()
          return
        }
        if (done) break
        if (value) {
          await this.dropBehind()
          await this.append(value, live)
          this.runBytes += value.byteLength
          if (snapping && startTime !== null) {
            const from = this.loadedStartBetween(startTime, at)
            if (from !== null) {
              snapping = false
              // Moved by the feed itself: not a jump to restart for (onSeeking)
              this.runAt = from
              if (Math.abs(this.video.currentTime - at) < 0.5) this.video.currentTime = from + 0.001
            } else if (this.runBytes > 4 * 1024 * 1024) snapping = false
          }
        }
      }
      // The end of the film: without this the element waits for more at the last frame.
      if (live() && this.ms.readyState === 'open') {
        await this.idle()
        this.ms.endOfStream()
      }
    } catch (err) {
      if (!live() || isAbort(err)) return
      // The stream loaded ahead of Play broke off (it waited while the viewer read the page): ask afresh, from here
      if (fromPrefetch) {
        void this.start(this.video.currentTime)
        return
      }
      this.opts.onFatal(err instanceof Error ? err.message : String(err))
    }
  }

  destroy(): void {
    this.destroyed = true
    if (this.restartTimer) clearTimeout(this.restartTimer)
    this.restartTimer = null
    this.video.removeEventListener('seeking', this.onSeeking)
    this.generation++
    this.ctrl?.abort()
    this.prefetched?.dispose()
    this.prefetched = null
    URL.revokeObjectURL(this.objectUrl)
  }

  /** The converted stream from `at`, asked of the app afresh. */
  private async request(at: number, signal: AbortSignal): Promise<ConvertedBody> {
    const res = await fetch(withStart(this.opts.url, at), { signal, cache: 'no-store' })
    if (!res.ok || !res.body) throw new Error(`the app answered ${res.status}`)
    const startTime = Number(res.headers.get('X-Start-Time'))
    const reader = res.body.getReader()
    return {
      startTime: Number.isFinite(startTime) ? startTime : null,
      read: () => reader.read(),
      cancel: () => void reader.cancel().catch(() => {}),
    }
  }

  private sourceBuffer(): SourceBuffer {
    if (!this.sb) throw new Error('no source buffer')
    return this.sb
  }

  private idle(): Promise<void> {
    const sb = this.sourceBuffer()
    if (!sb.updating) return Promise.resolve()
    return new Promise((resolve) => sb.addEventListener('updateend', () => resolve(), { once: true }))
  }

  /** The stream's bytes per second of film, once enough of this run is in to tell; null before. */
  private byteRate(): number | null {
    const seconds = this.loadedUntil() - this.runFrom
    return seconds >= RATE_AFTER_S && this.runBytes > 0 ? this.runBytes / seconds : null
  }

  /** How far ahead to load, in seconds: MAX_AHEAD_S, or less where that many seconds would be too many bytes. */
  private aheadLimit(): number {
    const rate = this.byteRate()
    return rate ? Math.max(MIN_AHEAD_S, Math.min(MAX_AHEAD_S, this.aheadCap / rate)) : MAX_AHEAD_S
  }

  /** Let go of what's behind the playhead past KEEP_BEHIND_S (or MAX_BEHIND_BYTES' worth), as the film plays. */
  private async dropBehind(keepS = KEEP_BEHIND_S): Promise<void> {
    const { buffered } = this.video
    if (!buffered.length) return
    const rate = this.byteRate()
    const keep = rate ? Math.min(keepS, MAX_BEHIND_BYTES / rate) : keepS
    const upTo = this.video.currentTime - keep
    // Only when there's a few seconds' worth to let go: each removal is a round of work for the browser
    if (upTo - buffered.start(0) < 5) return
    const sb = this.sourceBuffer()
    await this.idle()
    sb.remove(0, upTo)
    await this.idle()
  }

  /**
   * Append. When the browser says its media memory is full: let go of what's
   * behind, then load less ahead from now on and wait for the film to play
   * some of what's loaded — and append the same bytes again. Never skipped
   * (that would leave a hole the film stops at) and never given up for this.
   */
  private async append(data: Uint8Array, live: () => boolean = () => !this.destroyed): Promise<void> {
    const sb = this.sourceBuffer()
    for (let attempt = 0; ; attempt++) {
      await this.idle()
      try {
        // Reopens a stream that was ended (a jump back after the end).
        sb.appendBuffer(data as BufferSource)
        await this.idle()
        return
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'QuotaExceededError')) throw err
        if (attempt === 0) {
          await this.dropBehind(2)
          continue
        }
        // A smaller cap than ours: load less ahead from now on, and wait for the film to play some of it
        const ahead = this.loadedUntil() - this.video.currentTime
        const rate = this.byteRate()
        if (rate) this.aheadCap = Math.max(MIN_AHEAD_BYTES, Math.min(this.aheadCap, ahead * rate * REFUSED_SHARE))
        const until = Math.max(1, ahead * REFUSED_SHARE)
        console.warn(`Converted stream: the browser holds no more (${Math.round(ahead)} s ahead) — waiting for the film to play some`)
        while (live() && this.loadedUntil() - this.video.currentTime > until) await sleep(WAIT_STEP_MS)
        if (!live()) return
        await this.dropBehind(2)
      }
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
