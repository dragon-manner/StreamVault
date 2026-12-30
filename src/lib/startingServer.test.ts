import { describe, expect, test } from 'bun:test'
import { DEBRID_SERVER_ID, LEGACY_TORBOX_SERVER_ID, STREAM_PROVIDER_LIST } from './config'
import { nextServer, startingServer } from './startingServer'

const start = (saved?: string, admin = false) => startingServer('tv', admin, saved)

describe('the server a title starts on', () => {
  test('is Sol', () => {
    expect(start()).toBe('vidy')
    expect(startingServer('movie', true)).toBe('vidy')
  })

  test('is the one it was watched on, while there is such a server', () => {
    expect(start('vidfast_pro')).toBe('vidfast_pro')
    expect(start('gone')).toBe('vidy')
  })

  test('is Sol for a title saved on Altair, where nothing plays', () => {
    expect(start('beamcube')).toBe('vidy')
  })

  test('is Premium for an admin only', () => {
    for (const saved of [DEBRID_SERVER_ID, LEGACY_TORBOX_SERVER_ID]) {
      expect(start(saved, true)).toBe(DEBRID_SERVER_ID)
      expect(start(saved)).toBe('vidy')
    }
  })
})

describe('the server after one that doesn’t play', () => {
  const ids = STREAM_PROVIDER_LIST.map((p) => p.id)

  test('is the next in the list, and the first after the last', () => {
    expect(nextServer('vidy')).toBe('vidfast_pro')
    expect(ids.at(-1)).toBe('beamcube')
    expect(nextServer('beamcube')).toBe('vidy')
  })

  test('is never one that already didn’t, while another is left', () => {
    expect(nextServer('vidfast_pro', new Set(['vidy', 'vidsrc_sh']))).toBe('vidzee')
    expect(nextServer('beamcube', new Set(['vidy']))).toBe('vidfast_pro')
    expect(ids).toContain(nextServer('vidy', new Set(ids)))
  })
})
