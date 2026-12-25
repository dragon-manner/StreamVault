import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AnimatePresence, m } from 'framer-motion'
import { CircleAlert, Film, Library, Loader2, Plus, Search, Server, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Row } from '@app/components/media'
import { Button, CircleButton, EmptyState, ListRow, ListSection, NavBar } from '@app/components/kit'
import { Sheet } from '@app/components/Sheet'
import { useStagedCount } from '@app/lib/hooks'
import { EASE_OUT, spring } from '@app/lib/motion'
import { LibraryCard } from '@app/library/LibraryCard'
import { ConnectSheet } from '@app/library/ConnectSheet'
import { ARCHIVE_SOURCE_ID } from '@app/library/archive'
import { removeServer, useServers, useSources } from '@app/library/connections'
import { LibraryError, type LibraryItem, type LibraryShelf, type LibrarySource, type ServerConnection } from '@app/library/types'

const CARD_W = 'w-[124px] sm:w-[136px] lg:w-[168px] 2xl:w-[188px]'
const GRID = 'grid grid-cols-3 gap-x-2.5 gap-y-5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 lg:gap-x-4 2xl:grid-cols-8'

/** What the viewer has to watch: their own servers' films and shows, and the Internet Archive's public-domain ones. */
export function LibraryScreen() {
  const sources = useSources()
  const servers = useServers()
  const [params, setParams] = useSearchParams()
  const [connecting, setConnecting] = useState(false)
  const [managing, setManaging] = useState<ServerConnection | null>(null)
  const source = sources.find((s) => s.id === params.get('from')) ?? sources[0]
  const [text, setText] = useState('')
  const query = useSettled(text.trim(), 350)

  return (
    <div className="pb-tabbar pt-page">
      <NavBar
        title="Library"
        actions={
          <CircleButton label="Add a server" onClick={() => setConnecting(true)}>
            <Plus className="h-5 w-5" strokeWidth={2.4} />
          </CircleButton>
        }
      />
      <div className="mb-6 px-4 lg:mb-8 lg:px-12">
        <div className="mb-4 flex items-center gap-3 lg:mb-6">
          <h1 className="t-large flex-1 lg:text-[34px] lg:leading-[40px] lg:tracking-[-0.02em]">Library</h1>
          <Button variant="gray" onClick={() => setConnecting(true)} className="max-lg:hidden">
            <Plus /> Add a Server
          </Button>
        </div>

        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <SearchField value={text} onChange={setText} />
          <div role="tablist" aria-label="Where from" className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:px-0">
            {sources.map((s) => {
              const active = s.id === source.id
              return (
                <button
                  key={s.id}
                  role="tab"
                  aria-selected={active}
                  onClick={() => setParams({ from: s.id }, { replace: true })}
                  className={cn('press relative z-0 flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-[14px] font-semibold transition-colors lg:h-11', active ? 'text-black' : 'bg-fill text-white/80 hover:text-white')}
                >
                  {active && <m.span layoutId="library-source" transition={spring} className="absolute inset-0 -z-10 rounded-full bg-white" />}
                  {s.kind === 'archive' ? <Film className="h-4 w-4" /> : <Server className="h-4 w-4" />}
                  {s.name}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {servers.length === 0 && !query && <ConnectCard onConnect={() => setConnecting(true)} />}

      <AnimatePresence mode="wait">
        <m.div key={`${source.id}:${query ? 'search' : 'home'}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
          {query ? <Results source={source} query={query} /> : <Shelves source={source} onClassics={() => setParams({ from: ARCHIVE_SOURCE_ID }, { replace: true })} onManage={() => setManaging(servers.find((s) => s.id === source.id) ?? null)} onReconnect={() => setConnecting(true)} />}
        </m.div>
      </AnimatePresence>

      <ConnectSheet open={connecting} onOpenChange={setConnecting} />
      <Sheet open={!!managing} onOpenChange={(open) => !open && setManaging(null)} title={managing?.name ?? ''} description={managing?.userName ? `Signed in as ${managing.userName}` : undefined}>
        <ListSection footer="Only this device forgets it. Nothing on the server changes." className="mb-0">
          <ListRow
            destructive
            label="Remove from This Device"
            accessory="none"
            onClick={() => {
              if (managing) removeServer(managing.id)
              setManaging(null)
              setParams({}, { replace: true })
            }}
          />
        </ListSection>
      </Sheet>
    </div>
  )
}

/** `value`, once it has stood still for `ms`. */
function useSettled(value: string, ms: number): string {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), value ? ms : 0)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

function SearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="flex h-11 items-center gap-2 rounded-full bg-fill px-3.5 lg:w-[320px] lg:shrink-0">
      <Search className="h-[18px] w-[18px] shrink-0 text-label-2" strokeWidth={2.2} />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search this library"
        aria-label="Search this library"
        className="t-body h-full min-w-0 flex-1 bg-transparent caret-tint outline-none placeholder:text-label-2"
        enterKeyHint="search"
        autoCorrect="off"
        spellCheck={false}
      />
      {value && (
        <button type="button" onClick={() => onChange('')} aria-label="Clear" className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/25 text-black">
          <X className="h-3 w-3" strokeWidth={3} />
        </button>
      )}
    </label>
  )
}

function ConnectCard({ onConnect }: { onConnect: () => void }) {
  return (
    <m.section initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: EASE_OUT }} className="glass-card mx-4 mb-9 flex flex-col gap-5 rounded-[18px] p-5 sm:flex-row sm:items-center lg:mx-12 lg:p-6">
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[13px] bg-white/[0.07]">
        <Library className="h-6 w-6" strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="t-title3">Watch your own films here</h2>
        <p className="t-subhead mt-1 max-w-[52ch] text-label-2">Connect Jellyfin or Plex and everything on your server plays right here, in StreamVault’s own player.</p>
      </div>
      <Button onClick={onConnect} className="max-sm:w-full">
        Add a Server
      </Button>
    </m.section>
  )
}

function Shelves({ source, onClassics, onManage, onReconnect }: { source: LibrarySource; onClassics: () => void; onManage: () => void; onReconnect: () => void }) {
  const { data, error, isPending, refetch } = useQuery<LibraryShelf[]>({
    queryKey: ['library-shelves', source.id],
    queryFn: () => source.shelves(),
    // A server's own "Continue Watching" moves as its other apps play; the Archive's shelves hardly ever
    staleTime: source.kind === 'archive' ? 60 * 60_000 : 30_000,
    // The app's queries don't by default (lib/queryClient)
    refetchOnMount: true,
    // Asking a server that's off again only doubles the wait
    retry: (count, err) => count < 1 && !(err instanceof LibraryError && (err.code === 'signed-out' || err.code === 'offline')),
  })
  const count = useStagedCount(data?.length ?? 0)

  if (isPending) {
    return (
      <>
        {source.kind !== 'archive' && <SlowNote name={source.name} onClassics={onClassics} />}
        <ShelfSkeletons />
      </>
    )
  }
  const signedOut = error instanceof LibraryError && error.code === 'signed-out'
  // Signed out, what was loaded before can't be played any more either
  if (error && (!data || signedOut)) {
    return (
      <EmptyState
        icon={<CircleAlert />}
        title={signedOut ? 'Signed out' : `Can’t open ${source.name}`}
        text={error instanceof Error ? error.message : 'Try again in a moment.'}
        action={
          <div className="flex gap-2.5">
            <Button variant="tinted" onClick={() => (signedOut ? onReconnect() : void refetch())}>
              {signedOut ? 'Connect Again' : 'Try Again'}
            </Button>
            {source.kind !== 'archive' && (
              <Button variant="gray" onClick={onManage}>
                Server Options
              </Button>
            )}
          </div>
        }
      />
    )
  }
  if (!data?.length) return <EmptyState icon={<Film />} title="Nothing here yet" text={`Films and shows you add to ${source.name} show up here.`} />
  return (
    <>
      {error && (
        <div role="status" className="t-footnote mx-4 mb-6 flex items-center gap-3 rounded-[12px] bg-fill px-4 py-3 text-white/80 lg:mx-12">
          <span className="flex-1">Can’t reach {source.name} right now.</span>
          <button onClick={() => void refetch()} className="font-semibold text-tint">
            Try Again
          </button>
        </div>
      )}
      {data.slice(0, count).map((shelf) => (
        <Row key={shelf.id} title={shelf.title}>
          {shelf.items.map((item) => (
            <LibraryCard key={item.id} item={item} className={CARD_W} />
          ))}
        </Row>
      ))}
      {source.id === ARCHIVE_SOURCE_ID ? (
        <p className="t-footnote px-4 text-label-2 lg:px-12">Public-domain and openly licensed films, streamed from the Internet Archive.</p>
      ) : (
        <div className="px-4 lg:px-12">
          <Button variant="gray" size="sm" onClick={onManage}>
            Server Options
          </Button>
        </div>
      )}
    </>
  )
}

const SLOW_AFTER_MS = 2500

/** A server that takes its time (or is off) doesn't hold the viewer up: there's something to watch meanwhile. */
function SlowNote({ name, onClassics }: { name: string; onClassics: () => void }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS)
    return () => clearTimeout(timer)
  }, [])
  if (!slow) return null
  return (
    <m.div role="status" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="t-footnote mx-4 mb-6 flex items-center gap-3 rounded-[12px] bg-fill px-4 py-3 text-white/80 lg:mx-12">
      <span className="flex-1">{name} is taking a while to answer.</span>
      <button onClick={onClassics} className="font-semibold text-tint">
        Browse Classics
      </button>
    </m.div>
  )
}

function ShelfSkeletons() {
  return (
    <div aria-hidden="true">
      {[0, 1].map((row) => (
        <div key={row} className="mb-8 px-4 lg:px-12">
          <div className="skeleton mb-3 h-6 w-44 rounded-lg" />
          <div className="flex gap-2.5 overflow-hidden lg:gap-4">
            {Array.from({ length: 10 }, (_, i) => (
              <div key={i} className={cn('skeleton aspect-[2/3] shrink-0 rounded-[10px]', CARD_W)} />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function Results({ source, query }: { source: LibrarySource; query: string }) {
  const { data, error, isPending, refetch } = useQuery<LibraryItem[]>({ queryKey: ['library-search', source.id, query], queryFn: () => source.search(query), staleTime: 5 * 60_000, retry: 1 })
  if (isPending)
    return (
      <div className="flex justify-center pt-24">
        <Loader2 className="h-7 w-7 animate-spin text-label-2" />
      </div>
    )
  if (error)
    return (
      <EmptyState
        icon={<CircleAlert />}
        title="Search didn’t work"
        text={error instanceof Error ? error.message : 'Try again in a moment.'}
        action={
          <Button variant="tinted" onClick={() => void refetch()}>
            Try Again
          </Button>
        }
      />
    )
  if (data.length === 0) return <EmptyState icon={<Search />} title={`No “${query}”`} text={`It isn’t in ${source.name}. Try another word from the title.`} />
  return (
    <div className={cn(GRID, 'px-4 lg:px-12')}>
      {data.map((item) => (
        <LibraryCard key={item.id} item={item} />
      ))}
    </div>
  )
}
