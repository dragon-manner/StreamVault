import { useCallback, useEffect, useLayoutEffect, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react'
import { useLocation } from 'react-router-dom'

/**
 * What a screen looked like when the viewer left it, kept per history entry:
 * going back brings the tab picked and the rows' sideways positions with it,
 * while opening the same page afresh starts clean. (The page's own up-and-down
 * position is `useScrollMemory` in App.)
 */
const memory = new Map<string, unknown>()

/** `useState` that comes back with its history entry. `name` is unique within the screen. */
export function useScreenState<T>(name: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const { key, pathname } = useLocation()
  const slot = `${key}:${name}`
  const recall = (fallback: T) => (memory.has(slot) ? (memory.get(slot) as T) : fallback)
  const [held, setHeld] = useState(() => ({ slot, pathname, value: recall(initial) }))

  // The same screen, another entry (a title to a similar one): its own state.
  // A new entry for the same address (the search box writing its query there)
  // keeps what's here. By the path, as useNavigationType says POP for
  // everything inside <Routes location>.
  let current = held
  if (held.slot !== slot) {
    current = { slot, pathname, value: recall(held.pathname === pathname ? held.value : initial) }
    setHeld(current)
  }

  useEffect(() => {
    memory.set(current.slot, current.value)
  }, [current])

  const set = useCallback<Dispatch<SetStateAction<T>>>(
    (next) => setHeld((h) => ({ ...h, value: typeof next === 'function' ? (next as (value: T) => T)(h.value) : next })),
    []
  )
  return [current.value, set]
}

/** A horizontal row's position, put back once it has cards enough to reach it. */
export function useRowMemory(row: RefObject<HTMLElement | null>, name: string, cards: ReactNode): void {
  const { key } = useLocation()
  const slot = `${key}:row:${name}`

  useLayoutEffect(() => {
    const el = row.current
    const left = memory.get(slot)
    if (el && typeof left === 'number' && el.scrollLeft === 0 && el.scrollWidth - el.clientWidth >= left) el.scrollLeft = left
  }, [row, slot, cards])

  useEffect(() => {
    const el = row.current
    if (!el) return
    const record = () => memory.set(slot, el.scrollLeft)
    el.addEventListener('scroll', record, { passive: true })
    return () => el.removeEventListener('scroll', record)
  }, [row, slot])
}
