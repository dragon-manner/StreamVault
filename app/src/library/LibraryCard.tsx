import { memo, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Play } from 'lucide-react'
import { cn } from '@/lib/utils'
import { FadeImg, tmdbImg } from '@app/components/media'
import { useArtwork } from './artwork'
import type { LibraryItem } from './types'

export const libraryPath = (item: Pick<LibraryItem, 'sourceId' | 'id'>) => `/library/${encodeURIComponent(item.sourceId)}/${encodeURIComponent(item.id)}`
export const libraryWatchPath = (item: Pick<LibraryItem, 'sourceId' | 'id'>) => `/watch/library/${encodeURIComponent(item.sourceId)}/${encodeURIComponent(item.id)}`

export function episodeLabel(item: LibraryItem): string {
  return [item.season !== undefined && `S${item.season}`, item.episode !== undefined && `E${item.episode}`].filter(Boolean).join(' · ')
}

/** Close to the screen, once: a hundred cards don't all ask for artwork as a shelf opens. */
function useNearScreen() {
  const ref = useRef<HTMLAnchorElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || near) return
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setNear(true), { rootMargin: '200px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [near])
  return { ref, near }
}

/** A film, show or episode from the library: its poster, name and year — and how far the viewer got. */
export const LibraryCard = memo(function LibraryCard({ item, className }: { item: LibraryItem; className?: string }) {
  const { ref, near } = useNearScreen()
  const artwork = useArtwork(item, near)
  const [broken, setBroken] = useState(false)
  const src = artwork?.poster ? tmdbImg(artwork.poster, 'w342') : item.poster
  const progress = item.resumeS && item.runtimeS ? Math.min(1, item.resumeS / item.runtimeS) : 0
  const name = item.showTitle ?? item.title
  return (
    // Something half watched goes on where it stopped; anything else opens its page
    <Link ref={ref} to={progress > 0 ? libraryWatchPath(item) : libraryPath(item)} state={{ item }} className={cn('group/card press block shrink-0 rounded-[10px] outline-none', className)}>
      <div className="skeleton relative aspect-[2/3] w-full overflow-hidden rounded-[10px] transition-transform duration-300 ease-[cubic-bezier(0.25,1,0.5,1)] after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[inset_0_0_0_var(--hairline)_rgb(255_255_255/0.1)] group-focus-visible/card:ring-2 group-focus-visible/card:ring-tint [@media(hover:hover)]:group-hover/card:scale-[1.04]">
        {src && !broken && item.source === 'archive' && !artwork?.poster ? (
          // No poster anywhere: the Archive's small still, at a size it bears, and the name set large
          <div className="flex h-full w-full flex-col bg-grouped">
            <FadeImg src={src} loading="lazy" onError={() => setBroken(true)} className="aspect-[4/3] w-full object-cover opacity-80 grayscale" />
            <span className="font-display line-clamp-4 flex-1 text-balance p-3 text-[15px] font-bold leading-[1.15] tracking-[-0.01em] text-white/90 lg:text-[18px]">{name}</span>
          </div>
        ) : src && !broken ? (
          <FadeImg src={src} loading="lazy" onError={() => setBroken(true)} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-end bg-grouped p-2.5">
            <span className="line-clamp-4 text-[13px] font-semibold leading-tight text-white/75">{name}</span>
          </div>
        )}
        {progress > 0 && (
          <>
            <span className="absolute inset-0 flex items-center justify-center bg-gradient-to-t from-black/70 to-transparent">
              <span className="glass-button flex h-10 w-10 items-center justify-center rounded-full">
                <Play className="ml-0.5 h-4 w-4 fill-current" />
              </span>
            </span>
            <span className="absolute inset-x-2.5 bottom-2.5 h-[3px] overflow-hidden rounded-full bg-white/25">
              <span className="block h-full rounded-full bg-white" style={{ width: `${progress * 100}%` }} />
            </span>
          </>
        )}
        {item.watched && !progress && (
          <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-black/60" aria-label="Watched">
            <Check className="h-3 w-3" strokeWidth={3} />
          </span>
        )}
      </div>
      <p className="t-footnote mt-2 truncate font-semibold text-white">{name}</p>
      <p className="t-caption truncate text-label-2">{item.kind === 'episode' ? episodeLabel(item) : (item.year ?? (item.kind === 'show' ? 'Series' : 'Film'))}</p>
    </Link>
  )
})
