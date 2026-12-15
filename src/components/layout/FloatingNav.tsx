import type { MouseEventHandler } from 'react'
import { m } from 'framer-motion'
import { Link } from 'react-router-dom'
import type { AppIcon } from '@/components/icons'
import { cn } from '@/lib/utils'

export interface FloatingNavItem {
  id: string
  label: string
  icon: AppIcon
  active: boolean
  /** A real link; without it the item is a button running `onClick`. */
  to?: string
  replace?: boolean
  onClick?: MouseEventHandler<HTMLElement>
  /** A small red count on the icon (downloads running). */
  badge?: number
  /** Shown instead of the icon (the signed-in account's picture). */
  avatar?: string
}

interface FloatingNavProps {
  items: FloatingNavItem[]
  label: string
  /** Where it stops showing — `md:hidden` on the site, `lg:hidden` in the app. */
  className?: string
}

/** Unhurried: a soft spring that settles in about half a second, with only a hint of overshoot. */
const GLIDE = { type: 'spring', duration: 0.55, bounce: 0.12 } as const

/**
 * The phone's bottom navigation: a frosted pill floating above the content.
 * The current destination is a white capsule with its icon (solid) and name;
 * the others are round glass buttons holding just the icon. Moving between
 * them glides: the capsule slides to the new place (a shared layout
 * animation), the pill and its neighbours ease into their new widths, and the
 * name fades in once there's room for it.
 *
 * Needs Motion's layout features: the app's LazyMotion provides them, and the
 * website's MobileNav wraps this in one.
 */
export function FloatingNav({ items, label, className }: FloatingNavProps) {
  return (
    // layoutScroll on a fixed element makes Motion measure everything inside it
    // against the screen, not the page. Otherwise a new screen scrolling to the
    // top reads as the bar moving: its buttons drop off the screen and glide
    // back, and a second tap on Search hits what's behind them
    <m.div
      layoutScroll
      className={cn('pointer-events-none fixed inset-x-0 z-50 flex justify-center', className)}
      style={{ bottom: 'calc(var(--sab, env(safe-area-inset-bottom, 0px)) + 12px)' }}
    >
      <m.nav
        layout
        transition={GLIDE}
        aria-label={label}
        className="liquid-glass pointer-events-auto flex items-center gap-1.5 rounded-full p-1.5"
        style={{ borderRadius: 9999 }}
      >
        {items.map((item) => {
          const Icon = item.icon
          const linkClass = cn(
            'relative z-10 flex h-11 items-center justify-center rounded-full outline-none transition-colors duration-300 active:scale-95',
            'focus-visible:ring-2 focus-visible:ring-white/80',
            item.active
              ? 'gap-2 px-[18px] text-[15px] font-semibold leading-none text-black'
              : 'liquid-glass w-11 text-white/90 [backdrop-filter:none]'
          )
          const content = (
            <>
              <m.span layout="position" transition={GLIDE} className="relative flex">
                {item.avatar ? (
                  <img src={item.avatar} alt="" referrerPolicy="no-referrer" className="h-[26px] w-[26px] rounded-full object-cover" />
                ) : (
                  <Icon className={cn('h-[22px] w-[22px]', item.active && 'fill-black')} strokeWidth={item.active ? 2 : 1.8} />
                )}
                {!!item.badge && item.badge > 0 && (
                  <span className="absolute -right-2 -top-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold leading-none text-white">
                    {item.badge}
                  </span>
                )}
              </m.span>
              {item.active && (
                <m.span
                  layout="position"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.3, delay: 0.12, ease: 'easeOut' }}
                >
                  {item.label}
                </m.span>
              )}
            </>
          )
          const ariaProps = { 'aria-current': item.active ? ('page' as const) : undefined, 'aria-label': item.active ? undefined : item.label }
          return (
            <m.div key={item.id} layout transition={GLIDE} className="relative rounded-full" style={{ borderRadius: 9999 }}>
              {item.active && (
                <m.span layoutId="floating-nav-pill" transition={GLIDE} className="absolute inset-0 rounded-full bg-white" style={{ borderRadius: 9999 }} />
              )}
              {item.to ? (
                <Link to={item.to} replace={item.replace} onClick={item.onClick} className={linkClass} {...ariaProps}>
                  {content}
                </Link>
              ) : (
                <button type="button" onClick={item.onClick} className={linkClass} {...ariaProps}>
                  {content}
                </button>
              )}
            </m.div>
          )
        })}
      </m.nav>
    </m.div>
  )
}
