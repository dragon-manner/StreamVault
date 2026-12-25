import { afterEach, describe, expect, it } from 'bun:test'
import { fetchContinueWatching, trackProgressSave } from './api'

const realFetch = globalThis.fetch
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('reading Continue Watching while progress is being saved', () => {
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  const readsInto = (order: string[]) => {
    globalThis.fetch = (async () => {
      order.push('read')
      return new Response('[]')
    }) as unknown as typeof fetch
  }

  it('waits for the save to land, so the list is not the old one', async () => {
    const order: string[] = []
    readsInto(order)
    let land!: () => void
    const save = trackProgressSave(
      new Promise<void>((resolve) => {
        land = () => {
          order.push('saved')
          resolve()
        }
      })
    )
    const read = fetchContinueWatching('token')
    await tick()
    expect(order).toEqual([])
    land()
    await Promise.all([save, read])
    expect(order).toEqual(['saved', 'read'])
  })

  it('reads all the same when the save fails', async () => {
    const order: string[] = []
    readsInto(order)
    await trackProgressSave(Promise.reject(new Error('offline'))).catch(() => {})
    await fetchContinueWatching('token')
    expect(order).toEqual(['read'])
  })
})
