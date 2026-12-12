/**
 * Tapping Search again while already on it: the tab bar asks the screen to
 * focus its field (and so open the keyboard). It's an event rather than a
 * navigation so the focus happens inside the tap itself — the only moment a
 * phone lets a page bring the keyboard up.
 */
const EVENT = 'sv:focus-search'

export function requestSearchFocus(): void {
  window.dispatchEvent(new Event(EVENT))
}

/** Calls `onFocus` whenever the tab bar asks for the search field; returns the unsubscribe. */
export function onSearchFocusRequest(onFocus: () => void): () => void {
  window.addEventListener(EVENT, onFocus)
  return () => window.removeEventListener(EVENT, onFocus)
}
