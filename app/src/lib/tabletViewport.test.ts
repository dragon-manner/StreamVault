import { describe, expect, it } from 'bun:test'
import { tabletViewport, WIDE_LAYOUT_PX } from './tabletViewport'

const DEVICE = 'width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1, user-scalable=no'

describe('tabletViewport', () => {
  it('lays a landscape tablet short of the wide layout out at its width', () => {
    expect(tabletViewport(960, 600, DEVICE)).toBe(`width=${WIDE_LAYOUT_PX}, viewport-fit=cover, user-scalable=no`)
    expect(tabletViewport(1000, 640, DEVICE)).toContain(`width=${WIDE_LAYOUT_PX}`)
  })

  it('leaves a tablet in portrait, one wide enough already, and every phone at the device’s width', () => {
    expect(tabletViewport(600, 960, DEVICE)).toBe(DEVICE)
    expect(tabletViewport(1280, 800, DEVICE)).toBe(DEVICE)
    expect(tabletViewport(915, 412, DEVICE)).toBe(DEVICE)
    expect(tabletViewport(412, 915, DEVICE)).toBe(DEVICE)
  })
})
