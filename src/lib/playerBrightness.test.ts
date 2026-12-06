import { beforeEach, describe, expect, it } from 'bun:test'
import {
  PICTURE_BRIGHTNESS,
  SCREEN_BRIGHTNESS,
  brightnessPercent,
  clampBrightness,
  pictureFilter,
  readBrightness,
  storeBrightness,
} from './playerBrightness'

/** Minimal in-memory sessionStorage — bun has none. */
class MemoryStorage {
  private data = new Map<string, string>()
  getItem(key: string) {
    return this.data.get(key) ?? null
  }
  setItem(key: string, value: string) {
    this.data.set(key, value)
  }
  removeItem(key: string) {
    this.data.delete(key)
  }
  clear() {
    this.data.clear()
  }
}

beforeEach(() => {
  ;(globalThis as { sessionStorage?: unknown }).sessionStorage = new MemoryStorage()
})

describe('pictureFilter', () => {
  it('is no filter at all at 100% — a filter on a video costs the GPU', () => {
    expect(pictureFilter(1)).toBe('')
    expect(pictureFilter(1.0004)).toBe('')
  })

  it('brightens or dims otherwise', () => {
    expect(pictureFilter(1.3)).toBe('brightness(1.3)')
    expect(pictureFilter(0.6)).toBe('brightness(0.6)')
  })
})

describe('clampBrightness', () => {
  it('keeps the picture between 50% and 150%, the screen between 5% and 100%', () => {
    expect(clampBrightness(2, PICTURE_BRIGHTNESS)).toBe(1.5)
    expect(clampBrightness(0.1, PICTURE_BRIGHTNESS)).toBe(0.5)
    expect(clampBrightness(0, SCREEN_BRIGHTNESS)).toBe(0.05)
    expect(clampBrightness(Number.NaN, PICTURE_BRIGHTNESS)).toBe(1)
  })
})

describe('the session’s level', () => {
  it('starts as filmed, on the system’s screen brightness', () => {
    expect(readBrightness()).toEqual({ picture: 1, screen: null })
  })

  it('remembers what the viewer chose for the next episode', () => {
    storeBrightness({ picture: 1.25 })
    storeBrightness({ screen: 0.4 })
    expect(readBrightness()).toEqual({ picture: 1.25, screen: 0.4 })
    storeBrightness({ screen: null })
    expect(readBrightness()).toEqual({ picture: 1.25, screen: null })
  })

  it('ignores a stored value it can’t read', () => {
    sessionStorage.setItem('sv:player:brightness', '{"picture":"bright","screen":9}')
    expect(readBrightness()).toEqual({ picture: 1, screen: 1 })
  })
})

describe('brightnessPercent', () => {
  it('reads as a whole percentage', () => {
    expect(brightnessPercent(1.25)).toBe('125%')
    expect(brightnessPercent(0.05)).toBe('5%')
  })
})
