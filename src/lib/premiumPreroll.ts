/**
 * Premium in the app, playing the moment Play is pressed.
 *
 * By the time the viewer presses Play, the release is usually ready on
 * Real-Debrid already (lib/premiumWarm). The wait left is the video
 * itself. The player opens the file with requests in a row to Real-Debrid's
 * server: the start, the index, then the picture at the resume point. Each
 * takes ~0.4 s from a nearby server and seconds from a far one, and a few
 * seconds have to load before the first frame. This module does that work
 * while the viewer is still on the title's page, so Play plays from memory,
 * the way Netflix starts.
 *
 * The file is opened through the app's own server ahead of time
 * (lib/localStream). That server loads only the film's start until Play
 * (`preroll`), and the player then takes the stream over. A hidden, muted
 * element reads the file through it the way the player will, so exactly
 * what the player asks for first is in memory: the start, the index, the
 * resume point. For a file whose audio the app converts, the conversion
 * itself starts here and its first seconds are kept for the player.
 *
 * Measured against a stand-in for Real-Debrid's servers (0.4 s an answer),
 * Play to the first frame: 60-120 ms preloaded, from 0.6 s (from the top)
 * and 2.3 s (a converted film resumed) without.
 *
 * App only. The website can't do this: Chromium doesn't share what one
 * element loaded with another for these links (measured 2026-11-28), and
 * a page can't read Real-Debrid's bytes itself (no CORS).
 *
 * The preload is only for the title the viewer is looking at: one title at
 * a time (the latest), for a few minutes. It never runs on Data Saver or a
 * cellular connection, or in the TV app (Android's own player plays there).
 * Real-Debrid's own conversion (HLS) is never loaded ahead: its converter
 * runs once per request.
 */

import type { DebridReadyPlayback } from './debridApi'
import { knownEdge, nearestDirectUrl, nearestEdge, type EdgeChoice } from './debridHost'
import { ConvertedPrefetch, localStreamProvider, openAppStream, type LocalStream } from './localStream'
import { nativePlayer } from './nativePlayer'
import { detectBrowserVideoSupport, planPlaybackModes } from './releasePlayback'

/**
 * A preload not played by then is let go: the viewer has moved on. As long
 * as the app's head start for a title lasts (app/src/lib/premiumHeadStart),
 * so a title page opened again meanwhile still finds it.
 */
export const PREROLL_TTL_MS = 8 * 60_000
/** How long the choice of Real-Debrid server may wait for its measurement (lib/debridHost) — it's usually in already. */
const EDGE_WAIT_MS = 1500
/** The app's converted stream is loaded this many seconds of the film ahead — at the file's own bitrate, within these bounds. */
const CONVERTED_PRELOAD_S = 15
const CONVERTED_MIN_BYTES = 4 * 1024 * 1024
const CONVERTED_MAX_BYTES = 32 * 1024 * 1024

interface Preroll {
  key: string
  /** Where the film starts, in seconds (a resume point), 0 from the top. */
  at: number
  /** Set up: what the player takes (the link, the app's stream, the converted start) is decided. */
  ready: boolean
  disposed: boolean
  taken: boolean
  /** The nearest server's link it loads from — the player plays the same one. Null: the link as Real-Debrid gave it. */
  nearUrl: string | null
  app: LocalStream | null
  converted: ConvertedPrefetch | null
  /** The hidden element loading the file's start. */
  helper: HTMLMediaElement | null
  timer: ReturnType<typeof setTimeout> | null
}

let current: Preroll | null = null

/** Which file of which release, with which audio track: a preroll serves only that playback. */
function prerollKey(playback: DebridReadyPlayback): string {
  return `${playback.directUrl}|${playback.media?.selectedAudio ?? ''}`
}

interface ConnectionHint {
  saveData?: boolean
  type?: string
}

/**
 * Whether loading ahead is welcome here: in the app (its own server holds
 * what's loaded), not on Data Saver or a cellular connection (the viewer may
 * never press Play), and not where Android's own player plays (the TV app).
 */
export function mayPreroll(): boolean {
  if (typeof document === 'undefined' || typeof navigator === 'undefined') return false
  if (!localStreamProvider() || nativePlayer()) return false
  const connection = (navigator as Navigator & { connection?: ConnectionHint }).connection
  return !connection?.saveData && connection?.type !== 'cellular'
}

/**
 * Load the start of `playback` — the release Play would start, ready on
 * Real-Debrid — from `startAt` (a resume point) or the top, so Play starts
 * from memory. Replaces any other title's preload. Never throws.
 */
export function prerollPremium(playback: DebridReadyPlayback, { startAt }: { startAt?: number | null } = {}): void {
  try {
    if (!mayPreroll()) return
    const key = prerollKey(playback)
    if (current && current.key === key && !current.disposed) return
    dispose(current)
    const entry: Preroll = {
      key,
      at: startAt && startAt > 0 ? startAt : 0,
      ready: false,
      disposed: false,
      taken: false,
      nearUrl: null,
      app: null,
      converted: null,
      helper: null,
      timer: null,
    }
    entry.timer = setTimeout(() => {
      if (current === entry) current = null
      dispose(entry)
    }, PREROLL_TTL_MS)
    current = entry
    void begin(entry, playback)
  } catch {
    // Loading ahead is a nicety: the player loads the file itself
  }
}

