import { useEffect, useRef, useState } from 'react'
import { Volume2, VolumeX } from 'lucide-react'
import type { Media } from '@/lib/config'
import { getImageUrl } from '@/lib/api'
import { useTrailer } from '@/hooks/useTrailer'
import { YOUTUBE_ORIGIN, trailerUrl } from '@/lib/trailer'
import { cn } from '@/lib/utils'

/** Past the studio logos and the "coming soon" cards. */
const GLIMPSE_FROM_S = 25
/** YouTube's "playing". */
const PLAYING = 1

interface Props {
  media: Media
  kind: 'movie' | 'tv'
}

/**
 * A glimpse of the title: its trailer from the middle of the action, muted,
 * over its artwork — which stays up until the trailer is really moving, and
 * for good when there's none.
 */
export function TrailerGlimpse({ media, kind }: Props) {
  const trailer = useTrailer(kind, media.id)
  const frame = useRef<HTMLIFrameElement>(null)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)

  const tell = (message: object) => frame.current?.contentWindow?.postMessage(JSON.stringify(message), YOUTUBE_ORIGIN)

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== YOUTUBE_ORIGIN || event.source !== frame.current?.contentWindow || typeof event.data !== 'string') return
      try {
        const { info } = JSON.parse(event.data) as { info?: { playerState?: number } | number | null }
        const state = typeof info === 'object' ? info?.playerState : undefined
        if (state !== undefined) setPlaying(state === PLAYING)
      } catch {
        // Not the player's
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  return (
    <div className="absolute inset-0 overflow-hidden bg-black">
      {trailer && (
        <iframe
          ref={frame}
          src={trailerUrl(trailer.key, { mute: 1, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, start: GLIMPSE_FROM_S, enablejsapi: 1, origin: window.location.origin })}
          title={`${media.title || media.name || 'Title'} — trailer`}
          allow="autoplay; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin"
          tabIndex={-1}
          // Asks it to report what it does, so the artwork knows when to go
          onLoad={() => tell({ event: 'listening' })}
          // A little larger than its box: YouTube's title and logo fall outside
          className="pointer-events-none absolute left-1/2 top-1/2 h-[130%] w-[130%] -translate-x-1/2 -translate-y-1/2 border-0"
        />
      )}
      <img
        src={getImageUrl(media.backdrop_path || media.poster_path, 'backdrop')}
        alt=""
        className={cn('absolute inset-0 h-full w-full object-cover transition-opacity duration-500', playing && 'opacity-0')}
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-card via-transparent to-transparent" />
      {playing && (
        <button
          onClick={(e) => {
            e.stopPropagation()
            tell({ event: 'command', func: muted ? 'unMute' : 'mute', args: [] })
            setMuted(!muted)
          }}
          aria-label={muted ? 'Turn sound on' : 'Turn sound off'}
          className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80"
        >
          {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
      )}
    </div>
  )
}
