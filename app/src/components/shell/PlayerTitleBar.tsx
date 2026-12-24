import type { ReactNode } from 'react'
import { ChevronLeft, Maximize } from 'lucide-react'
import { desktop } from '@app/native/platform'
import { useWindowState } from '@app/lib/hooks'
import { WindowButtons } from '@app/components/shell/WindowControls'

/** A desktop window that isn't full screen: the players keep a title bar above the picture. */
export function useWindowedDesktop(): boolean {
  const { fullscreen } = useWindowState()
  return !!desktop?.frameless && !fullscreen
}

/**
 * The players' title bar in a desktop window — every player, above the
 * picture and always there: it drags the window (double-click maximizes) and
 * carries Back, full screen and the window's buttons, whatever the player
 * under it is showing. `children` are the player's own buttons.
 */
export function PlayerTitleBar({ title, subtitle, onBack, children }: { title: string; subtitle?: ReactNode; onBack: () => void; children?: ReactNode }) {
  return (
    <header
      className="drag absolute inset-x-0 top-0 z-[310] flex h-[var(--pbar-h)] items-center gap-1 border-b border-white/[0.06] bg-[#0b0b0e] pl-2 sm:gap-1.5"
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget) void desktop?.windowControl?.('maximize')
      }}
    >
      <button onClick={onBack} aria-label="Back" title="Back" className="glass-button press flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white">
        <ChevronLeft className="-ml-0.5 h-5 w-5" strokeWidth={2.4} />
      </button>
      {/* Part of the drag area: it lets the mouse through to the bar */}
      <p className="pointer-events-none min-w-0 flex-1 truncate px-1.5 text-[13px] font-semibold text-white/80">
        {title}
        {subtitle && <span className="font-medium text-white/45"> · {subtitle}</span>}
      </p>
      {children}
      <button
        onClick={() => void desktop?.setFullscreen(true)}
        aria-label="Full screen (F11)"
        title="Full screen (F11)"
        className="glass-button press flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white transition-colors hover:bg-white/25"
      >
        <Maximize className="h-4 w-4" />
      </button>
      <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-white/10" />
      <WindowButtons className="mr-1 shrink-0" />
    </header>
  )
}
