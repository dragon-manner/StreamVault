import { Star } from '@/components/icons'
import { cn } from '@/lib/utils'

interface RatingBadgeProps {
  /** TMDB's community score, 0–10. Nothing is drawn for a title with no score yet. */
  value?: number | null
  className?: string
}

/**
 * A card's score, on the top-right corner of its art: a star and one decimal.
 * It is TMDB's own community rating (the catalogue has no IMDb data), so it
 * is never labelled "IMDb". The card's label carries the score for screen
 * readers, hence `aria-hidden`.
 */
export function RatingBadge({ value, className }: RatingBadgeProps) {
  if (!value || value <= 0) return null
  return (
    <span
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute right-1.5 top-1.5 z-10 flex items-center gap-[3px] rounded-md bg-black/65 px-1.5 py-[3px] text-[11px] font-bold leading-none tabular-nums text-white backdrop-blur-md',
        className
      )}
    >
      <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" strokeWidth={0} />
      {value.toFixed(1)}
    </span>
  )
}
