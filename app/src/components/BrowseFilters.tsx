import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import type { BrowseSort } from '@app/lib/extras'
import { SegmentedControl } from './kit'
import { SortButton } from './SortButton'

export type BrowseKind = 'movie' | 'tv'

const KIND_LABELS: Record<BrowseKind, string> = { movie: 'Movies', tv: 'Shows' }

const SORTS: { id: BrowseSort; label: string }[] = [
  { id: 'popular', label: 'Popular' },
  { id: 'top', label: 'Top Rated' },
  { id: 'new', label: 'Newest' },
]

/** Movement smaller than this is a thumb resting, not a change of direction. */
const SCROLL_SLOP = 8
/** This near the top there's nothing to get out of the way of. */
const SCROLL_TOP = 120

/** True while the page is going down; false again at the first move back up. */
function useScrollingDown(): boolean {
  const [down, setDown] = useState(false)
  useEffect(() => {
    // Where the page is now, so a position restored on the way back isn't read as a scroll
    let last = window.scrollY
    let frame = 0
    const read = () => {
      frame = 0
      const y = window.scrollY
      if (Math.abs(y - last) < SCROLL_SLOP) return
      setDown(y > last && y > SCROLL_TOP)
      last = y
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(read)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [])
  return down
}

/**
 * A genre's or a service's controls, in one row at the top of the grid: what's
 * shown (a switch, when there is a choice) and, across from it, the order (a
 * button naming the current one). On a phone the row stays under the navigation
 * bar, gets out of the way while the grid is scrolled down and comes back at
 * any scroll up. In a wide window it simply scrolls with the page.
 */
export function BrowseFilters({
  kinds,
  kind,
  onKind,
  sort,
  onSort,
}: {
  kinds: BrowseKind[]
  kind: BrowseKind
  onKind: (kind: BrowseKind) => void
  sort: BrowseSort
  onSort: (sort: BrowseSort) => void
}) {
  const away = useScrollingDown()
  // A different list starts at its top, not wherever the last one had got to
  const toTop = () => window.scrollTo({ top: 0, behavior: 'auto' })

  return (
    <div
      className={cn(
        // Only the controls take taps: the posters show, and answer, between them
        'pointer-events-none sticky top-[calc(var(--sat)+var(--navbar-h))] z-20 -mt-2 mb-3 flex items-center gap-2 py-2 lg:static lg:mb-7 lg:mt-0 lg:gap-3 lg:py-0',
        // `invisible` once away, so a tap there reaches the poster
        'transition-[translate,opacity,visibility] duration-300 ease-out motion-reduce:transition-none',
        away && 'max-lg:invisible max-lg:-translate-y-3 max-lg:opacity-0'
      )}
    >
      {kinds.length > 1 && (
        <SegmentedControl<BrowseKind>
          floating
          layoutId="browse-kind"
          options={kinds.map((id) => ({ id, label: KIND_LABELS[id] }))}
          value={kind}
          onChange={(id) => {
            if (id === kind) return
            toTop()
            onKind(id)
          }}
          className="pointer-events-auto"
        />
      )}
      <SortButton<BrowseSort>
        floating
        options={SORTS}
        value={sort}
        onChange={(id) => {
          toTop()
          onSort(id)
        }}
        className="pointer-events-auto ml-auto lg:ml-0"
      />
    </div>
  )
}
