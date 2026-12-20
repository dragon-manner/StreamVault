import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth0 } from '@auth0/auth0-react'
import { AnimatePresence, m } from 'framer-motion'
import { BookOpen, Brain, Dice5, Flame, Gem, Ghost, Heart, HeartPulse, Info, Laugh, Play, Sparkles, Star, Sun, type LucideProps } from 'lucide-react'
import type { Media } from '@/lib/config'
import { genreNames } from '@/lib/genres'
import { cn } from '@/lib/utils'
import { EASE_OUT, spring } from '@app/lib/motion'
import { usePremiumIntent } from '@app/lib/premiumHeadStart'
import {
  FILMS_ONLY,
  SurpriseError,
  closeSurprise,
  fetchSurprise,
  markOffered,
  pickKey,
  readSurprisePrefs,
  saveSurprisePrefs,
  type SurpriseKind,
  type SurpriseMood,
  type SurprisePick,
} from '@app/lib/surprise'
import { Button, SegmentedControl } from './kit'
import { FadeImg, tmdbImg } from './media'
import { Sheet } from './Sheet'

const MOODS: { id: SurpriseMood; label: string; icon: ComponentType<LucideProps> }[] = [
  { id: 'any', label: 'Anything', icon: Dice5 },
  { id: 'laugh', label: 'Make me laugh', icon: Laugh },
  { id: 'thrill', label: 'Edge of my seat', icon: HeartPulse },
  { id: 'mind', label: 'Mind-bending', icon: Brain },
  { id: 'feelgood', label: 'Feel-good', icon: Sun },
  { id: 'action', label: 'Action', icon: Flame },
  { id: 'scary', label: 'Scare me', icon: Ghost },
  { id: 'romance', label: 'Romance', icon: Heart },
  { id: 'real', label: 'Real stories', icon: BookOpen },
  { id: 'gem', label: 'Hidden gems', icon: Gem },
]

const KINDS: { id: SurpriseKind; label: string }[] = [
  { id: 'any', label: 'Anything' },
  { id: 'movie', label: 'Films' },
  { id: 'tv', label: 'Series' },
]

type State =
  | { status: 'loading' }
  | { status: 'ready'; picks: SurprisePick[]; index: number }
  | { status: 'empty' }
  | { status: 'error'; message: string }

/** "Surprise me": always mounted by App while open; the buttons call openSurprise(). */
export function SurpriseSheet({ open }: { open: boolean }) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && closeSurprise()} title="Surprise me" description="Pick a mood — we’ll find something for you">
      <SurpriseBody />
    </Sheet>
  )
}

function SurpriseBody() {
  const navigate = useNavigate()
  const { isAuthenticated, getAccessTokenSilently } = useAuth0()
  const [prefs, setPrefs] = useState(readSurprisePrefs)
  const [state, setState] = useState<State>({ status: 'loading' })
  /** Turns of the dice: each "another" spins it once more. */
  const [rolls, setRolls] = useState(0)
  const request = useRef(0)

  const load = useCallback(
    async (mood: SurpriseMood, kind: SurpriseKind) => {
      const id = ++request.current
      setState({ status: 'loading' })
      try {
        const token = isAuthenticated ? await getAccessTokenSilently().catch(() => undefined) : undefined
        const picks = await fetchSurprise({ mood, kind, token })
        if (id !== request.current) return
        if (picks.length === 0) return setState({ status: 'empty' })
        markOffered(picks[0])
        setState({ status: 'ready', picks, index: 0 })
      } catch (err) {
        if (id !== request.current) return
        setState({ status: 'error', message: err instanceof SurpriseError ? err.message : 'Something went wrong. Try again.' })
      }
    },
    [isAuthenticated, getAccessTokenSilently]
  )

  // On opening (the body mounts with the sheet), and again if sign-in settles meanwhile — for
  // what's picked then; changes the viewer makes load from their own handlers
  const current = useRef(prefs)
  current.current = prefs
  useEffect(() => {
    void load(current.current.mood, current.current.kind)
  }, [load])

  const choose = (next: { mood: SurpriseMood; kind: SurpriseKind }) => {
    // Horror and romance have no series on TMDB's side
    const fixed = FILMS_ONLY.has(next.mood) && next.kind === 'tv' ? { ...next, kind: 'movie' as const } : next
    setPrefs(fixed)
    saveSurprisePrefs(fixed)
    setRolls((r) => r + 1)
    void load(fixed.mood, fixed.kind)
  }

  const another = () => {
    setRolls((r) => r + 1)
    if (state.status === 'ready' && state.index + 1 < state.picks.length) {
      markOffered(state.picks[state.index + 1])
      setState({ ...state, index: state.index + 1 })
    } else {
      void load(prefs.mood, prefs.kind)
    }
  }

  const pick = state.status === 'ready' ? state.picks[state.index] : null

  return (
    <div className="flex flex-col gap-4 pt-1">
      <div role="group" aria-label="Mood" className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:flex-wrap lg:px-0">
        {MOODS.map(({ id, label, icon: Icon }) => {
          const active = prefs.mood === id
          return (
            <button
              key={id}
              type="button"
              aria-pressed={active}
              onClick={() => !active && choose({ ...prefs, mood: id })}
              className={cn(
                'press flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13.5px] font-semibold transition-colors',
                active ? 'bg-white text-black' : 'bg-fill text-white/85 hover:bg-white/15'
              )}
            >
              <Icon className="h-4 w-4" strokeWidth={2.2} />
              {label}
            </button>
          )
        })}
      </div>

      <SegmentedControl
        layoutId="surprise-kind"
        options={KINDS.map((k) => ({ ...k, label: k.id === 'tv' && FILMS_ONLY.has(prefs.mood) ? <span className="opacity-40">{k.label}</span> : k.label }))}
        value={prefs.kind}
        onChange={(kind) => kind !== prefs.kind && choose({ ...prefs, kind })}
      />

      <div className="relative min-h-[260px]">
        <AnimatePresence mode="popLayout" initial={false}>
          {pick ? (
            <PickCard key={pickKey(pick)} pick={pick} />
          ) : state.status === 'loading' ? (
            <m.div key="loading" exit={{ opacity: 0 }} transition={{ duration: 0.15 }} aria-label="Finding something" role="status">
              <div className="skeleton aspect-video rounded-[14px]" />
              <div className="skeleton mt-3.5 h-3 w-1/2 rounded-full" />
              <div className="skeleton mt-3 h-2.5 w-full rounded-full" />
              <div className="skeleton mt-2 h-2.5 w-4/5 rounded-full" />
            </m.div>
          ) : (
            <m.div key={state.status} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex min-h-[260px] flex-col items-center justify-center px-6 text-center">
              <Dice5 className="mb-3 h-10 w-10 text-label-2" strokeWidth={1.6} />
              <p className="t-headline">{state.status === 'empty' ? 'Nothing new in this mood' : 'Couldn’t get a pick'}</p>
              <p className="t-subhead mt-1 text-label-2">
                {state.status === 'empty' ? 'You’ve seen what we had — try another mood or kind.' : state.status === 'error' ? state.message : ''}
              </p>
              <Button variant="gray" size="sm" className="mt-4" onClick={() => (state.status === 'empty' ? choose({ mood: 'any', kind: 'any' }) : void load(prefs.mood, prefs.kind))}>
                {state.status === 'empty' ? 'Surprise me with anything' : 'Try again'}
              </Button>
            </m.div>
          )}
        </AnimatePresence>
      </div>

      {/* Held at the sheet's foot: on a short screen (a TV's 720) the card scrolls, the buttons don't */}
      <div className="sticky -bottom-6 z-10 -mx-4 -mb-6 flex gap-2.5 bg-[#1b1b1f] px-4 pb-6 pt-3 shadow-[0_-12px_16px_-8px_#1b1b1f]">
        {pick ? (
          <PlayButton pick={pick} onPlay={() => {
            closeSurprise()
            navigate(`/watch/${pick.mediaType}/${pick.tmdbId}`)
          }} />
        ) : (
          <Button className="flex-1" disabled>
            <Play className="fill-current" /> Play
          </Button>
        )}
        <Button
          variant="gray"
          disabled={!pick}
          onClick={() => {
            if (!pick) return
            closeSurprise()
            navigate(`/title/${pick.mediaType}/${pick.tmdbId}`, { state: { preview: asMedia(pick) } })
          }}
        >
          <Info /> Details
        </Button>
        <Button variant="gray" onClick={another} disabled={state.status === 'loading'} aria-label="Another one" title="Another one">
          <m.span animate={{ rotate: rolls * 360 }} transition={spring} className="flex">
            <Dice5 />
          </m.span>
          <span className="hidden sm:inline">Another</span>
        </Button>
      </div>
    </div>
  )
}

