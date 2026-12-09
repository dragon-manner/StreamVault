import { useLayoutEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { m } from 'framer-motion'
import { cn } from '@/lib/utils'
import { useScrolled } from '@app/lib/hooks'
import { spring } from '@app/lib/motion'
import { Logo } from './Logo'
import { BarBackdrop } from './shell/BarBackdrop'

/** The phone's browse categories — the home page's modes. (F1 has its own tab.) */
export type Category = 'home' | 'movie' | 'tv' | 'anime' | 'documentary'

const CATEGORIES: { id: Category; label: string; to: string }[] = [
  { id: 'home', label: 'For You', to: '/' },
  { id: 'movie', label: 'Movies', to: '/movies' },
  { id: 'tv', label: 'Shows', to: '/tv' },
  { id: 'anime', label: 'Anime', to: '/anime' },
  { id: 'documentary', label: 'Docs', to: '/documentaries' },
]

/**
 * The phone's header: logo and categories, clear over a hero (`overHero`),
 * frosted glass once scrolled — or from the start on a page without one.
 */
export function CategoryHeader({ active, overHero = true }: { active: Category; overHero?: boolean }) {
  const scrolled = useScrolled(40)
  return (
    <header className="fixed inset-x-0 top-0 z-30 pt-safe lg:hidden">
      <BarBackdrop solid={scrolled || !overHero} clear="bg-gradient-to-b from-black/50 to-transparent" />
      <div className="flex h-12 items-center px-4">
        <Logo compact />
      </div>
      <CategoryPills active={active} className="pb-3 pt-0.5" />
    </header>
  )
}

/**
 * The categories as pills in a row that scrolls sideways. `CategoryHeader`
 * carries them over a hero; the phone's Home sets them under its hero instead.
 */
export function CategoryPills({ active, className }: { active: Category; className?: string }) {
  const nav = useRef<HTMLElement>(null)

  // The row can be wider than a phone: bring the current category into view
  useLayoutEffect(() => {
    const row = nav.current
    const pill = row?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!row || !pill) return
    const overflow = pill.offsetLeft + pill.offsetWidth + 16 - (row.scrollLeft + row.clientWidth)
    if (overflow > 0) row.scrollLeft += overflow
  }, [active])

  return (
    <nav
      ref={nav}
      // Auto margins on the first and last pill: centred when the row fits, from the left edge (and scrollable) when it doesn't
      className={cn('no-scrollbar relative flex gap-2 overflow-x-auto px-4 [&>a:first-child]:ml-auto [&>a:last-child]:mr-auto', className)}
      aria-label="Categories"
    >
      {CATEGORIES.map((c) => {
        const isActive = c.id === active
        return (
          <Link
            key={c.id}
            to={c.to}
            replace
            aria-current={isActive ? 'page' : undefined}
            className={cn(
              'relative flex h-[30px] shrink-0 items-center rounded-full px-3.5 text-[13.5px] font-semibold transition-colors',
              isActive ? 'text-black' : 'liquid-glass liquid-glass-clear text-white/90'
            )}
          >
            {isActive && <m.span layoutId="category-pill" transition={spring} className="absolute inset-0 -z-10 rounded-full bg-white" />}
            {c.label}
          </Link>
        )
      })}
    </nav>
  )
}

const TITLES: Record<Category, string> = { home: 'Home', movie: 'Movies', tv: 'Shows', anime: 'Anime', documentary: 'Docs' }

/**
 * The phone Home's top: the screen's name in large type, laid over the hero's
 * artwork. It scrolls away with the page (the tab bar below stays) — like the
 * Apple TV app's. The account is in the tab bar, so it isn't repeated here.
 */
export function HomeTopBar({ active }: { active: Category }) {
  return (
    <header className="absolute inset-x-0 top-0 z-30 px-5 pt-[calc(var(--sat)+10px)] lg:hidden">
      <h1 className="font-display text-[30px] font-bold leading-none tracking-[-0.01em] text-white drop-shadow-[0_1px_10px_rgb(0_0_0/0.45)]">{TITLES[active]}</h1>
    </header>
  )
}
