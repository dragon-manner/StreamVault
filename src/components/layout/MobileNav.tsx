import { Heart, Home, Search } from '@/components/icons'
import { MediaMode } from '@/lib/config'
import { LazyMotion, MotionConfig } from 'framer-motion'
import { FloatingNav } from './FloatingNav'
import { useLocation, useNavigate } from 'react-router-dom'

/** Motion's layout engine, fetched when the bar first shows: the website doesn't carry it in its main bundle. */
const loadMotionFeatures = () => import('framer-motion').then((mod) => mod.domMax)

interface MobileNavProps {
  onModeChange: (mode: MediaMode) => void
  /** Opens the header search field. Omitted on pages that have no search. */
  onSearchOpen?: () => void
  searchOpen?: boolean
}

/**
 * Bottom tab bar (< md).
 *
 * Only destinations live here — Home, Search, My List. Browsing
 * *categories* (Movies / TV / Anime / Docs) moved to the pill row in the header,
 * because six equal-weight targets across a 390px screen left every one of
 * them under the 44px minimum and read as a toolbar rather than navigation.
 */
export function MobileNav({ onModeChange, onSearchOpen, searchOpen = false }: MobileNavProps) {
  const location = useLocation()
  const navigate = useNavigate()

  const isFavorites = location.pathname === '/favorites'
  const isHome = !isFavorites && !searchOpen

  /** `to` renders a real anchor — the rest stay buttons (they change state). */
  const tabs: Array<{
    id: string
    label: string
    icon: typeof Home
    isActive: boolean
    to?: string
    action?: () => void
  }> = [
    {
      id: 'home',
      label: 'Home',
      icon: Home,
      isActive: isHome,
      action: () => {
        onModeChange('home')
        window.scrollTo({ top: 0, behavior: 'smooth' })
      },
    },
    {
      id: 'search',
      label: 'Search',
      icon: Search,
      isActive: searchOpen,
      action: () => {
        if (onSearchOpen) onSearchOpen()
        // No search on this page — send the user to the one that has it
        else navigate('/', { state: { openSearch: true } })
      },
    },
    {
      id: 'favorites',
      label: 'My List',
      icon: Heart,
      isActive: isFavorites,
      to: '/favorites',
    },
  ]

  return (
    <LazyMotion features={loadMotionFeatures}>
      <MotionConfig reducedMotion="user">
        <FloatingNav
          label="Mobile navigation"
          className="md:hidden"
          items={tabs.map((tab) => ({
            id: tab.id,
            label: tab.label,
            icon: tab.icon,
            active: tab.isActive,
            to: tab.to,
            onClick: tab.action ? () => tab.action?.() : undefined,
          }))}
        />
      </MotionConfig>
    </LazyMotion>
  )
}
