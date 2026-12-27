import { describe, expect, test } from 'bun:test'
import { pickTrailer, trailerUrl } from './trailer'

const video = (key: string, over: Record<string, unknown> = {}) => ({ key, site: 'YouTube', type: 'Trailer', official: true, name: key, iso_639_1: 'en', ...over })

describe('picking a trailer', () => {
  test('an official English trailer before anything else', () => {
    const videos = [video('clip', { type: 'Clip' }), video('teaser', { type: 'Teaser' }), video('fan', { official: false }), video('hindi', { iso_639_1: 'hi' }), video('best')]
    expect(pickTrailer(videos)?.key).toBe('best')
  })

  test('the newest of equals, a teaser when that is all there is, and null for none', () => {
    expect(pickTrailer([video('old', { published_at: '2020-01-01' }), video('new', { published_at: '2024-01-01' })])?.key).toBe('new')
    expect(pickTrailer([video('teaser', { type: 'Teaser' })])?.key).toBe('teaser')
    expect(pickTrailer([video('clip', { type: 'Clip' }), video('vimeo', { site: 'Vimeo' })])).toBeNull()
  })

  test('plays from the cookie-free YouTube', () => {
    expect(trailerUrl('a/b', { mute: 1 })).toBe('https://www.youtube-nocookie.com/embed/a%2Fb?autoplay=1&rel=0&playsinline=1&mute=1')
  })
})
