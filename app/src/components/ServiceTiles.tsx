import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { OTT_PROVIDERS, type OTTProvider } from '@/lib/ottProviders'
import { cn } from '@/lib/utils'
import { fetchServiceTrending } from '@app/lib/extras'
import { TopTenRow } from './media'

/**
 * "Browse by service": a row of app icons, one per streaming service. Tap one
 * and what's trending on it opens right below (tap it again to close);
 * "See all" goes on to the service's own page (ServiceScreen).
 */
export function ServiceTiles({ className }: { className?: string }) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = OTT_PROVIDERS.find((p) => p.id === selectedId) ?? null

  return (
    <section aria-label="Browse by service" className={cn('mb-7', className)}>
      <div className="row-scroll justify-between gap-2 px-[11px] lg:justify-start lg:gap-3 lg:px-[43px]">
        {OTT_PROVIDERS.map((provider) => {
          const isSelected = provider.id === selectedId
          return (
            <button
              key={provider.id}
              type="button"
              onClick={() => setSelectedId(isSelected ? null : provider.id)}
              aria-pressed={isSelected}
              aria-label={`Trending on ${provider.displayName}`}
              // Padding for the selection ring: the row clips anything outside its own box
              className={cn(
                'press group/tile shrink-0 rounded-[22px] p-[5px] outline-none transition-opacity duration-300 focus-visible:ring-2 focus-visible:ring-tint',
                !isSelected && selectedId && 'opacity-55'
              )}
            >
              <span
                className={cn(
                  // On a phone the five icons share the width (no half icon peeking past the edge); on a big screen they keep their size
                  'liquid-edge block h-[min(68px,calc((100vw-104px)/5))] w-[min(68px,calc((100vw-104px)/5))] rounded-[16px] shadow-[0_8px_20px_-6px_rgb(0_0_0/0.7)] transition-[transform,box-shadow] duration-300 [@media(hover:hover)]:group-hover/tile:scale-105 lg:h-[80px] lg:w-[80px] lg:rounded-[19px]',
                  isSelected && 'ring-2 ring-white ring-offset-2 ring-offset-black'
                )}
              >
                <img src={provider.logo} alt="" width={96} height={96} loading="lazy" decoding="async" draggable={false} className="h-full w-full rounded-[inherit] object-cover" />
              </span>
            </button>
          )
        })}
      </div>
      {selected && <ServiceTrending key={selected.id} provider={selected} />}
    </section>
  )
}

function ServiceTrending({ provider }: { provider: OTTProvider }) {
  const { data, isLoading } = useQuery({
    queryKey: ['app-service-trending', provider.id],
    queryFn: () => fetchServiceTrending(provider),
    staleTime: 30 * 60 * 1000,
  })
  return (
    <div className="mt-6 -mb-4">
      <TopTenRow
        title={`Trending on ${provider.displayName}`}
        items={data}
        loading={isLoading}
        action={
          <Link to={`/service/${provider.id}`} className="t-subhead press shrink-0 pb-0.5 font-semibold text-tint">
            See all
          </Link>
        }
      />
    </div>
  )
}
