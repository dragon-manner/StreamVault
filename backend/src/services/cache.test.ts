import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import * as cache from './cache'
import { clearLocalStore, setLocalValue } from './cache/localStore'
import { redisClient } from './cache/redisPrimary'

/** Redis is up and has nothing: the state right after it connects. */
function emptyRedis() {
  // An own property hides the client's getter until it's deleted again
  Object.defineProperty(redisClient, 'isReady', { value: true, configurable: true })
  const get = spyOn(redisClient, 'get').mockResolvedValue(null)
  return () => {
    Reflect.deleteProperty(redisClient, 'isReady')
    get.mockRestore()
  }
}

describe('a value written while Redis was still connecting', () => {
  let restore = () => {}

  afterEach(() => {
    restore()
    clearLocalStore()
  })

  it('is still found for a TV sign-in once Redis is up', async () => {
    setLocalValue('tvlink:ABC234', { opened: false }, 60)
    restore = emptyRedis()
    expect(await cache.tvLink.get<{ opened: boolean }>('ABC234')).toEqual({ opened: false })
  })

  it('is not used by caches that get invalidated', async () => {
    setLocalValue('user:someone', { old: true }, 60)
    restore = emptyRedis()
    expect(await cache.userData.get('someone')).toBeUndefined()
  })
})
