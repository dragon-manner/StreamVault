import { useState } from 'react'
import { ArrowUpDown, ChevronDown } from '@/components/icons'
import { cn } from '@/lib/utils'
import { ListRow } from './kit'
import { Sheet } from './Sheet'

/**
 * The order of a list, wherever there is one: a pill naming the current order,
 * at the right of the row that says what's listed. It opens the choices in a sheet.
 */
export function SortButton<T extends string>({
  options,
  value,
  onChange,
  floating,
  className,
}: {
  options: { id: T; label: string }[]
  value: T
  onChange: (id: T) => void
  /** Over artwork: frosted glass rather than a flat fill. */
  floating?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className={cn(
          'press flex h-10 shrink-0 items-center gap-2 rounded-full pl-3.5 pr-3 text-[14px] font-semibold text-white',
          floating ? 'liquid-glass' : 'bg-fill',
          className
        )}
      >
        <ArrowUpDown className="h-4 w-4 text-white/60" aria-hidden="true" />
        <span className="sr-only">Sort by </span>
        {options.find((o) => o.id === value)?.label}
        <ChevronDown className="h-4 w-4 text-white/60" strokeWidth={2.4} aria-hidden="true" />
      </button>

      <Sheet open={open} onOpenChange={setOpen} title="Sort by">
        <div className="glass-card overflow-hidden rounded-[16px]">
          {options.map((o) => (
            <ListRow
              key={o.id}
              onClick={() => {
                if (o.id !== value) onChange(o.id)
                setOpen(false)
              }}
              label={o.label}
              accessory={o.id === value ? 'check' : 'none'}
            />
          ))}
        </div>
      </Sheet>
    </>
  )
}
