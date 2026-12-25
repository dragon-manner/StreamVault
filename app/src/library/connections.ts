/** The servers connected on this device, and the sources they make — the Internet Archive always among them. */

import { useSyncExternalStore } from 'react'
import { archiveSource } from './archive'
import { createJellyfinSource } from './jellyfin'
import { createPlexSource } from './plex'
import type { LibrarySource, ServerConnection } from './types'

const KEY = 'sv-app:library-servers'

function isConnection(value: unknown): value is ServerConnection {
  const c = value as Partial<ServerConnection> | null
  return !!c && typeof c.id === 'string' && (c.kind === 'jellyfin' || c.kind === 'plex') && typeof c.url === 'string' && typeof c.token === 'string' && typeof c.name === 'string'
}

function read(): ServerConnection[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(saved) ? saved.filter(isConnection) : []
  } catch {
    return []
  }
}

let servers = read()
let sources = build()
const listeners = new Set<() => void>()

function build(): LibrarySource[] {
  return [...servers.map((s) => (s.kind === 'plex' ? createPlexSource(s) : createJellyfinSource(s))), archiveSource]
}

function save(next: ServerConnection[]): void {
  servers = next
  sources = build()
  try {
    localStorage.setItem(KEY, JSON.stringify(servers))
  } catch {
    // Storage blocked: connected until the app closes
  }
  listeners.forEach((fn) => fn())
}

const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

/** Add servers, or sign one already here in again. */
export function addServers(added: ServerConnection[]): void {
  save([...servers.filter((s) => !added.some((a) => a.id === s.id)), ...added])
}

export function removeServer(id: string): void {
  save(servers.filter((s) => s.id !== id))
}

export const useServers = (): ServerConnection[] => useSyncExternalStore(subscribe, () => servers)
export const useSources = (): LibrarySource[] => useSyncExternalStore(subscribe, () => sources)
export const sourceById = (id: string): LibrarySource | undefined => sources.find((s) => s.id === id)
