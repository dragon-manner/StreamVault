import { describe, expect, mock, test } from 'bun:test'
import type { Media } from '@/lib/config'

// The whole module, as other tests in the same run import from it too
mock.module('../native/platform', () => ({ SvNative: {}, SITE_URL: 'https://stream-vault.site', isAndroid: false, APP_VERSION: '9.9.9' }))
const { continueCard, pickCard, playLink, playLinkTarget } = await import('./tvHome')

const film: Media = {
  id: 27205,
  title: 'Inception',
  poster_path: '/poster.jpg',
  backdrop_path: '/backdrop.jpg',
  overview: 'A thief who steals corporate secrets…',
  vote_average: 8.4,
  release_date: '2010-07-15',
  runtime: 148,
}

const show: Media = {
  id: 1399,
  name: 'Game of Thrones',
  poster_path: '/got.jpg',
  backdrop_path: null,
  overview: 'Seven noble families…',
  vote_average: 8.5,
  first_air_date: '2011-04-17',
  episode_run_time: [60],
}

describe('cards on the TV’s home screen', () => {
  test('a pick plays the film when chosen, with its landscape art', () => {
    expect(pickCard(film)).toEqual({
      key: 'movie:27205',
      type: 'movie',
      title: 'Inception',
      description: 'A thief who steals corporate secrets…',
      poster: 'https://image.tmdb.org/t/p/w342/poster.jpg',
      backdrop: 'https://image.tmdb.org/t/p/w780/backdrop.jpg',
      year: '2010',
      url: 'https://stream-vault.site/watch/movie/27205?play=1',
    })
  })

  test('a title with no art makes no card', () => {
    expect(pickCard({ ...film, poster_path: null, backdrop_path: null })).toBeNull()
  })

  test('an episode part-way through resumes that episode, its progress under the card', () => {
    const card = continueCard(show, { tmdbId: 1399, mediaType: 'tv', season: 2, episode: 3, progress: 0.5 }, 1, 1_000_000)
    expect(card).toMatchObject({
      key: 'tv:1399:2:3',
      type: 'tv',
      url: 'https://stream-vault.site/watch/tv/1399?play=1&s=2&e=3',
      progress: 0.5,
      durationMs: 60 * 60_000,
      watchedAt: 1_000_000 - 60_000,
      season: 2,
      episode: 3,
    })
  })

  test('a film with no running time gets two hours for its progress bar', () => {
    expect(continueCard({ ...film, runtime: undefined }, { tmdbId: 27205, mediaType: 'movie', progress: 0.25 }, 0)?.durationMs).toBe(
      2 * 60 * 60_000
    )
  })
})

describe('links from outside the app', () => {
  const at = (url: string) => playLinkTarget(new URL(url))

  test('a card on the home screen opens the player', () => {
    expect(at(playLink('movie', 27205))).toBe('/watch/movie/27205')
    expect(at(playLink('tv', 1399, 2, 3))).toBe('/watch/tv/1399?s=2&e=3')
  })

  test('a shared title opens its page', () => {
    expect(at('https://stream-vault.site/watch/movie/27205')).toBe('/title/movie/27205')
  })

  test('an episode link with nonsense in it starts at the first episode', () => {
    expect(at('https://stream-vault.site/watch/tv/1399?play=1&s=x&e=-2')).toBe('/watch/tv/1399?s=1&e=1')
  })

  test('anything else is not a title', () => {
    expect(at('https://stream-vault.site/')).toBeNull()
    expect(at('https://stream-vault.site/watch/person/5')).toBeNull()
  })
})
