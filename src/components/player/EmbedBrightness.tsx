/**
 * Brightness for the embedded servers' players. Their frame is another
 * site's page, so the picture can't be reached inside it: the frame itself
 * is brightened or dimmed (a filter on it, only while it isn't 100%), or,
 * in the Android app, the screen's own brightness is set
 * (lib/playerBrightness). A button for the bar over (or under) the embed,
 * and a small panel beside it. The level is owned by the screen holding the
 * embed (usePlayerBrightness), which outlives a bar that hides itself.
 */

import { useEffect, useRef, useState } from 'react'
import { Sun } from '@/components/icons'
import type { PlayerBrightness } from '@/hooks/usePlayerBrightness'
import { brightnessPercent } from '@/lib/playerBrightness'
import { cn } from '@/lib/utils'
import { BrightnessControl } from './PlayerExtras'

interface EmbedBrightnessProps {
  /** The level, from usePlayerBrightness(<the embed's frame>). */
  brightness: PlayerBrightness
  buttonClassName?: string
  /** Show "Brightness" (and the level, when changed) beside the icon. */
  withLabel?: boolean
  /** Where the panel opens. */
  placement?: 'below' | 'above'
  /** Align the panel to the button's left or right edge. */
  align?: 'start' | 'end'
  onOpenChange?: (open: boolean) => void
}

export function EmbedBrightness({
  brightness,
  buttonClassName,
  withLabel = false,
  placement = 'below',
  align = 'start',
  onOpenChange,
}: EmbedBrightnessProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const changeRef = useRef(onOpenChange)
  changeRef.current = onOpenChange

  useEffect(() => {
    changeRef.current?.(open)
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const changed = !brightness.isDefault
  return (
    <div ref={rootRef} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Brightness"
        aria-expanded={open}
        title="Brightness"
        className={buttonClassName}
      >
        <Sun className={cn('h-[18px] w-[18px]', changed && 'text-amber-300')} />
        {withLabel && (
          <span className="hidden md:inline">{changed ? `Brightness ${brightnessPercent(brightness.level)}` : 'Brightness'}</span>
        )}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Brightness"
          className={cn(
            'absolute z-[320] w-[min(18rem,calc(100vw-2rem))] rounded-2xl bg-neutral-900/[0.97] pt-2 text-sm text-white shadow-2xl ring-1 ring-white/10',
            placement === 'below' ? 'top-full mt-2' : 'bottom-full mb-2',
            align === 'start' ? 'left-0' : 'right-0'
          )}
        >
          <p className="px-4 pb-1 font-semibold">{brightness.mode === 'screen' ? 'Screen brightness' : 'Brightness'}</p>
          <BrightnessControl brightness={brightness} />
        </div>
      )}
    </div>
  )
}
