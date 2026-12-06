import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { preferQuality, readQualityPreference, storeQualityPreference } from './qualityPreference'

const releases = ['4K-A', '1080p-A', '4K-B', '720p-A', '1080p-B', 'SD-A', '480p-A']
const resolution = (r: string) => r.split('-')[0]

describe('preferQuality', () => {
  it('changes nothing on Auto', () => {
    expect(preferQuality(releases, 'auto', resolution)).toBe(releases)
  })

  it('puts the preferred resolution first, then the nearest below, then above — each in its order', () => {
    expect(preferQuality(releases, '1080p', resolution)).toEqual(['1080p-A', '1080p-B', '720p-A', '480p-A', 'SD-A', '4K-A', '4K-B'])
    expect(preferQuality(releases, '720p', resolution)).toEqual(['720p-A', '480p-A', 'SD-A', '1080p-A', '1080p-B', '4K-A', '4K-B'])
  })

  it('falls back to the nearest when there is no copy in it', () => {
    expect(preferQuality(['4K-A', '720p-A', '1080p-A'], '480p', resolution)).toEqual(['720p-A', '1080p-A', '4K-A'])
    expect(preferQuality(['1080p-A', '720p-A'], '4K', resolution)).toEqual(['1080p-A', '720p-A'])
  })
})

describe('the stored preference', () => {
  const store = new Map<string, string>()
  beforeEach(() => {
    store.clear()
    ;(globalThis as { localStorage?: Storage }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    } as Storage
  })
  afterEach(() => {
    delete (globalThis as { localStorage?: Storage }).localStorage
  })

  it('is Auto until chosen, and kept once chosen', () => {
    expect(readQualityPreference()).toBe('auto')
    storeQualityPreference('720p')
    expect(readQualityPreference()).toBe('720p')
  })

  it('reads anything unknown as Auto', () => {
    store.set('sv:player:quality', '8K')
    expect(readQualityPreference()).toBe('auto')
  })
})
