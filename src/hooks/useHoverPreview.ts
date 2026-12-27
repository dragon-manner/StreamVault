import { useCallback, useEffect, useRef, useState } from 'react'
import { CONFIG } from '@/lib/config'

/** Further than this and the page is being scrolled, not looked at. */
const SCROLLED_PX = 4

/**
 * Hover intent for a card's preview: the pointer has to rest on it
 * (CONFIG.QUICK_VIEW_HOVER_DELAY_MS). A card that merely passed under it
 * while the page scrolled doesn't count, and neither does a finger.
 */
export function useHoverPreview() {
  const [open, setOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const close = useCallback(() => {
    clearTimeout(timer.current)
    setOpen(false)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])

  const onPointerEnter = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse' || window.innerWidth < 768) return
    const startY = window.scrollY
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      if (Math.abs(window.scrollY - startY) < SCROLLED_PX) setOpen(true)
    }, CONFIG.QUICK_VIEW_HOVER_DELAY_MS)
  }

  return { open, close, hoverProps: { onPointerEnter, onPointerLeave: close } }
}
