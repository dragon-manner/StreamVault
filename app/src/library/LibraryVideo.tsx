/**
 * Plays a library item: the file as it is, or the server's conversion of it.
 *
 * It looks after itself. A stream that won't play gives way to the next; a
 * lost connection is waited out and the film goes on where it stopped; and a
 * film that keeps stalling moves to a lighter version, at the same second.
 * Only when nothing is left to try does the viewer hear about it (`onGiveUp`).
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { PlayerControls, type PlayerControlsProps } from '@/components/player/PlayerControls'
import { StallMeter, loadedSpans, reconnectDelayMs, unstickTarget } from '@/lib/streamRecovery'
import { formatBytes } from '@/lib/debridApi'
import { useLibrarySubtitles } from './useLibrarySubtitles'
import { knownSlowKbps, lighterStream, nextStream, startingStream } from './streamChoice'
import type { LibraryPlayback, LibraryStream } from './types'

/** A stall after a jump is the jump's, not the connection's. */
const SETTLE_AFTER_SEEK_MS = 4000
/** Nothing shown by now: this stream isn't going to start. A server converting a film needs most of it. */
const START_TIMEOUT_MS = 45_000
/** Reconnects in a row that brought nothing before another stream is tried. */
const MAX_RECONNECTS = 5
/** Sitting still with the film loaded by the playhead: nudge it on. */
const STUCK_MS = 3000
const REPORT_EVERY_MS = 10_000
/** One stall this long is enough to move to a lighter version: it isn't a hiccup any more. */
const LONG_STALL_MS = 8000

interface Props {
  playback: LibraryPlayback
  startAt: number
  /** Every few seconds, and as it pauses or ends. */
  onPosition: (positionS: number, durationS: number) => void
  onGiveUp: () => void
  onEnded?: () => void
  /** Shown until the first frame. */
  loading: (message: string) => ReactNode
  controls: Omit<PlayerControlsProps, 'video' | 'container' | 'sources' | 'activeSourceId' | 'onSourceChange' | 'subtitles' | 'status' | 'starting'>
}

