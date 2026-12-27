import { KEPT, readStored, writeStored } from '@/lib/watching'
import { isFinished } from '@/lib/playbackPosition'
import type { LibraryItem } from '@app/library/types'

/** Continue Watching is the website's too (src/lib/watching.ts); the app adds its Library. */
export * from '@/lib/watching'

// ── The Library's films: they have no place in the account's list, so the device keeps them ──

export interface LibraryWatching {
  item: LibraryItem
  progress: number
  at: number
}
const sameLibraryItem = (a: LibraryItem, b: LibraryItem) => a.sourceId === b.sourceId && a.id === b.id

const LIBRARY_KEY = 'sv-app:library-watching'

export const libraryWatching = (): LibraryWatching[] => readStored<LibraryWatching[]>(LIBRARY_KEY, [])

export function forgetLibraryWatching(item: LibraryItem): void {
  writeStored(LIBRARY_KEY, libraryWatching().filter((w) => !sameLibraryItem(w.item, item)))
}

/** One card a show: the episode last watched. A finished one leaves the row. */
export function saveLibraryWatching(item: LibraryItem, position: number, duration: number): void {
  if (!(duration > 0) || position < 30) return
  const others = libraryWatching().filter((w) => !sameLibraryItem(w.item, item) && !(item.showId && w.item.sourceId === item.sourceId && w.item.showId === item.showId))
  writeStored(LIBRARY_KEY, isFinished(position, duration) ? others : [{ item, progress: position / duration, at: Date.now() }, ...others].slice(0, KEPT))
}
