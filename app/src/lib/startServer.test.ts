import { describe, expect, test } from 'bun:test'
import { DEBRID_SERVER_ID, STREAM_PROVIDER_LIST } from '@/lib/config'
import { startServer } from './startServer'
import { APP_EMBED_SERVER, appServerOptions, serverName } from './servers'

const fresh = { defaultServer: '', premiumDefault: true }
const embed = APP_EMBED_SERVER

describe('startServer', () => {
  test('an account with Premium starts on Premium, whatever it last watched on', () => {
    expect(startServer('movie', true, fresh)).toBe(DEBRID_SERVER_ID)
    expect(startServer('tv', true, fresh, embed)).toBe(DEBRID_SERVER_ID)
    expect(startServer('movie', true, { defaultServer: embed, premiumDefault: true })).toBe(DEBRID_SERVER_ID)
  })

  test('picking the embed while having Premium turns it off', () => {
    expect(startServer('movie', true, { defaultServer: embed, premiumDefault: false })).toBe(embed)
  })

  test('without Premium: always the embed — never Premium, never a server the app dropped', () => {
    expect(startServer('movie', false, fresh)).toBe(embed)
    expect(startServer('movie', false, { defaultServer: DEBRID_SERVER_ID, premiumDefault: true })).toBe(embed)
    expect(startServer('movie', false, fresh, 'nope')).toBe(embed)
    // Sirius, which the app had until 2026-12-28: a title saved on it, and a viewer who had picked it
    expect(startServer('tv', false, fresh, 'vidfast_pro')).toBe(embed)
    expect(startServer('tv', false, { defaultServer: 'vidfast_pro', premiumDefault: true })).toBe(embed)
    expect(startServer('tv', true, { defaultServer: 'vidfast_pro', premiumDefault: false })).toBe(embed)
  })
})

describe('appServerOptions', () => {
  test('two servers: Earth, then Premium', () => {
    expect(appServerOptions('movie').map((o) => o.label)).toEqual(['Earth (4K)', 'Premium (4K/1080p) · Invite only'])
    expect(appServerOptions('tv').map((o) => o.name)).toEqual(['Earth', 'Premium'])
    expect(serverName(embed)).toBe('Earth')
    expect(serverName(DEBRID_SERVER_ID)).toBe('Premium')
    expect(appServerOptions('movie').map((o) => o.id)).toEqual([embed, DEBRID_SERVER_ID])
    expect(appServerOptions('tv', { unlocked: true }).map((o) => o.id)).toEqual([embed, DEBRID_SERVER_ID])
  })

  test('the embed is a real provider on the website lineup', () => {
    expect(STREAM_PROVIDER_LIST.some((p) => p.id === embed)).toBe(true)
  })
})
