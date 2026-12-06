/**
 * Playing Premium in the device's own video player — the TV app only.
 *
 * On a TV the web view can't keep up with a film: it draws every frame
 * through the GPU, and Dolby/DTS sound is converted on the TV's CPU. The TV
 * app registers Android's own player here (app/src/native/nativePlayer.ts →
 * PlayerActivity: ExoPlayer, with FFmpeg's decoder for the sounds the TV has
 * none for), and the Premium player hands it the file instead of playing it
 * in the page (components/player/NativePlayback) — through the app's relay,
 * opened on the title's page ahead of Play (lib/premiumPreroll), so it
 * starts from memory. Nothing registers on the website, a phone, a tablet
 * or a computer: they play in StreamVault's own player (DebridVideo), with
 * its settings, subtitles and release picker — the user wants that one
 * there (2026-11-29).
 *
 * So where it's registered, every sound plays as it is (appConvertsAudio)
 * and the pictures that play are the chip's (detectBrowserVideoSupport).
 */

import type { BrowserVideoSupport } from './releasePlayback'
import type { SkipSegments } from './skipSegments'
import type { SubtitleTrack } from './subtitles'

/** One copy of the film in the TV player's Quality menu. */
export interface NativeSource {
  id: string
  /** "1080p", "4K" */
  label: string
  /** "HDR", "DV", "IMAX"... */
  tags?: string[]
  /** "2.4 GB" */
  size?: string
}

/** One episode in the TV player's Episodes menu. */
export interface NativeEpisode {
  season: number
  episode: number
  name: string
  /** Minutes; 0 when unknown. */
  runtime: number
}

export interface NativePlayRequest {
  /** The file's links, best first (the app's relay, the nearest Real-Debrid server, then the one it gave). */
  urls: string[]
  /** Real-Debrid's conversion (HLS, H.264 + AAC): for when the file's audio can't play. */
  convertedUrl: string | null
  title: string
  /** The line under the title: "S1 · E4". */
  subtitle?: string
  /** Seconds to start at. */
  startS?: number
  /** The audio track's language to prefer (ISO 639-1). */
  audioLang?: string
  /** The subtitles on screen, as WebVTT. */
  subtitlesVtt?: string
  subtitlesLang?: string
  /** There's an episode after this one: the player offers it (the answer comes back `ended`). */
  hasNext?: boolean
  /** What the next one is: "S1 · E5". */
  nextLabel?: string
  /** What this is about — the paused film's "You're watching" screen. */
  overview?: string
  /** The other copies of the film (Quality), and which one plays. */
  sources?: NativeSource[]
  activeSource?: string
  /** The season's episodes (Episodes), and which one this is. */
  episodes?: NativeEpisode[]
  season?: number
  episode?: number
  /** Skip Intro / Skip Recap, and when the credits start. */
  segments?: SkipSegments
}

export interface NativePlayResult {
  positionS: number
  durationS: number
  ended: boolean
  /** It couldn't play — "stopped: …" when it did for a while first. */
  error?: string
  /** The viewer picked another copy in Quality: it starts where the film was. */
  switchTo?: string
  /** The viewer picked an episode in Episodes. */
  playSeason?: number
  playEpisode?: number
}

export interface NativePlayer {
  /** Which pictures the device decodes; unknown: what the web view says. */
  support?: BrowserVideoSupport
  play(request: NativePlayRequest): Promise<NativePlayResult>
}

let current: NativePlayer | null = null

/** Called by the TV app at startup. */
export function setNativePlayer(player: NativePlayer | null): void {
  current = player
}

export function nativePlayer(): NativePlayer | null {
  return current
}

function vttTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000))
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`
}

function escapeVtt(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Subtitle cues as a WebVTT file, shifted by `delay` seconds (positive: later). */
export function toWebVtt(track: SubtitleTrack, delay = 0): string {
  const blocks = track.cues
    .filter((cue) => cue.end + delay > 0)
    .map((cue) => {
      const text = cue.lines.map((line) => line.map((seg) => (seg.italic ? `<i>${escapeVtt(seg.text)}</i>` : escapeVtt(seg.text))).join('')).join('\n')
      return `${vttTime(cue.start + delay)} --> ${vttTime(cue.end + delay)}${cue.top ? ' line:10%' : ''}\n${text}`
    })
  return `WEBVTT\n\n${blocks.join('\n\n')}\n`
}
