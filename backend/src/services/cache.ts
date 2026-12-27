import { logger } from '../lib/logger'
import {
  clearLocalStore,
  delLocalByPattern,
  delLocalValue,
  getLocalStoreKeyCount,
  getLocalValue,
  setLocalValue,
} from './cache/localStore'
import {
  getRedisStatus,
  redisClient,
  runRedisOperation,
} from './cache/redisPrimary'

function toNamespacedKey(namespace: string, key: string): string {
  return `${namespace}:${key}`
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function escapeRedisGlob(value: string): string {
  return value.replace(/[\\*?[\]]/g, '\\$&')
}

/**
 * Generate a cache key from multiple parameters
 */
export function generateCacheKey(...parts: (string | number | undefined)[]): string {
  return parts.filter(Boolean).join(':')
}

/** Batch size for SCAN and the pipelined DELs that follow it. */
const SCAN_BATCH = 500

/**
 * Delete every Redis key matching `pattern`.
 *
 * Uses SCAN rather than KEYS: KEYS walks the entire keyspace in one blocking
 * call, stalling every other client on the server for the duration. SCAN
 * amortises the same work across short, non-blocking cursor steps.
 *
 * Returns the number of keys deleted.
 */
async function deleteRedisByPattern(operation: string, pattern: string): Promise<number> {
  const deleted = await runRedisOperation(operation, async () => {
    let cursor = '0'
    let count = 0

    do {
      const reply = await redisClient.scan(cursor, { MATCH: pattern, COUNT: SCAN_BATCH })
      cursor = String(reply.cursor)

      if (reply.keys.length > 0) {
        await redisClient.del(reply.keys)
        count += reply.keys.length
      }
    } while (cursor !== '0')

    return count
  })

  return deleted ?? 0
}

interface NamespaceOptions {
  /**
   * On a Redis miss, answer from this server's own copy if Redis never got the
   * value: written while it was still connecting (or down), it's only here, and
   * would otherwise be lost the moment Redis is back. A value Redis did have and
   * no longer does was deleted, maybe by another server, and stays gone.
   */
  localOnMiss?: boolean
}

/** Marks this server's copy of a key as the only one: Redis didn't take it. */
const onlyHere = (namespacedKey: string): string => `only-here:${namespacedKey}`

const createNamespace = (namespace: string, defaultTtl: number, { localOnMiss = false }: NamespaceOptions = {}) => ({
  get: async <T>(key: string): Promise<T | undefined> => {
    const namespacedKey = toNamespacedKey(namespace, key)

    const redisData = await runRedisOperation(`get:${namespace}`, async () => {
      return redisClient.get(namespacedKey)
    })

    if (redisData !== undefined) {
      if (!redisData) return localOnMiss && getLocalValue(onlyHere(namespacedKey)) ? getLocalValue<T>(namespacedKey) : undefined

      try {
        const parsed = JSON.parse(redisData) as T
        // Keep a hot local copy so fallback can still serve the latest values.
        setLocalValue(namespacedKey, parsed, defaultTtl)
        return parsed
      } catch (err: unknown) {
        logger.error(`Cache parse error [${namespace}]`, { error: err instanceof Error ? err.message : String(err) })
        return undefined
      }
    }

    return getLocalValue<T>(namespacedKey)
  },

  set: async <T>(key: string, value: T, ttl?: number): Promise<boolean> => {
    const namespacedKey = toNamespacedKey(namespace, key)
    const effectiveTtl = ttl || defaultTtl

    const redisSet = await runRedisOperation(`set:${namespace}`, async () => {
      await redisClient.set(namespacedKey, JSON.stringify(value), { EX: effectiveTtl })
      return true
    })

    // Always keep fallback warm, even when Redis is healthy.
    const localSet = setLocalValue(namespacedKey, value, effectiveTtl)
    if (localOnMiss) {
      if (redisSet) delLocalValue(onlyHere(namespacedKey))
      else setLocalValue(onlyHere(namespacedKey), true, effectiveTtl)
    }
    return Boolean(redisSet ?? localSet)
  },

  del: async (key: string): Promise<number> => {
    const namespacedKey = toNamespacedKey(namespace, key)

    const redisDeleted = await runRedisOperation(`del:${namespace}`, async () => {
      return redisClient.del(namespacedKey)
    })

    const localDeleted = delLocalValue(namespacedKey)
    if (localOnMiss) delLocalValue(onlyHere(namespacedKey))
    return redisDeleted !== undefined ? redisDeleted : localDeleted
  },

  flush: async (): Promise<void> => {
    await deleteRedisByPattern(`flush:${namespace}`, `${escapeRedisGlob(namespace)}:*`)
    delLocalByPattern(new RegExp(`^${escapeRegExp(namespace)}:`))
  },
})

/**
 * TMDB Cache Operations: 5 minutes default
 */
export const tmdb = createNamespace('tmdb', 300)

/**
 * User Data Cache Operations: 1 minute default
 */
export const userData = {
  ...createNamespace('user', 60),

  invalidateUser: async (userId: string): Promise<void> => {
    await deleteRedisByPattern('invalidate_user', `user:*${escapeRedisGlob(userId)}*`)

    const safeRegexUserId = escapeRegExp(userId)
    delLocalByPattern(new RegExp(`^user:.*${safeRegexUserId}.*`))
  },
}

/**
 * Season Data Cache Operations: 1 hour default
 */
export const seasons = createNamespace('season', 3600)

/**
 * Debrid indexer search results (Torrentio / apibay): 1 hour default.
 * The lookups behind a release list take seconds, but Torrentio's
 * Real-Debrid cache tags ("[RD+]") ride along with them and drift, so this
 * stays shorter than the release lists themselves would need.
 */
export const debrid = createNamespace('debrid', 60 * 60)

/**
 * The F1 archive (lib/f1.ts): season calendars from Jolpica and each race
 * weekend's releases. Callers set the TTL — a finished season never changes,
 * the current one does every weekend.
 */
export const f1 = createNamespace('f1', 60 * 60)

/**
 * Subtitle searches and files (OpenSubtitles): 12 hours default. A title's
 * subtitles change slowly, and a file never changes once uploaded.
 */
export const subtitles = createNamespace('subtitles', 12 * 60 * 60)

/**
 * TV sign-in links (routes/tvLink.ts): a code, the Auth0 address behind it,
 * and the phone's answer. 10 minutes; each write sets its own remaining time.
 * These are the only record of a sign-in, not a copy of something kept
 * elsewhere, so one started while Redis was connecting has to be found after.
 */
export const tvLink = createNamespace('tvlink', 10 * 60, { localOnMiss: true })

/**
 * Skip times — intro, recap, credits (lib/skipSegments.ts, TheIntroDB): a
 * week by default; each write sets its own time (a day when nothing's known).
 */
export const skipSegments = createNamespace('skip', 7 * 24 * 60 * 60)

/**
 * Beamcube availability lookups (lib/beamcube.ts): an hour by default;
 * callers set shorter TTLs for unavailable titles and transient errors.
 */
export const beamcube = createNamespace('beamcube', 60 * 60)

/**
 * Clear all caches completely
 */
export async function clearAllCaches(): Promise<void> {
  await runRedisOperation('flushdb', async () => {
    await redisClient.flushDb()
    return true
  })

  clearLocalStore()
  logger.info('All caches flushed')
}

export function getCacheStatus() {
  const redis = getRedisStatus()
  return {
    backend: 'redis-primary-with-memory-fallback',
    redisReady: redis.redisReady,
    redisOpen: redis.redisOpen,
    fallbackActive: redis.fallbackActive,
    lastFailureAt: redis.lastFailureAt,
    lastFailureReason: redis.lastFailureReason,
    redisCommandTimeoutMs: redis.commandTimeoutMs,
    localKeys: getLocalStoreKeyCount(),
  }
}
