import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Header } from './Header'
import { MobileNav } from './MobileNav'
import { MODE_PATHS } from '@/lib/config'

/** The site's header and phone tab bar around a page that stands on its own (F1, franchises). */
export function PageChrome({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  return (
    <div className="flex min-h-screen flex-col">
      <Header
        onModeChange={(m) => navigate(MODE_PATHS[m])}
        // The header searches every title — the home page shows the results
        onSearch={(q) => navigate('/', { state: { search: q } })}
        searchQuery=""
        onClearSearch={() => {}}
        onLogoClick={() => navigate('/')}
      />
      <MobileNav onModeChange={(m) => navigate(MODE_PATHS[m])} />
      {children}
    </div>
  )
}
