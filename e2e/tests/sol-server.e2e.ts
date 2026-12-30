/**
 * Sol (Vidy, www.vidy.st), the server every title starts on: it goes on from
 * where the viewer was, and a title it doesn't have offers the next server.
 * Deterministic: no agent steps.
 *
 * The stand-in posts what the real player posts (measured 2026-12-30): its
 * watch history every second, for a film that doesn't exist too, and once a
 * film plays, where it is. It plays from the top for a moment before it goes to
 * the `progress` in its address.
 */

import { expect } from 'e2e'
import type { Browser } from '@e2e-dev/web'
import { signedInTest, test } from './fixtures'
import { ANIME_SHOW, MOVIE, SHOW, watchPath } from '../fixtures/data'

const MINUTE = 60

async function sol(browser: Browser, { has, duration = 0 }: { has: boolean; duration?: number }) {
  await browser.route(/^https:\/\/www\.vidy\.st\//, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><p>Loading</p><script>
        const from = Number(new URLSearchParams(location.search).get('progress') || 0)
        const say = (message) => parent.postMessage(JSON.stringify(message), '*')
        const event = (event, at) => say({ type: 'PLAYER_EVENT', data: { event, duration: ${duration}, ...at } })
        setInterval(() => say({ type: 'MEDIA_DATA', data: '{}' }), 50)
        if (${has}) {
          event('play', { timestamp: 0, progress: 0 })
          event('timeupdate', { currentTime: 0.19 })
          setInterval(() => {
            event('timeupdate', { currentTime: from + 0.2 })
            document.querySelector('p').textContent = 'At ' + from
          }, 50)
        }
      </script>`,
    })
  )
}
const player = (browser: Browser) => browser.frameLocator('.player-frame iframe')
const embed = (browser: Browser) => browser.locator('.player-frame iframe')

test('a film starts on Sol, the first in the list', { tags: ['smoke'] }, async ({ app, screen, browser, mockApi }) => {
  await sol(browser, { has: true, duration: 148 * MINUTE })
  await app.open(watchPath(MOVIE))
  await expect(screen.getByRole('combobox', 'Server')).toContainText('Sol')
  await screen.getByRole('button', /^Play/).first().tap()

  await expect(embed(browser)).toHaveAttribute('src', new RegExp(`^https://www\\.vidy\\.st/movie/${MOVIE.id}\\?`))
  await expect(player(browser).getByText('At 0')).toBeVisible()
  await expect(screen.getByRole('button', 'Try Sirius')).toBeHidden()
  expect(mockApi.calls('GET', '/beamcube/check')).toHaveLength(0)
})

test('so does anime', async ({ app, screen, browser }) => {
  await app.open(watchPath(ANIME_SHOW))
  await expect(screen.getByRole('combobox', 'Server')).toContainText('Sol')
  await screen.getByRole('button', /^Play/).first().tap()
  await expect(embed(browser)).toHaveAttribute('src', new RegExp(`^https://www\\.vidy\\.st/tv/${ANIME_SHOW.id}/1/1\\?`))
})

signedInTest('a film left on Altair, where nothing plays any more, goes on here from its place', async ({ app, screen, browser, mockApi }) => {
  mockApi.state.continueWatching = [{ tmdbId: MOVIE.id, mediaType: 'movie', progress: 0.25, server: 'beamcube', updatedAt: '2026-01-01T00:00:00' }]
  await sol(browser, { has: true, duration: 148 * MINUTE })
  await app.open(watchPath(MOVIE))
  await screen.getByRole('button', 'Resume').tap()
  await expect(player(browser).getByText(`At ${37 * MINUTE}`)).toBeVisible()
  await expect(embed(browser)).toHaveAttribute('src', new RegExp(`^https://www\\.vidy\\.st/movie/${MOVIE.id}\\?`))
})

signedInTest('so does an episode whose running time only the player knows', async ({ app, screen, browser, mockApi }) => {
  mockApi.state.continueWatching = [
    { tmdbId: SHOW.id, mediaType: 'tv', season: 2, episode: 3, progress: 0.25, server: 'vidy', updatedAt: '2026-01-01T00:00:00' },
  ]
  await sol(browser, { has: true, duration: 48 * MINUTE })
  await app.open(watchPath(SHOW))
  await screen.getByRole('button', 'Resume S2 · E3').tap()
  await expect(player(browser).getByText(`At ${12 * MINUTE}`)).toBeVisible()
  await expect(embed(browser)).toHaveAttribute('src', new RegExp(`/tv/${SHOW.id}/2/3\\?.*progress=${12 * MINUTE}$`))
})

test('a title it doesn’t have offers the next server', async ({ app, screen, browser }) => {
  // The site gives a film 20 s to start: a second here
  await browser.addInitScript(() => {
    const later = window.setTimeout
    window.setTimeout = ((run: () => void, ms?: number) => later(run, ms && ms > 5_000 ? ms / 20 : ms)) as typeof window.setTimeout
  })
  await sol(browser, { has: false })
  await app.open(watchPath(MOVIE))
  await screen.getByRole('button', /^Play/).first().tap()
  await expect(player(browser).getByText('Loading')).toBeVisible()
  await screen.getByRole('button', 'Try Sirius').tap()
  await expect(embed(browser)).toHaveAttribute('src', /^https:\/\/vidfast\.vc\//)
})
