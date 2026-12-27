import { useLayoutEffect, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronDown, Play, Plus, Star, ThumbsDown } from 'lucide-react'
import type { Media, MediaMode } from '@/lib/config'
import { fetchMediaDetails } from '@/lib/api'
import { deriveMediaDisplay } from '@/lib/mediaDisplay'
import { cn, genreIdsOf } from '@/lib/utils'
import { TrailerGlimpse } from '@/components/media/TrailerGlimpse'
import { useAuth0 } from '@auth0/auth0-react'
import { useFavorites } from '@/context/FavoritesContext'
import { useDislikes } from '@/context/DislikesContext'

interface QuickViewModalProps {
  media: Media
  onClose: () => void
  /** Start it. */
  onPlay: () => void
  /** Open its page. */
  onOpen: () => void
  triggerRef: RefObject<HTMLElement | null>
}

/** What's under the picture, roughly — only used to keep the card on screen. */
const DETAILS_HEIGHT = 200
const MARGIN = 16

/** The preview a card opens when the pointer rests on it: a glimpse of the trailer, and what it's about. */
export function QuickViewModal({ media, onClose, onPlay, onOpen, triggerRef }: QuickViewModalProps) {
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' })
  const { isAuthenticated } = useAuth0()
  const { isFavorited, toggleFavorite } = useFavorites()
  const { isDisliked, toggleDislike } = useDislikes()

  const kind = media.media_type === 'tv' || (media.media_type !== 'movie' && media.first_air_date) ? 'tv' : 'movie'
  // The title page's own query, so opening it from here is instant
  const { data: details } = useQuery({
    queryKey: ['mediaDetails', kind, String(media.id)],
    queryFn: () => fetchMediaDetails(kind as MediaMode, media.id),
    staleTime: 2 * 60 * 60 * 1000,
  })
  const display = deriveMediaDisplay({ ...media, ...details }, kind)
  const favorited = isFavorited(media.id, kind)
  const disliked = isDisliked(media.id, kind)

  useLayoutEffect(() => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect) return
    // Grows with the poster it opens from: about 2.2 times its width
    const width = Math.round(Math.min(600, Math.max(400, rect.width * 2.2)))
    const height = width * (9 / 16) + DETAILS_HEIGHT
    const headerH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sv-header-h')) || 72

    // Centred on the poster, then nudged back inside the window: never under
    // the header, never off the bottom or the sides
    const left = Math.min(Math.max(rect.left + rect.width / 2 - width / 2, MARGIN), window.innerWidth - width - MARGIN)
    const top = Math.max(Math.min(rect.top + rect.height / 2 - height / 2, window.innerHeight - height - MARGIN), headerH + 8)
    setStyle({
      top: top + window.scrollY,
      left: left + window.scrollX,
      width,
      // Grows out of the poster, wherever the window's edge pushed it
      transformOrigin: `${rect.left + rect.width / 2 - left}px ${rect.top + rect.height / 2 - top}px`,
    })
  }, [triggerRef])

  return createPortal(
    <div
      data-testid="quick-view"
      className="animate-preview absolute z-[1000] cursor-pointer overflow-hidden rounded-2xl bg-card text-card-foreground shadow-[0_24px_70px_-12px_rgb(0_0_0/0.9)] ring-1 ring-foreground/10"
      style={style}
      onPointerLeave={onClose}
      onClick={(e) => {
        e.stopPropagation()
        onOpen()
      }}
    >
      <div className="relative aspect-video w-full">
        <TrailerGlimpse media={{ ...media, ...details }} kind={kind} />
      </div>

      <div className="space-y-3 p-4 pt-3">
        <div className="flex items-center gap-2.5">
          <button
            onClick={(e) => {
              e.stopPropagation()
              onPlay()
            }}
            className="flex h-10 items-center gap-2 rounded-full bg-foreground px-5 text-sm font-semibold text-background transition-[background-color,transform] hover:bg-foreground/85 active:scale-95"
          >
            <Play className="h-4 w-4 fill-current" />
            Play
          </button>
          {isAuthenticated && (
            <>
              <RoundButton label={favorited ? 'Remove from My List' : 'Add to My List'} pressed={favorited} onClick={() => toggleFavorite(media.id, kind, genreIdsOf(media))}>
                {favorited ? <Check className="h-[18px] w-[18px]" /> : <Plus className="h-[18px] w-[18px]" />}
              </RoundButton>
              <RoundButton label={disliked ? 'Remove dislike' : 'Not for me'} pressed={disliked} onClick={() => toggleDislike(media.id, kind)}>
                <ThumbsDown className={cn('h-4 w-4', disliked && 'fill-current')} />
              </RoundButton>
            </>
          )}
          <RoundButton label="More info" onClick={onOpen} className="ml-auto">
            <ChevronDown className="h-5 w-5" />
          </RoundButton>
        </div>

        <div>
          <h3 className="line-clamp-1 text-lg font-bold leading-tight">{display.title}</h3>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px] font-medium text-muted-foreground">
            {display.rating > 0 && (
              <span className="flex items-center gap-1 text-foreground">
                <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" aria-hidden="true" />
                {display.rating.toFixed(1)}
              </span>
            )}
            {[display.year, details && display.durationStr, ...display.genres.slice(0, 2)].filter(Boolean).map((fact) => (
              <span key={String(fact)}>{fact}</span>
            ))}
          </p>
        </div>

        {media.overview && <p className="line-clamp-2 text-[13px] leading-relaxed text-muted-foreground">{media.overview}</p>}
      </div>
    </div>,
    document.body
  )
}

interface RoundButtonProps {
  label: string
  pressed?: boolean
  onClick: () => void
  className?: string
  children: ReactNode
}

function RoundButton({ label, pressed, onClick, className, children }: RoundButtonProps) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={cn(
        'flex h-10 w-10 items-center justify-center rounded-full ring-1 ring-inset ring-foreground/25 transition-[background-color,box-shadow,transform] hover:bg-foreground/10 hover:ring-foreground/60 active:scale-95',
        pressed && 'bg-foreground/15 ring-foreground/60',
        className
      )}
    >
      {children}
    </button>
  )
}
