import { useId } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { FranchiseCard } from '@/components/media/FranchiseCard'
import { FRANCHISES_PATH, franchisesQuery } from '@/lib/franchises'

/** Worlds in the row; the rest are on their own page. */
const ROW_SIZE = 12

/** Home: film and series worlds, each opening everything in it. Nothing when they can't be fetched. */
export function FranchiseRow() {
  const headingId = useId()
  const { data: franchises, isPending } = useQuery(franchisesQuery)
  if (!isPending && !franchises?.length) return null

  return (
    <section aria-labelledby={headingId} className="mb-6">
      <div className="mb-2.5 flex items-end justify-between gap-4 sm:mb-4">
        <h2 id={headingId} className="text-[17px] font-semibold leading-tight tracking-tight text-foreground sm:text-lg lg:text-[1.375rem]">
          Franchises
        </h2>
        <Link to={FRANCHISES_PATH} className="flex shrink-0 items-center gap-0.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">
          See all
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
      <div className="no-scrollbar -mx-[var(--sv-gutter)] flex gap-2.5 overflow-x-auto scroll-pl-[var(--sv-gutter)] px-[var(--sv-gutter)] pb-3 pt-1 sm:gap-3 lg:gap-4">
        {isPending
          ? Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="aspect-video w-[62vw] max-w-[260px] shrink-0 animate-pulse rounded-xl bg-card md:w-[clamp(240px,20vw,420px)] md:max-w-none" />
            ))
          : franchises?.slice(0, ROW_SIZE).map((franchise) => (
              <FranchiseCard
                key={franchise.slug}
                franchise={franchise}
                sizes="(max-width: 768px) 62vw, 20vw"
                className="w-[62vw] max-w-[260px] shrink-0 md:w-[clamp(240px,20vw,420px)] md:max-w-none"
              />
            ))}
      </div>
    </section>
  )
}
