import { cn } from '@/lib/utils'

/**
 * LG webOS: tabs as text, from across the room — the open one bold with a bar under it, the others dimmed,
 * the remote's ring (a pill) on whichever it is on. (The phone and desktop keep the segmented control.)
 */
export function TvTabs<T extends string>({
  options,
  value,
  onChange,
  className,
}: {
  options: { id: T; label: string }[]
  value: T
  onChange: (id: T) => void
  className?: string
}) {
  return (
    <div role="tablist" className={cn('-ml-6 mb-6 flex items-center gap-3', className)}>
      {options.map((o) => {
        const active = o.id === value
        return (
          <button
            key={o.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.id)}
            className={cn('tv-tab relative rounded-full px-6 pb-3 pt-2.5 text-[17px] font-semibold transition-colors', active ? 'text-white' : 'text-white/55')}
          >
            {o.label}
            <span aria-hidden="true" className={cn('absolute inset-x-6 bottom-1.5 h-[3px] rounded-full bg-white transition-opacity', active ? 'opacity-100' : 'opacity-0')} />
          </button>
        )
      })}
    </div>
  )
}
