import { useQueryClient } from '@tanstack/react-query'
import { useAuth0 } from '@auth0/auth0-react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import type { Media } from '@/lib/config'
import { cn } from '@/lib/utils'
import { ContinueWatchingCard } from '@/components/media/ContinueWatchingCard'
import { CONTINUE_WATCHING_KEY, useContinueWatching, useWatchingAccount } from '@/hooks/useWatching'
import { useScrollArrows } from '@/hooks/useScrollArrows'
import { removeWatching, type WatchedItem, type WatchingEntry, type WatchingState } from '@/lib/watching'

interface Props {
  onMediaClick: (media: Media, season?: number, episode?: number, server?: string) => void
}

/**
 * What the viewer is in the middle of, last watched first — a show whose
 * episode they finished goes on to its next one. Drawn from this device at
 * once and kept there (lib/watching), so a slow server or a sign-in that ran
 * out doesn't take the row away.
 */
export function ContinueWatchingSection({ onMediaClick }: Props) {
  const queryClient = useQueryClient()
  const account = useWatchingAccount()
  const { loginWithRedirect } = useAuth0()
  const { entries, state } = useContinueWatching('site')
  const { ref: rowRef, showLeftButton, showRightButton, scrollBy } = useScrollArrows([entries])

  const remove = async (item: WatchedItem) => {
    const others = (e: WatchingEntry) => !(e.item.tmdbId === item.tmdbId && e.item.mediaType === item.mediaType)
    queryClient.setQueryData<{ entries: WatchingEntry[]; state: WatchingState }>(
      [CONTINUE_WATCHING_KEY, account.key, 'site'],
      (old) => old && { ...old, entries: old.entries.filter(others) }
    )
    // Its page doesn't offer to resume it either
    queryClient.setQueryData<WatchedItem[]>([CONTINUE_WATCHING_KEY, account.key, 'all'], (old) =>
      old?.filter((i) => !(i.tmdbId === item.tmdbId && i.mediaType === item.mediaType))
    )
    try {
      await removeWatching(account, item)
      toast.success('Removed from Continue Watching')
    } catch {
      toast.error('Couldn’t remove it just now — try again')
    } finally {
      void queryClient.invalidateQueries({ queryKey: [CONTINUE_WATCHING_KEY] })
    }
  }

  const signInAgain = state === 'signed-out' && (
    <div role="status" className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl bg-foreground/[0.05] px-4 py-3.5 ring-1 ring-inset ring-foreground/10">
      <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">
        Your sign-in has ended. What you watch is kept on this device until you sign in again.
      </p>
      <button
        onClick={() => void loginWithRedirect({ appState: { returnTo: '/' } })}
        className="h-10 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
      >
        Sign in again
      </button>
    </div>
  )
  // Nothing to continue: no section at all, rather than an empty heading
  if (entries.length === 0) return signInAgain || null

  return (
    <>
      {signInAgain}
      <section aria-labelledby="continue-watching" className="group/row relative mb-6 sm:mb-8">
        <h2 id="continue-watching" className="mb-2.5 text-[17px] font-semibold tracking-tight text-foreground sm:mb-4 sm:text-lg lg:text-[1.375rem]">
          Continue Watching
        </h2>

        {/* Row arrows — revealed by CSS group-hover, never by state (see useScrollArrows) */}
        {(['left', 'right'] as const).map((side) => (
          <div
            key={side}
            className={cn(
              'pointer-events-none absolute bottom-16 top-10 z-30 hidden items-center opacity-0 transition-opacity duration-300 md:flex',
              side === 'left' ? '-left-4' : '-right-4',
              (side === 'left' ? showLeftButton : showRightButton) && 'group-hover/row:opacity-100'
            )}
          >
            <button
              onClick={() => scrollBy(side)}
              className="pointer-events-auto text-white/70 drop-shadow-[0_0_6px_rgba(0,0,0,0.8)] transition-transform duration-200 hover:scale-125 hover:text-white"
              aria-label={side === 'left' ? 'Scroll left' : 'Scroll right'}
            >
              {side === 'left' ? <ChevronLeft className="h-12 w-12" /> : <ChevronRight className="h-12 w-12" />}
            </button>
          </div>
        ))}

        <div
          ref={rowRef}
          className="no-scrollbar -mx-[var(--sv-gutter)] flex gap-3 overflow-x-auto scroll-smooth px-[var(--sv-gutter)] pb-2 scroll-pl-[var(--sv-gutter)] lg:gap-4"
        >
          {entries.map((entry) => (
            <ContinueWatchingCard
              key={`${entry.item.mediaType}-${entry.item.tmdbId}`}
              entry={entry}
              onResume={() => onMediaClick(entry.media as Media, entry.item.season ?? undefined, entry.item.episode ?? undefined, entry.item.server ?? '')}
              onRemove={() => void remove(entry.item)}
            />
          ))}
        </div>
      </section>
    </>
  )
}