export function LibraryVideo({ playback, startAt, onPosition, onGiveUp, onEnded, loading, controls }: Props) {
  const { streams } = playback
  const [stream, setStream] = useState<LibraryStream | null>(() =>
    startingStream(streams, playback.nearby ? null : knownSlowKbps((navigator as { connection?: { downlink?: number } }).connection?.downlink))
  )
  /** Counts up to open the same stream again (a reconnect). */
  const [attempt, setAttempt] = useState(0)
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const [starting, setStarting] = useState(true)
  const [status, setStatus] = useState<string | null>(null)
  const subtitles = useLibrarySubtitles(playback.subtitles)

  const at = useRef(startAt)
  const tried = useRef(new Set<string>())
  const reconnects = useRef(0)
  const picked = useRef(false)
  const reported = useRef(false)
  /** The film's length, for the place noted on leaving (the video is gone by then). */
  const length = useRef(0)
  const [meter] = useState(() => new StallMeter())
  const latest = useRef({ onPosition, onGiveUp, onEnded })
  latest.current = { onPosition, onGiveUp, onEnded }

  const report = useCallback(
    (event: 'start' | 'progress' | 'pause' | 'stop') => {
      // Best-effort: a server that doesn't take it still plays the film
      playback.report?.(event, at.current).catch(() => {})
    },
    [playback]
  )

  const change = useCallback(
    (next: LibraryStream, message: string | null) => {
      meter.reset()
      reconnects.current = 0
      setStatus(message)
      setStream(next)
      setAttempt((n) => n + 1)
    },
    [meter]
  )

  /** This stream doesn't play here: the next one, or tell the viewer. */
  const fail = useCallback(
    (failed: LibraryStream, reason: string) => {
      console.warn(`Library: ${failed.id} didn't play (${reason})`)
      tried.current.add(failed.id)
      const next = nextStream(streams, tried.current)
      if (next) change(next, null)
      else latest.current.onGiveUp()
    },
    [streams, change]
  )

  // Open the stream, from where the viewer is
  useEffect(() => {
    if (!video || !stream) return
    let live = true
    let timer = 0
    let detach = () => {}
    const from = at.current

    const lost = (reason: string) => {
      if (!live) return
      if (reconnects.current >= MAX_RECONNECTS && navigator.onLine) return fail(stream, reason)
      reconnects.current++
      setStatus(navigator.onLine ? 'Reconnecting…' : 'You’re offline — waiting for the connection…')
      const again = () => live && setAttempt((n) => n + 1)
      if (navigator.onLine) timer = window.setTimeout(again, reconnectDelayMs(reconnects.current))
      else window.addEventListener('online', again, { once: true, signal: ended.signal })
    }
    const ended = new AbortController()
    const on = <K extends keyof HTMLMediaElementEventMap>(type: K, fn: (e: HTMLMediaElementEventMap[K]) => void) => video.addEventListener(type, fn, { signal: ended.signal })

    const startTimer = window.setTimeout(() => live && fail(stream, 'nothing arrived'), START_TIMEOUT_MS)
    on('loadedmetadata', () => {
      if (from > 1 && Math.abs(video.currentTime - from) > 1) video.currentTime = from
    })
    on('playing', () => {
      clearTimeout(startTimer)
      reconnects.current = 0
      setStarting(false)
      setStatus(null)
      if (!reported.current) {
        reported.current = true
        report('start')
      }
    })
    on('error', () => {
      const code = video.error?.code
      if (code === MediaError.MEDIA_ERR_NETWORK || !navigator.onLine) lost('network')
      else fail(stream, `error ${code ?? '?'}`)
    })

    stream
      .open()
      .then(async (url) => {
        if (!live) return
        if (stream.kind === 'file') {
          video.src = url
        } else {
          const { default: Hls } = await import('hls.js')
          if (!live) return
          if (!Hls.isSupported()) return fail(stream, 'no Media Source')
          const hls = new Hls({ startPosition: from > 1 ? from : -1, maxBufferLength: 60, backBufferLength: 30 })
          let repaired = false
          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (!data.fatal) return
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) lost(data.details)
            else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !repaired) {
              repaired = true
              hls.recoverMediaError()
            } else fail(stream, data.details)
          })
          hls.loadSource(url)
          hls.attachMedia(video)
          detach = () => hls.destroy()
        }
        video.play().catch(() => {
          // Refused without a click: the controls show Play
          if (live) setStarting(false)
        })
      })
      .catch((err: unknown) => live && lost(err instanceof Error ? err.message : String(err)))

    return () => {
      live = false
      clearTimeout(timer)
      clearTimeout(startTimer)
      ended.abort()
      detach()
      video.removeAttribute('src')
      video.load()
    }
  }, [video, stream, attempt, fail, report])

  // Where the viewer is, for the resume point and the server
  useEffect(() => {
    if (!video) return
    let last = 0
    const note = (event: 'progress' | 'pause') => {
      if (video.readyState < HTMLMediaElement.HAVE_METADATA || !Number.isFinite(video.duration)) return
      latest.current.onPosition(at.current, playback.durationS ?? video.duration)
      report(event)
    }
    const onTime = () => {
      // A fresh stream stands at 0 until it has jumped to where the film was
      if (video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return
      at.current = video.currentTime
      const known = playback.durationS ?? video.duration
      if (Number.isFinite(known)) length.current = known
      if (Date.now() - last < REPORT_EVERY_MS) return
      last = Date.now()
      note('progress')
    }
    const onSeeked = () => {
      at.current = video.currentTime
    }
    const onPause = () => video.isConnected && !video.ended && note('pause')
    const onEnd = () => {
      latest.current.onPosition(video.duration, video.duration)
      latest.current.onEnded?.()
    }
    video.addEventListener('timeupdate', onTime)
    video.addEventListener('seeked', onSeeked)
    video.addEventListener('pause', onPause)
    video.addEventListener('ended', onEnd)
    return () => {
      video.removeEventListener('timeupdate', onTime)
      video.removeEventListener('seeked', onSeeked)
      video.removeEventListener('pause', onPause)
      video.removeEventListener('ended', onEnd)
    }
  }, [video, playback, report])
  useEffect(() => {
    const leave = () => {
      if (length.current > 0) latest.current.onPosition(at.current, length.current)
    }
    // Closing the app while it plays counts as leaving too
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      leave()
      if (reported.current) report('stop')
    }
  }, [report])

  // Keeps stalling: a lighter version, from the same second. The viewer's own choice of quality stands
  useEffect(() => {
    if (!video || !stream || starting) return
    let since = 0
    let seekedAt = 0
    const onSeeking = () => {
      seekedAt = Date.now()
      since = 0
    }
    const onWaiting = () => {
      if (Date.now() - seekedAt > SETTLE_AFTER_SEEK_MS) since = Date.now()
    }
    const onPlaying = () => {
      if (since) meter.note(Date.now(), Date.now() - since)
      since = 0
    }
    const timer = setInterval(() => {
      const now = Date.now()
      const stalledFor = since ? now - since : 0
      if (stalledFor > STUCK_MS) {
        const target = unstickTarget(video.currentTime, loadedSpans(video.buffered), { mse: stream.kind === 'hls' })
        if (target !== null) video.currentTime = target
      }
      if (picked.current || !navigator.onLine || (stalledFor < LONG_STALL_MS && !meter.struggling(now, stalledFor))) return
      const lighter = lighterStream(streams, stream)
      if (lighter) change(lighter, `Switching to ${lighter.label} for a steadier picture…`)
      else {
        // Nothing lighter: wait it out
        meter.reset()
        since = since ? now : 0
      }
    }, 1000)
    video.addEventListener('seeking', onSeeking)
    video.addEventListener('waiting', onWaiting)
    video.addEventListener('playing', onPlaying)
    return () => {
      clearInterval(timer)
      video.removeEventListener('seeking', onSeeking)
      video.removeEventListener('waiting', onWaiting)
      video.removeEventListener('playing', onPlaying)
    }
  }, [video, stream, starting, streams, meter, change])

  return (
    <div ref={setContainer} className="absolute inset-0 overflow-hidden bg-black">
      <video ref={setVideo} autoPlay playsInline preload="auto" data-testid="library-video" data-tv-video className="absolute inset-0 h-full w-full bg-black object-contain" />
      <PlayerControls
        {...controls}
        video={video}
        container={container}
        sources={streams.map((s) => ({ id: s.id, label: s.label, name: s.detail, size: s.size ? formatBytes(s.size) : s.kbps ? `${(s.kbps / 1000).toFixed(s.kbps < 10_000 ? 1 : 0)} Mbps` : undefined }))}
        activeSourceId={stream?.id ?? null}
        onSourceChange={(id) => {
          const next = streams.find((s) => s.id === id)
          if (!next) return
          picked.current = true
          tried.current.clear()
          change(next, `Switching to ${next.label}…`)
        }}
        subtitles={subtitles}
        starting={starting}
        status={status}
      />
      {starting && <div className="absolute inset-0 z-10">{loading(status ?? (stream?.kind === 'hls' ? 'Your server is getting it ready…' : 'Starting…'))}</div>}
    </div>
  )
}
