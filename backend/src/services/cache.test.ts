import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import * as cache from './cache'
import { clearLocalStore } from './cache/localStore'
import { redisClient } from './cache/redisPrimary'

/** Redis as this server sees it: down, or up with nothing under any key. */
function redis(state: 'down' | 'empty') {
  // An own property hides the client's getter until it's deleted again
  Object.defineProperty(redisClient, 'isReady', { value: state === 'empty', configurable: true })
  const get = spyOn(redisClient, 'get').mockResolvedValue(null)
  const set = spyOn(redisClient, 'set').mockResolvedValue('OK')
  return () => {
    Reflect.deleteProperty(redisClient, 'isReady')
    get.mockRestore()
    set.mockRestore()
  }
}

describe('a value written while Redis was still connecting', () => {
  let restore = () => {}
  const redisIs = (state: 'down' | 'empty') => {
    restore()
    restore = redis(state)
  }

  afterEach(() => {
    restore()
    restore = () => {}
    clearLocalStore()
  })

  it('is still found for a TV sign-in once Redis is up', async () => {
    redisIs('down')
    await cache.tvLink.set('ABC234', { opened: false })
    redisIs('empty')
    expect(await cache.tvLink.get<{ opened: boolean }>('ABC234')).toEqual({ opened: false })
  })

  it('is not used by caches that get invalidated', async () => {
    redisIs('down')
    await cache.userData.set('someone', { old: true })
    redisIs('empty')
    expect(await cache.userData.get('someone')).toBeUndefined()
  })

  it("is gone when Redis had it and another server used it up: a sign-in code works once", async () => {
    redisIs('empty')
    await cache.tvLink.set('USED22', { opened: true })
    expect(await cache.tvLink.get('USED22')).toBeUndefined()

    // Written while Redis was away, then again once it was back
    redisIs('down')
    await cache.tvLink.set('USED33', { opened: false })
    redisIs('empty')
    await cache.tvLink.set('USED33', { opened: true })
    expect(await cache.tvLink.get('USED33')).toBeUndefined()
  })
})
