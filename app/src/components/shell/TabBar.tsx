import { useLocation } from 'react-router-dom'
import { useAuth0 } from '@auth0/auth0-react'
import { CircleUserRound, Download, Flag, House, Search, type AppIcon } from '@/components/icons'
import { FloatingNav } from '@/components/layout/FloatingNav'
import { useDownloads } from '@app/downloads/store'
import { requestSearchFocus } from '@app/lib/searchFocus'

const HOME_PATHS = ['/', '/movies', '/tv', '/anime', '/documentaries']

interface Tab {
  to: string
  label: string
  icon: AppIcon
  match: (path: string) => boolean
}

const TABS: Tab[] = [
  { to: '/', label: 'Home', icon: House, match: (p) => HOME_PATHS.includes(p) || p.startsWith('/title') || p.startsWith('/service') || p.startsWith('/browse') },
  { to: '/search', label: 'Search', icon: Search, match: (p) => p === '/search' },
  { to: '/f1', label: 'F1', icon: Flag, match: (p) => p === '/f1' || p.startsWith('/f1/') },
  { to: '/downloads', label: 'Downloads', icon: Download, match: (p) => p === '/downloads' },
  { to: '/me', label: 'My Space', icon: CircleUserRound, match: (p) => ['/me', '/my-list', '/premium', '/admin'].includes(p) },
]

/**
 * The phone's navigation: a frosted pill floating above the page, always there
 * — five destinations, the current one a white capsule with its name.
 */
export function TabBar() {
  const { pathname } = useLocation()
  const { user, isAuthenticated } = useAuth0()
  const downloading = useDownloads().filter((d) => d.status === 'downloading').length

  return (
    <FloatingNav
      label="Main"
      className="lg:hidden"
      items={TABS.map((tab) => ({
        id: tab.to,
        label: tab.label,
        icon: tab.icon,
        active: tab.match(pathname),
        to: tab.to,
        replace: HOME_PATHS.includes(pathname) && tab.to === '/',
        // A second tap on Search puts the cursor in its field instead of navigating
        onClick:
          tab.to === '/search' && tab.match(pathname)
            ? (e: React.MouseEvent<HTMLElement>) => {
                e.preventDefault()
                requestSearchFocus()
              }
            : undefined,
        badge: tab.to === '/downloads' ? downloading : undefined,
        avatar: tab.to === '/me' && isAuthenticated ? user?.picture : undefined,
      }))}
    />
  )
}
