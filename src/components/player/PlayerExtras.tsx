/**
 * The Premium player's Netflix-style extras, drawn by PlayerControls:
 * brightness (a settings page, and the readout while a finger drags it),
 * Skip Intro / Skip Recap, the "You're watching" screen of a paused film,
 * "Are you still watching?", and the touch-screen lock.
 */

import { LockOpen, SkipForward, Sun, SunDim } from '@/components/icons'
import type { PlayerBrightness } from '@/hooks/usePlayerBrightness'
import { brightnessPercent } from '@/lib/playerBrightness'
import { cn } from '@/lib/utils'
import { MenuHeader } from './PlayerMenuParts'

const smallButton =
  'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/80 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70'

/**
 * The brightness control itself: a slider, a step either way, the level, and
 * back to normal. `swipeHint`: the player also takes a swipe for it.
 */
export function BrightnessControl({ brightness, swipeHint = false }: { brightness: PlayerBrightness; swipeHint?: boolean }) {
  const { level, range, set, reset, isDefault, mode } = brightness
  const fill = ((level - range.min) / (range.max - range.min)) * 100
  return (
    <div className="px-3 pb-3 pt-1">
      <div className="flex items-center gap-1.5">
        <button onClick={() => set(level - range.step * 2)} aria-label="Dimmer" title="Dimmer" className={smallButton}>
          <SunDim className="h-5 w-5" />
        </button>
        <input
          type="range"
          min={range.min}
          max={range.max}
          step={range.step}
          value={level}
          onChange={(e) => set(Number(e.target.value))}
          aria-label="Brightness"
          aria-valuetext={brightnessPercent(level)}
          className="player-volume min-w-0 flex-1"
          style={{ ['--player-volume' as string]: `${fill}%` }}
        />
        <button onClick={() => set(level + range.step * 2)} aria-label="Brighter" title="Brighter" className={smallButton}>
          <Sun className="h-5 w-5" />
        </button>
      </div>
      <div className="mt-1.5 flex items-center justify-between px-1 text-xs">
        <span className="tabular-nums text-white/70">{brightnessPercent(level)}</span>
        {!isDefault && (
          <button onClick={reset} className="rounded px-1.5 py-0.5 font-semibold text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70">
            {mode === 'screen' ? 'Use system brightness' : 'Reset to 100%'}
          </button>
        )}
      </div>
      <p className="mt-2 px-1 text-[11px] leading-snug text-white/45">
        {mode === 'screen'
          ? `Your screen’s brightness while the player is open.${swipeHint ? ' Swipe up or down on the left of the picture too.' : ''}`
          : 'Lifts dark scenes or dims the picture — 100% is as filmed.'}
      </p>
    </div>
  )
}

/** The settings menu's Brightness page. */
export function BrightnessPage({ brightness, onBack }: { brightness: PlayerBrightness; onBack: () => void }) {
  return (
    <>
      <MenuHeader title={brightness.mode === 'screen' ? 'Screen brightness' : 'Brightness'} onBack={onBack} />
      <BrightnessControl brightness={brightness} swipeHint />
    </>
  )
}

/** The level while a finger drags it (left side of the picture). */
export function BrightnessHud({ brightness }: { brightness: PlayerBrightness }) {
  const { level, range } = brightness
  const fill = (level - range.min) / (range.max - range.min)
  return (
    <div
      role="status"
      aria-label={`Brightness ${brightnessPercent(level)}`}
      className="pointer-events-none absolute left-[max(1.25rem,env(safe-area-inset-left,0px))] top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-2 rounded-full bg-black/65 px-2 py-3 text-white"
    >
      <Sun className="h-5 w-5" />
      <div className="relative h-28 w-1.5 overflow-hidden rounded-full bg-white/25">
        <div className="absolute inset-0 origin-bottom bg-white" style={{ transform: `scaleY(${fill})` }} />
      </div>
      <span className="text-[11px] font-semibold tabular-nums">{brightnessPercent(level)}</span>
    </div>
  )
}

/** Netflix's "Skip Intro": over the bottom-right of the picture while the intro (or recap) plays. */
export function SkipButton({ label, onSkip }: { label: string; onSkip: () => void }) {
  return (
    <button
      onClick={onSkip}
      data-tv-initial
      className="player-skip pointer-events-auto flex shrink-0 items-center gap-2 rounded-md border border-white/75 bg-black/60 px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition-colors hover:bg-white hover:text-black focus-visible:bg-white focus-visible:text-black focus-visible:outline-none"
    >
      <SkipForward className="h-4 w-4 fill-current" />
      {label}
    </button>
  )
}

/** A film paused for a while: what it is, over a darkened picture — until the viewer moves. */
export function PauseInfo({ title, subtitle, overview }: { title: string; subtitle?: string; overview?: string }) {
  return (
    <div className="player-pause-info pointer-events-none absolute inset-0 z-[15] flex items-center bg-gradient-to-r from-black/90 via-black/55 to-black/10 pl-[max(8%,env(safe-area-inset-left,0px))] pr-[8%]">
      <div className="max-w-2xl">
        <p className="text-sm font-medium text-white/60 sm:text-base">You’re watching</p>
        <p className="mt-2 text-3xl font-bold leading-tight text-white sm:text-5xl">{title}</p>
        {subtitle && <p className="mt-3 text-lg font-semibold text-white/85 sm:text-xl">{subtitle}</p>}
        {overview && <p className="mt-4 line-clamp-4 text-base leading-relaxed text-white/75 sm:text-lg">{overview}</p>}
        <p className="mt-6 text-sm text-white/50">Paused</p>
      </div>
    </div>
  )
}

/** After a few episodes in a row with nobody touching anything: ask before playing on. */
export function StillWatchingCard({ title, onContinue, onStop }: { title?: string; onContinue: () => void; onStop: () => void }) {
  return (
    <div role="dialog" aria-label="Are you still watching?" className="absolute inset-0 z-40 flex items-center justify-center bg-black/85 px-6">
      <div className="max-w-md text-center">
        <p className="text-2xl font-bold text-white sm:text-3xl">Are you still watching{title ? ` ${title}` : ''}?</p>
        <p className="mt-2 text-sm text-white/60">The next episode waits until you say so.</p>
        <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:justify-center">
          <button
            autoFocus
            data-tv-autofocus
            onClick={onContinue}
            className="rounded-md bg-white px-6 py-3 font-semibold text-black transition-colors hover:bg-white/90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/40"
          >
            Continue watching
          </button>
          <button
            onClick={onStop}
            className="rounded-md bg-white/15 px-6 py-3 font-semibold text-white transition-colors hover:bg-white/25 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/40"
          >
            I’m done
          </button>
        </div>
      </div>
    </div>
  )
}

/** The touch lock: the picture takes no taps; one tap shows the way out for a few seconds. */
export function LockedOverlay({ hint, onTap, onUnlock }: { hint: boolean; onTap: () => void; onUnlock: () => void }) {
  return (
    <div className="absolute inset-0 z-40" onPointerUp={(e) => e.target === e.currentTarget && onTap()} data-testid="player-locked">
      <button
        onClick={onUnlock}
        aria-label="Unlock screen"
        tabIndex={hint ? 0 : -1}
        className={cn(
          'absolute left-1/2 top-[max(1rem,env(safe-area-inset-top,0px))] flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/70 px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition-opacity duration-200',
          hint ? 'opacity-100' : 'pointer-events-none opacity-0'
        )}
      >
        <LockOpen className="h-4 w-4" />
        Screen locked · Tap to unlock
      </button>
    </div>
  )
}

