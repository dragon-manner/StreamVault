import { LRUCache } from 'lru-cache'
import NodeCache from 'node-cache'

/**
 * This server's own copy of what's cached: all there is when Redis isn't.
 *
 * Small values (a sign-in code, a season's list) stay until their time is up.
 * Large ones, a title's details above all (~140 KB each as JSON), share a fixed
 * room, and the ones not asked for longest make way. Without that a busy
 * evening's titles filled the memory until the server was restarted, which
 * empties everything for everybody at once.
 */

const SMALL_CHARS = 4096
/** In characters of JSON; in memory it's about three times that. */
const LARGE_CHARS_MAX = Number(process.env.LOCAL_CACHE_MB || 24) * 1024 * 1024

const small = new NodeCache({
  stdTTL: 0,
  checkperiod: 120,
  useClones: false,
})
const large = new LRUCache<string, { value: unknown }>({ maxSize: LARGE_CHARS_MAX })

export function getLocalValue<T>(key: string): T | undefined {
  const kept = small.get<T>(key)
  return kept !== undefined ? kept : (large.get(key)?.value as T | undefined)
}

/** `chars`: the value's length as JSON, when the caller has it at hand. */
export function setLocalValue<T>(key: string, value: T, ttlSeconds: number, chars = JSON.stringify(value)?.length ?? 0): boolean {
  if (chars < SMALL_CHARS) {
    large.delete(key)
    return small.set(key, value, ttlSeconds)
  }
  small.del(key)
  large.set(key, { value }, { size: chars, ttl: ttlSeconds * 1000 })
  return true
}

export function delLocalValue(key: string): number {
  return small.del(key) + Number(large.delete(key))
}

const allKeys = (): string[] => [...small.keys(), ...large.keys()]

export function delLocalByPattern(pattern: RegExp): number {
  return allKeys()
    .filter((key) => pattern.test(key))
    .reduce((deleted, key) => deleted + delLocalValue(key), 0)
}

export function clearLocalStore(): void {
  small.flushAll()
  large.clear()
}

export function getLocalStoreKeyCount(): number {
  return allKeys().length
}
