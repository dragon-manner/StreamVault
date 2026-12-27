import { useQuery } from '@tanstack/react-query'
import { AlertCircle } from 'lucide-react'
import { PageMeta } from '@/seo/PageMeta'
import { Button } from '@/components/ui/button'
import { PageChrome } from '@/components/layout/PageChrome'
import { FranchiseCard } from '@/components/media/FranchiseCard'
import { franchisesQuery } from '@/lib/franchises'

/** Every film and series world that has a page of its own. */
const Franchises = () => {
  const { data: franchises, isPending, isError, refetch } = useQuery(franchisesQuery)

  return (
    <>
      <PageMeta
        title="Movie & TV Franchises in Order"
        description="Batman, Marvel, Star Wars, James Bond and more — every film and series of each franchise in one place, in the order it came out."
      />
      <PageChrome>
        <main className="w-full flex-1 px-[var(--sv-gutter)] pb-10 pb-tabbar pt-[calc(var(--sv-header-h)+1.25rem)] sm:pt-[calc(var(--sv-header-h)+2rem)]">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Franchises</h1>
          <p className="mt-1 text-sm text-muted-foreground sm:text-base">Every film and series of a world, in the order it came out.</p>

          {isError ? (
            <div className="flex flex-col items-center px-4 py-20 text-center">
              <AlertCircle className="h-6 w-6 text-destructive/70" aria-hidden="true" />
              <h2 className="mt-3 text-base font-semibold">The franchises didn&apos;t load</h2>
              <p className="mt-1 text-sm text-muted-foreground">Check your connection and try again.</p>
              <Button onClick={() => void refetch()} variant="outline" size="sm" className="mt-5">
                Try again
              </Button>
            </div>
          ) : (
            <ul aria-busy={isPending || undefined} className="mt-6 grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
              {isPending
                ? Array.from({ length: 12 }, (_, i) => <li key={i} className="aspect-video animate-pulse rounded-xl bg-card" />)
                : franchises.map((franchise) => (
                    <li key={franchise.slug}>
                      <FranchiseCard franchise={franchise} sizes="(max-width: 1024px) 50vw, (max-width: 1280px) 33vw, 25vw" />
                    </li>
                  ))}
            </ul>
          )}
        </main>
      </PageChrome>
    </>
  )
}

export default Franchises