function PlayButton({ pick, onPlay }: { pick: SurprisePick; onPlay: () => void }) {
  // Premium starts getting the film ready the moment Play is reached for
  const intent = usePremiumIntent({ kind: pick.mediaType, id: pick.tmdbId })
  return (
    <Button className="flex-1" onClick={onPlay} {...intent} data-tv-autofocus>
      <Play className="fill-current" /> Play
    </Button>
  )
}

/** The pick: its artwork, what it is, and why it was picked. */
function PickCard({ pick }: { pick: SurprisePick }) {
  const year = pick.releaseDate.slice(0, 4)
  const meta = [pick.mediaType === 'tv' ? 'Series' : 'Film', year, genreNames(pick.genreIds, 2).join(', ')].filter(Boolean).join(' · ')
  return (
    <m.article
      initial={{ opacity: 0, x: 28 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -28 }}
      transition={{ duration: 0.3, ease: EASE_OUT }}
      aria-live="polite"
    >
      <div className="skeleton relative aspect-video overflow-hidden rounded-[14px]">
        <FadeImg src={tmdbImg(pick.backdropPath, 'w780')} className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-4">
          <h3 className="t-title2 line-clamp-2 [text-shadow:0_1px_12px_rgb(0_0_0/0.5)]">{pick.title}</h3>
          <p className="t-footnote mt-0.5 flex items-center gap-1.5 text-white/75">
            {meta}
            {pick.voteAverage > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <Star className="h-3 w-3 fill-ios-yellow text-ios-yellow" />
                {pick.voteAverage.toFixed(1)}
              </>
            )}
          </p>
        </div>
      </div>
      <p className="t-footnote mt-3 flex items-center gap-1.5 font-semibold text-tint">
        <Sparkles className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{pick.reason}</span>
      </p>
      {pick.overview && <p className="t-subhead mt-1.5 line-clamp-3 text-label-2">{pick.overview}</p>}
    </m.article>
  )
}

/** What the title page opens on before its details arrive (TitleLink's preview). */
function asMedia(pick: SurprisePick): Media {
  return {
    id: pick.tmdbId,
    title: pick.mediaType === 'movie' ? pick.title : undefined,
    name: pick.mediaType === 'tv' ? pick.title : undefined,
    poster_path: pick.posterPath,
    backdrop_path: pick.backdropPath,
    overview: pick.overview,
    vote_average: pick.voteAverage,
    release_date: pick.mediaType === 'movie' ? pick.releaseDate : undefined,
    first_air_date: pick.mediaType === 'tv' ? pick.releaseDate : undefined,
    media_type: pick.mediaType,
    genre_ids: pick.genreIds,
  }
}
