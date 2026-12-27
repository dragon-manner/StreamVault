import { useCallback, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertCircle, ChevronLeft } from 'lucide-react'
import { PageMeta } from '@/seo/PageMeta'
import { Button } from '@/components/ui/button'
import { PageChrome } from '@/components/layout/PageChrome'
import { MediaCard, MediaCardSkeleton } from '@/components/media/MediaCard'
import { getImageSrcSet, getImageUrl } from '@/lib/api'
import type { Media } from '@/lib/config'
import { FRANCHISES_PATH, byEra, franchiseFacts, franchiseQuery, franchisesQuery } from '@/lib/franchises'
import { cn, watchPath } from '@/lib/utils'

const KINDS = [
  { id: 'all', label: 'All' },
  { id: 'movie', label: 'Films' },
  { id: 'tv', label: 'Series' },
] as const

const GRID = 'grid grid-cols-3 gap-x-2 gap-y-5 sm:grid-cols-4 sm:gap-x-3 md:grid-cols-5 lg:grid-cols-6 lg:gap-x-4 xl:grid-cols-7 2xl:grid-cols-8'

/** One world: everything in it, in the order it came out. */
const Franchise = () => {
  const { slug = '' } = useParams<{ slug: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const [chosen, setChosen] = useState<(typeof KINDS)[number]['id']>('all')
  const { data: page, isPending, isLoadingError: isError, refetch } = useQuery(franchiseQuery(slug))
  // The name and the picture are known from the list, before the titles are
  const { data: all } = useQuery(franchisesQuery)
  const about = page ?? all?.find((f) => f.slug === slug)

  const open = useCallback(
    (media: Media, _season?: number, _episode?: number, _server?: string, autoPlay?: boolean) => {
      const path = watchPath(media.title ? 'movie' : 'tv', media.id, media.title || media.name || '')
      navigate(path, { state: { autoPlay, backgroundLocation: location } })
    },
    [location, navigate]
  )

  const titles = page?.titles ?? []
  const kinds = KINDS.filter(({ id }) => id === 'all' || titles.some((t) => t.media_type === id))
  // What was chosen may be gone from a later answer
  const kind = kinds.some(({ id }) => id === chosen) ? chosen : 'all'
  const eras = byEra(titles.filter((t) => kind === 'all' || t.media_type === kind))
  const facts = page ? franchiseFacts(page) : []

  return (
    <>
      <PageMeta
        title={about ? `${about.name} Movies & Series in Order` : 'Franchise'}
        description={about ? `Every ${about.name} film and series in the order it came out. ${about.tagline}` : undefined}
        ogImage={about ? getImageUrl(about.backdrop, 'backdrop') : undefined}
        noindex={isError}
      />
      <PageChrome>
        {/* Artwork, running under the header like the home page's */}
        <div className="dark relative isolate flex min-h-[340px] items-end overflow-hidden bg-background sm:min-h-[min(56vh,520px)]">
          {about && (
            <img
              src={getImageUrl(about.backdrop, 'hero')}
              srcSet={getImageSrcSet(about.backdrop, 'backdrop')}
              sizes="100vw"
              alt=""
              fetchPriority="high"
              decoding="async"
              className="animate-fade absolute inset-0 -z-10 h-full w-full object-cover object-[center_25%]"
            />
          )}
          <div className="absolute inset-0 -z-10 bg-gradient-to-t from-background via-black/40 to-black/25" />
          <div className="w-full px-[var(--sv-gutter)] pb-6 pt-[calc(var(--sv-header-h)+1rem)] text-white sm:pb-9">
            <Link to={FRANCHISES_PATH} className="inline-flex items-center gap-1 text-sm font-medium text-white/70 transition-colors hover:text-white">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              Franchises
            </Link>
            <h1 className="mt-2 font-display text-[32px] font-bold leading-[1.05] tracking-tight drop-shadow-lg sm:text-5xl lg:text-6xl">
              {about?.name ?? (isError ? 'Not found' : ' ')}
            </h1>
            {about && <p className="mt-2.5 max-w-2xl text-[15px] leading-relaxed text-white/80 sm:text-lg">{about.tagline}</p>}
            <p className="mt-3 flex min-h-5 flex-wrap items-center gap-x-2.5 text-sm font-medium text-white/70">
              {facts.map((fact, i) => (
                <span key={fact} className="flex items-center gap-2.5 tabular-nums">
                  {i > 0 && <span aria-hidden="true" className="h-1 w-1 rounded-full bg-white/40" />}
                  {fact}
                </span>
              ))}
            </p>
          </div>
        </div>

        <main className="w-full flex-1 px-[var(--sv-gutter)] pb-10 pb-tabbar pt-5 sm:pt-7">
          {isError ? (
            <div className="flex flex-col items-center px-4 py-16 text-center">
              <AlertCircle className="h-6 w-6 text-destructive/70" aria-hidden="true" />
              <h2 className="mt-3 text-base font-semibold">This franchise didn&apos;t load</h2>
              <p className="mt-1 text-sm text-muted-foreground">It may not exist, or the server is waking up.</p>
              <Button onClick={() => void refetch()} variant="outline" size="sm" className="mt-5">
                Try again
              </Button>
            </div>
          ) : isPending ? (
            <div aria-busy="true" className={GRID}>
              {Array.from({ length: 14 }, (_, i) => (
                <MediaCardSkeleton key={i} />
              ))}
            </div>
          ) : (
            <>
              {kinds.length > 2 && (
                <div role="group" aria-label="Show" className="mb-6 flex gap-2">
                  {kinds.map(({ id, label }) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={kind === id}
                      onClick={() => setChosen(id)}
                      className={cn(
                        'h-9 rounded-full px-4 text-[13px] font-semibold transition-colors',
                        kind === id ? 'bg-foreground text-background' : 'bg-foreground/[0.07] text-foreground/75 hover:text-foreground'
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {eras.map(({ label, titles }) => (
                <section key={label} aria-label={label} className="mb-9">
                  <h2 className="mb-3 flex items-center gap-3 text-[17px] font-semibold tracking-tight tabular-nums sm:mb-4 sm:text-lg">
                    {label}
                    <span className="h-px flex-1 bg-border" aria-hidden="true" />
                  </h2>
                  <div className={GRID}>
                    {titles.map((title) => (
                      <MediaCard key={`${title.media_type}-${title.id}`} media={title} onClick={open} />
                    ))}
                  </div>
                </section>
              ))}
            </>
          )}
        </main>
      </PageChrome>
    </>
  )
}

export default Franchise
