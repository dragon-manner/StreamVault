import { Link } from 'react-router-dom'
import { getImageSrcSet, getImageUrl } from '@/lib/api'
import { franchisePath, type FranchiseSummary } from '@/lib/franchises'
import { cn } from '@/lib/utils'

interface FranchiseCardProps {
  franchise: FranchiseSummary
  /** How wide it's drawn, for the picture to load at. */
  sizes: string
  className?: string
}

/** A world's picture with its name on it; opens its page. */
export function FranchiseCard({ franchise, sizes, className }: FranchiseCardProps) {
  return (
    <Link
      to={franchisePath(franchise.slug)}
      data-testid="franchise-card"
      className={cn(
        'group relative block aspect-video overflow-hidden rounded-xl bg-card outline-none transition-[transform,box-shadow] duration-300 ease-out',
        'focus-visible:ring-2 focus-visible:ring-foreground active:scale-[0.98] md:hover:-translate-y-1 md:hover:shadow-[0_18px_40px_-14px_rgba(0,0,0,0.85)]',
        className
      )}
    >
      <img
        src={getImageUrl(franchise.backdrop, 'backdrop')}
        srcSet={getImageSrcSet(franchise.backdrop, 'backdrop')}
        sizes={sizes}
        alt=""
        loading="lazy"
        decoding="async"
        className="h-full w-full object-cover transition-transform duration-500 ease-out md:group-hover:scale-[1.04]"
      />
      <span className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
      <span className="absolute inset-x-0 bottom-0 p-3 font-display text-[15px] font-bold leading-tight tracking-tight text-white sm:p-4 sm:text-lg">
        {franchise.name}
      </span>
      <span className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-inset ring-white/10 transition-colors duration-300 md:group-hover:ring-white/30" />
    </Link>
  )
}
