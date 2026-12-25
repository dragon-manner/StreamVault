import { resumeKey } from '@/lib/playbackPosition'
import type { LibraryItem } from './types'

/** Where this device keeps an item's place (lib/playbackPosition) — the Archive's films have no server to keep it. */
export const libraryResumeKey = (item: Pick<LibraryItem, 'sourceId' | 'id'>): string => resumeKey(`library:${item.sourceId}:${item.id}`)
