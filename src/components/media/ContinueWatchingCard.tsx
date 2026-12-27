import { Play, X } from 'lucide-react'
import { getImageUrl } from '@/lib/api'
import type { WatchingEntry } from '@/lib/watching'

interface Props {
  entry: WatchingEntry
  onResume: () => void
  onRemove: () => void
}

/** 95 → "1h 35m" */
function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (!h) return `${m}m`
  return m ? `${h}h ${m}m` : `${h}h`
}

/** "42m left" — in per cent when nobody knows how long it is. */
function timeLeft({ media, item }: WatchingEntry): string {
  const runtime = item.mediaType === 'tv' ? media.episode_run_time?.[0] : media.runtime
  if (!runtime) return `${Math.max(1, Math.round((1 - item.progress) * 100))}% left`
  return `${formatMinutes(Math.max(1, Math.round((1 - item.progress) * runtime)))} left`
}

/** A wide card: the scene, how far in, and which episode. A click carries on from there. */
export function ContinueWatchingCard({ entry, onResume, onRemove }: Props) {
  const { media, item, upNext } = entry
  const title = media.title || media.name || 'Unknown'
  const episode = item.mediaType === 'tv' ? `S${item.season ?? 1} · E${item.episode ?? 1}` : null
  const note = upNext ? 'Next episode' : timeLeft(entry)

  return (
    <div data-testid="continue-card" className="group/card relative w-[66vw] max-w-[270px] shrink-0 md:w-[clamp(250px,21vw,400px)] md:max-w-none">
      <button
        onClick={onResume}
        aria-label={`Resume ${title}${episode ? `, ${episode}` : ''}`}
        className="block w-full rounded-xl text-left outline-none"
      >
        <span className="relative block aspect-video overflow-hidden rounded-xl bg-card ring-1 ring-inset ring-foreground/[0.06] group-focus-within/card:ring-2 group-focus-within/card:ring-foreground">
          <img
            src={getImageUrl(media.backdrop_path || media.poster_path, 'backdrop')}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition-transform duration-500 ease-out md:group-hover/card:scale-[1.04]"
            onError={(e) => {
              e.currentTarget.onerror = null
              e.currentTarget.src = '/placeholder.svg'
            }}
          />
          <span className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
          <span className="absolute inset-0 hidden items-center justify-center opacity-0 transition-opacity duration-200 md:flex md:group-hover/card:opacity-100">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/95 shadow-lg shadow-black/40">
              <Play className="ml-0.5 h-5 w-5 fill-black text-black" />
            </span>
          </span>
          <span className="absolute inset-x-3 bottom-3 flex items-center gap-2.5">
            <Play className="h-3.5 w-3.5 shrink-0 fill-white text-white" aria-hidden="true" />
            <span className="h-1 flex-1 overflow-hidden rounded-full bg-white/30">
              <span className="block h-full rounded-full bg-primary" style={{ width: upNext ? 0 : `${Math.max(3, item.progress * 100)}%` }} />
            </span>
          </span>
        </span>
        <span className="mt-2 block truncate px-0.5 text-sm font-semibold text-foreground">{title}</span>
        <span className="mt-0.5 block truncate px-0.5 text-[13px] text-muted-foreground">{[episode, note].filter(Boolean).join(' · ')}</span>
      </button>
      <button
        onClick={onRemove}
        aria-label={`Remove ${title} from Continue Watching`}
        title="Remove"
        className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white/90 transition-opacity hover:bg-black/80 focus-visible:opacity-100 md:opacity-0 md:group-hover/card:opacity-100"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}
