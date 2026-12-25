/**
 * Requests to a home server. Most answer on plain http at a home address
 * (http://192.168.1.20:8096), which a page served over https can't ask: the
 * desktop shell relays them (electron/homeServer.cjs), and Android asks them
 * itself. Everything the server serves — JSON, artwork, video — goes the same way.
 */

import { desktop } from '@app/native/platform'
import { LibraryError } from './types'

const REQUEST_TIMEOUT_MS = 12_000

/** What was typed, as a server address: http:// when no scheme was given, no trailing slash. Null when it isn't one. */
export function normalizeServerUrl(input: string): string | null {
  const text = input.trim()
  if (!text) return null
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (!url.hostname || url.username || url.password) return null
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
  } catch {
    return null
  }
}

/** The addresses to try for what was typed: as given, then on the server's usual port. */
export function serverUrlCandidates(input: string, defaultPort: number): string[] {
  const url = normalizeServerUrl(input)
  if (!url) return []
  const parsed = new URL(url)
  if (parsed.port || parsed.protocol === 'https:') return [url]
  const path = parsed.pathname === '/' ? '' : parsed.pathname
  const explicit = /^https?:\/\//i.test(input.trim())
  const withPort = `http://${parsed.hostname}:${defaultPort}${path}`
  return explicit ? [url, withPort] : [withPort, `https://${parsed.hostname}${path}`, url]
}

const relays = new Map<string, Promise<string>>()

/** Where this device reaches `serverUrl`: through the desktop shell's relay, or directly. */
export function reachableBase(serverUrl: string): Promise<string> {
  const open = desktop?.homeOpen
  if (!open) return Promise.resolve(serverUrl)
  let relay = relays.get(serverUrl)
  if (!relay) {
    relay = open(serverUrl).then((r) => r.url)
    relays.set(serverUrl, relay)
    relay.catch(() => relays.delete(serverUrl))
  }
  return relay
}

export async function requestJson<T>(url: string, init: RequestInit = {}, { timeoutMs = REQUEST_TIMEOUT_MS }: { timeoutMs?: number } = {}): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let res: Response
  try {
    res = await fetch(url, { ...init, signal: controller.signal })
  } catch {
    throw new LibraryError("Can't reach the server. Check that it's on and that this device is on the same network.", 'offline')
  } finally {
    clearTimeout(timer)
  }
  if (res.status === 401 || res.status === 403) throw new LibraryError('The server signed this device out. Connect it again.', 'signed-out')
  if (res.status === 404) throw new LibraryError("The server doesn't have that any more.", 'not-found')
  if (res.status === 502 || res.status === 504) throw new LibraryError("Can't reach the server. Check that it's on and that this device is on the same network.", 'offline')
  if (!res.ok) throw new LibraryError(`The server answered with an error (${res.status}).`)
  if (res.status === 204) return undefined as T
  const text = await res.text()
  if (!text) return undefined as T
  try {
    return JSON.parse(text) as T
  } catch {
    throw new LibraryError("That address answers, but it isn't a media server.")
  }
}