async function begin(entry: Preroll, playback: DebridReadyPlayback): Promise<void> {
  try {
    const known = knownEdge()
    const edge: EdgeChoice | undefined = known !== undefined ? known : await settleWithin(nearestEdge(), EDGE_WAIT_MS)
    if (entry.disposed) return
    const nearUrl = nearestDirectUrl(playback, edge ?? undefined)
    const app = await openAppStream(playback, nearUrl, { preroll: true }).catch(() => null)
    if (entry.disposed) {
      app?.close()
      return
    }
    // The app couldn't open it: the player asks the app itself, as ever
    if (!app) return dropIfCurrent(entry)
    entry.nearUrl = nearUrl
    entry.app = app

    // What the player will play first, worked out as the player does (DebridVideo)
    const first = planPlaybackModes(playback, detectBrowserVideoSupport(), nearUrl, app)[0]
    if (first?.kind === 'direct' && first.viaApp) {
      entry.helper = createHelper(entry, first.url, 'audio')
    } else if (first?.kind === 'local') {
      entry.converted = new ConvertedPrefetch(first.url, entry.at, convertedPreloadBytes(playback))
    } else if (first?.kind === 'hls') {
      // Only its player is fetched ahead: Real-Debrid's converter starts afresh with every request
      void import('hls.js').catch(() => {})
    }
    entry.ready = true
  } catch {
    dropIfCurrent(entry)
  }
}

/** The app's converted stream, loaded ahead: CONVERTED_PRELOAD_S of the film. */
function convertedPreloadBytes(playback: DebridReadyPlayback): number {
  const duration = playback.media?.duration ?? 0
  const perSecond = playback.fileSize > 0 && duration > 0 ? playback.fileSize / duration : 0
  return Math.min(CONVERTED_MAX_BYTES, Math.max(CONVERTED_MIN_BYTES, Math.round(perSecond * CONVERTED_PRELOAD_S)))
}

/**
 * A hidden, muted element reading the file through the app, held at the
 * start point: the app's server loads what it asks for, as it will for the
 * player. An `<audio>` asks for the same bytes without taking one of the
 * device's few video decoders. A file whose audio this browser can't decode
 * makes it give up, so a `<video>` takes over (as in lib/readAhead).
 */
function createHelper(entry: Preroll, url: string, kind: 'audio' | 'video'): HTMLMediaElement {
  const el = document.createElement(kind)
  el.muted = true
  el.preload = 'auto'
  if (el instanceof HTMLVideoElement) el.playsInline = true
  if (entry.at > 0) {
    el.addEventListener(
      'loadedmetadata',
      () => {
        if (entry.helper === el) el.currentTime = entry.at
      },
      { once: true }
    )
  }
  el.addEventListener(
    'error',
    () => {
      if (entry.helper !== el || entry.disposed) return
      release(el)
      entry.helper = kind === 'audio' ? createHelper(entry, url, 'video') : null
    },
    { once: true }
  )
  el.src = url
  return el
}

function release(el: HTMLMediaElement): void {
  el.removeAttribute('src')
  el.load()
}

/** Let go of a preload: the hidden element, and — unless the player took them over — the app's stream and conversion. */
function dispose(entry: Preroll | null): void {
  if (!entry || entry.disposed) return
  entry.disposed = true
  if (entry.timer) clearTimeout(entry.timer)
  entry.timer = null
  if (entry.helper) release(entry.helper)
  entry.helper = null
  if (!entry.taken) {
    entry.app?.close()
    entry.converted?.dispose()
  }
  entry.app = null
  entry.converted = null
}

function dropIfCurrent(entry: Preroll): void {
  if (current === entry) current = null
  dispose(entry)
}

/** What the player takes over from a preload (see peekPreroll). */
export interface TakenPreroll {
  /** The Real-Debrid link the app's stream reads from: the player's own, should the app let it down. */
  nearUrl: string | null
  /** The file, opened through the app — the player's from now on (it closes it). */
  app: LocalStream | null
  /** The app's converted stream, started at the start point — the player's from now on (it disposes of it). */
  converted: ConvertedPrefetch | null
}

/** The preload set up for `playback` and not yet taken, if there is one. */
function prerollFor(playback: DebridReadyPlayback): Preroll | null {
  const entry = current
  return entry && !entry.disposed && !entry.taken && entry.ready && entry.key === prerollKey(playback) ? entry : null
}

/**
 * What was loaded ahead for `playback`, if anything — for the player to
 * start with (the same link, the app's stream). Only a look: the player
 * takes charge of it with `claimPreroll` once it's on screen.
 */
export function peekPreroll(playback: DebridReadyPlayback): TakenPreroll | null {
  const entry = prerollFor(playback)
  return entry ? { nearUrl: entry.nearUrl, app: entry.app, converted: entry.converted } : null
}

/**
 * The player is playing `playback` from its preload: the app stream and the
 * converted start are the player's from now on (it closes them), and the
 * app loads ahead as far as for any film. The hidden element lets go: the
 * app's server holds what it loaded. False when the preload has gone
 * meanwhile (and with it what `peekPreroll` gave): the player starts afresh.
 */
export function claimPreroll(playback: DebridReadyPlayback): boolean {
  const entry = prerollFor(playback)
  if (!entry) return false
  entry.taken = true
  entry.app?.play?.()
  dropIfCurrent(entry)
  return true
}

/**
 * The player is starting `playback` without a preload: one still being set
 * up for it is dropped, so the file isn't opened twice.
 */
export function dropPreroll(playback: DebridReadyPlayback): void {
  const entry = current
  if (entry && !entry.taken && entry.key === prerollKey(playback)) dropIfCurrent(entry)
}

/** Whether a preload is set up (and not yet taken) for `playback`. */
export function hasPreroll(playback: DebridReadyPlayback): boolean {
  return !!prerollFor(playback)
}

/** Drop any preload — tests. */
export function resetPrerollForTests(): void {
  dispose(current)
  current = null
}

/** `promise`'s value if it settles within `ms`, else undefined. Never rejects. */
function settleWithin<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(undefined)
      }
    )
  })
}
