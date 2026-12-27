import { Star } from 'lucide-react'
import { watchPath } from '@/lib/utils'

interface CardCaptionProps {
  kind: 'movie' | 'tv'
  id: number
  title: string
  /** TMDB's date, "2024-09-19". */
  date?: string
  /** 0–10. */
  rating?: number
}

/** Under a poster: the title (the card says it to screen readers), then when it's from and how it's rated. */
export function CardCaption({ kind, id, title, date, rating }: CardCaptionProps) {
  const year = (date ?? '').slice(0, 4)
  return (
    <div className="px-0.5 pt-2">
      {/* A real link (out of the tab order — the card is the control) so
          crawlers can reach the title page from any list */}
      <a
        href={watchPath(kind, id, title)}
        tabIndex={-1}
        aria-hidden="true"
        className="block truncate text-[13px] font-medium leading-tight text-foreground/85 transition-colors md:text-sm md:group-hover:text-foreground"
      >
        {title}
      </a>
      <p className="mt-1 flex h-4 items-center gap-1.5 text-[11.5px] font-medium leading-none text-muted-foreground md:text-xs">
        {year && <span className="tabular-nums">{year}</span>}
        {kind === 'tv' && <span className="max-sm:hidden">Series</span>}
        {!!rating && (
          <span className="ml-auto flex items-center gap-1 tabular-nums text-foreground/80">
            <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden="true" />
            <span className="sr-only">Rated</span>
            {rating.toFixed(1)}
          </span>
        )}
      </p>
    </div>
  )
}
