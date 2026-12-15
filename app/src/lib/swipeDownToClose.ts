/** How far the finger has to travel to close: a full pull, or less on a short sheet. */
const CLOSE_DISTANCE = 160
const CLOSE_DISTANCE_SHORT = 96
/** Movement before a touch counts as a pull, and before the pull is announced. */
const SLOP = 6
const HINT_AFTER = 24
/** The sheet trails the finger, so a pull feels like one that has to be meant. */
const RESISTANCE = 0.6

/** Where a pull has got to: not announced, far enough to say so, or far enough to close on release. */
export type Pull = 'none' | 'pulling' | 'ready'

/** Whether anything between the finger and the list's edge is scrolled down. */
function scrolled(from: Element | null, list: Element): boolean {
  for (let el = from; el; el = el === list ? null : el.parentElement) {
    if (el.scrollTop > 0) return true
  }
  return false
}

/**
 * Lets a bottom sheet be pulled shut from its list: a downward swipe that
 * starts with the list at its top takes the sheet with the finger, and closes
 * it only if let go past the full distance — speed alone never does, since a
 * flick towards the top of a list is easy to make without meaning to. `onPull`
 * says how far it is, so the sheet can tell the viewer. Any other swipe
 * scrolls as usual. Returns the clean-up.
 *
 * The sheet is moved with the CSS `translate` property, which adds to the
 * `transform` its own open and close animations use.
 */
export function swipeDownToClose(list: HTMLElement, close: () => void, onPull: (pull: Pull) => void): () => void {
  const sheet = list.closest<HTMLElement>('[role=dialog]') ?? list
  let start: { x: number; y: number } | null = null
  let pulling = false
  let distance = CLOSE_DISTANCE

  const onStart = (e: TouchEvent) => {
    const { clientX: x, clientY: y } = e.touches[0]
    start = e.touches.length === 1 && !scrolled(e.target as Element, list) ? { x, y } : null
    pulling = false
    distance = Math.max(CLOSE_DISTANCE_SHORT, Math.min(CLOSE_DISTANCE, sheet.offsetHeight * 0.35))
  }

  const onMove = (e: TouchEvent) => {
    if (!start) return
    const { clientX: x, clientY: y } = e.touches[0]
    const dy = y - start.y
    if (!pulling) {
      // Upwards or sideways first: it's a scroll, and stays one
      if (dy <= 0 || Math.abs(x - start.x) > dy) {
        if (Math.hypot(x - start.x, dy) > SLOP) start = null
        return
      }
    }
    // From the first downward pixel, or the browser takes the gesture as a scroll
    if (e.cancelable) e.preventDefault()
    if (!pulling && dy < SLOP) return
    pulling = true
    sheet.style.transition = ''
    sheet.style.translate = `0 ${Math.max(0, dy) * RESISTANCE}px`
    onPull(dy >= distance ? 'ready' : dy >= HINT_AFTER ? 'pulling' : 'none')
  }

  const onEnd = (e: TouchEvent) => {
    if (!start || !pulling) {
      start = null
      return
    }
    const dy = e.changedTouches[0].clientY - start.y
    start = null
    // No click for whatever was under the finger
    if (e.cancelable) e.preventDefault()
    onPull('none')
    if (e.type === 'touchend' && dy >= distance) return close()
    sheet.style.transition = 'translate 0.25s cubic-bezier(0.32, 0.72, 0, 1)'
    sheet.style.translate = ''
  }

  list.addEventListener('touchstart', onStart, { passive: true })
  list.addEventListener('touchmove', onMove, { passive: false })
  list.addEventListener('touchend', onEnd)
  list.addEventListener('touchcancel', onEnd)
  return () => {
    onPull('none')
    list.removeEventListener('touchstart', onStart)
    list.removeEventListener('touchmove', onMove)
    list.removeEventListener('touchend', onEnd)
    list.removeEventListener('touchcancel', onEnd)
  }
}
