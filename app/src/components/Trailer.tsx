import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { AnimatePresence, m } from 'framer-motion'
import { X } from '@/components/icons'
import { cn } from '@/lib/utils'
import { isWebos } from '@app/native/platform'
import { fetchTrailer, type Trailer } from '@app/lib/extras'

/** The title's trailer, when it has one — asked once a day per title. */
export function useTrailer(kind: 'movie' | 'tv', id: number) {
  return useQuery({
    queryKey: ['app-trailer', kind, id],
    queryFn: () => fetchTrailer(kind, id),
    enabled: id > 0,
    staleTime: 24 * 60 * 60 * 1000,
  }).data
}

/**
 * The trailer over everything, YouTube's player in a 16:9 frame on black.
 * Escape, the close button, a click outside it or Android's back button
 * close it (the app's back handler sends Escape to open dialogs).
 */
export function TrailerOverlay({ trailer, title, open, onClose }: { trailer: Trailer | null | undefined; title: string; open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return createPortal(
    <AnimatePresence>
      {open && trailer && (
        <m.div
          role="dialog"
          aria-modal="true"
          aria-label={`${title} — trailer`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={onClose}
          className="fixed inset-0 z-[400] flex items-center justify-center bg-black/90 px-[max(1rem,var(--sal))] pb-[var(--sab)] pt-[var(--sat)]"
        >
          <m.div
            initial={{ scale: 0.94, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.97, opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.25, 1, 0.5, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-[min(72rem,calc((100dvh-8rem)*16/9))]"
          >
            <div className="mb-3 flex items-center gap-3">
              <p className="t-headline min-w-0 flex-1 truncate text-white/90">{trailer.name || `${title} — Trailer`}</p>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close trailer"
                className="glass-button press flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white"
              >
                <X className="h-5 w-5" strokeWidth={2.4} />
              </button>
            </div>
            <div className="aspect-video w-full overflow-hidden rounded-[14px] bg-black shadow-[0_30px_80px_-20px_rgb(0_0_0/0.9)] ring-1 ring-white/10">
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(trailer.key)}?autoplay=1&rel=0&modestbranding=1&playsinline=1`}
                title={`${title} — trailer`}
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
                // YouTube refuses to play embeds that send no referrer (error 153)
                referrerPolicy="strict-origin-when-cross-origin"
                className="h-full w-full border-0"
              />
            </div>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>,
    document.body
  )
}

/**
 * LG webOS and Android phones: the trailer plays by itself, muted and without controls, behind
 * the title's headline — like a streaming app's hero. It starts a moment
 * after the page opens and fades in over the artwork only once YouTube says
 * it is playing (until then the artwork stays; a trailer YouTube refuses to
 * embed never covers it). The remote never lands on it (tabIndex -1).
 * It starts muted (autoplay needs that); `muted` is the page's sound button.
 */
/** How long YouTube's start-up overlay (title, share, watch later) stays on the video; the backdrop shows once it has gone. */
const OVERLAY_MS = 3500

export function TrailerBackdrop({ trailer, muted, onPlaying }: { trailer: Trailer; muted: boolean; onPlaying: (playing: boolean) => void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [start, setStart] = useState(false)
  // `playing`: YouTube says the video runs. `shown`: it has run long enough that its own start-up overlay
  // (title, share and watch-later buttons) has gone, and it fades in
  const [playing, setPlaying] = useState(false)
  const [shown, setShown] = useState(false)
  // YouTube draws its 16:9 picture inside the frame whatever the frame's shape: in a tall frame (a phone) the
  // picture is scaled up until it covers the frame, as a background image would
  const [cover, setCover] = useState(1)

  useEffect(() => {
    const box = frame.current?.parentElement
    if (!box || typeof ResizeObserver === 'undefined') return
    const measure = () => setCover(Math.max(1, (box.clientHeight / Math.max(1, box.clientWidth)) * (16 / 9)))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [start])

  useEffect(() => {
    if (!playing) return
    const timer = setTimeout(() => setShown(true), OVERLAY_MS)
    return () => clearTimeout(timer)
  }, [playing])

  useEffect(() => {
    const timer = setTimeout(() => setStart(true), 1500)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || typeof e.data !== 'string') return
      try {
        const msg = JSON.parse(e.data) as { event?: string; info?: number | { playerState?: number } }
        const state = msg.event === 'onStateChange' ? msg.info : msg.event === 'infoDelivery' && typeof msg.info === 'object' ? msg.info?.playerState : undefined
        if (state === 1) setPlaying(true)
      } catch {
        // Not a player message
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  // Tell the page whether there is a trailer to hear (the sound button shows only then)
  useEffect(() => {
    onPlaying(shown)
    return () => onPlaying(false)
  }, [shown, onPlaying])

  // Mute / unmute: the player's own commands, sent whenever the choice changes or it starts playing
  useEffect(() => {
    if (!playing) return
    const send = (func: string, args: unknown[] = []) =>
      frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args, id: 1, channel: 'widget' }), '*')
    // No captions, whatever the viewer's YouTube settings ask for (the module is named differently by player version)
    send('unloadModule', ['captions'])
    send('unloadModule', ['cc'])
    if (muted) send('mute')
    else {
      send('unMute')
      send('setVolume', [100])
    }
  }, [muted, playing])

  if (!start) return null
  const key = encodeURIComponent(trailer.key)
  return (
    <iframe
      ref={frame}
      // Asks the player to report its state (the same handshake YouTube's own iframe API makes)
      onLoad={() => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*')}
      src={`https://www.youtube-nocookie.com/embed/${key}?autoplay=1&mute=1&controls=0&disablekb=1&fs=0&iv_load_policy=3&cc_load_policy=0&modestbranding=1&rel=0&playsinline=1&loop=1&playlist=${key}&enablejsapi=1`}
      title=""
      aria-hidden="true"
      tabIndex={-1}
      allow="autoplay; encrypted-media"
      referrerPolicy="strict-origin-when-cross-origin"
      // Oversize: the title bar and controls YouTube puts on the edges fall outside the screen. On the TV that is from the bottom
      // edge, which also drops the black bar most widescreen trailers carry at the top (the one at the bottom sits in the page's
      // own dark gradient)
      style={{ transform: `scale(${cover * (isWebos ? 1.3 : 1.15)})`, transformOrigin: isWebos ? 'center bottom' : 'center' }}
      className={cn('pointer-events-none absolute inset-0 h-full w-full border-0 transition-opacity duration-700', shown ? 'opacity-100' : 'opacity-0')}
    />
  )
}
