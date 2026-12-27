/**
 * Altair (Beamcube, embed.beamcube.top): picked from the server list, it goes
 * on from where the viewer was, and a title it doesn't have offers another
 * server. Deterministic: no agent steps.
 *
 * The stand-in posts what the real player posts (measured 2026-12-27),
 * 'ready' included, which it sends for an episode it doesn't have too.
 */

import { expect } from 'e2e'
import type { Browser } from '@e2e-dev/web'
import { signedInTest, test } from './fixtures'
import { MOVIE, SHOW, watchPath } from '../fixtures/data'

const MINUTE = 60

/** Altair's player: 'ready', then (when it `has` the title) the time, from `start` or wherever it's sent. */
async function altair(browser: Browser, { has, duration = 0 }: { has: boolean; duration?: number }) {
  await browser.route(/^https:\/\/embed\.beamcube\.top\//, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><p>Loading</p><script>
        let time = Number(new URLSearchParams(location.search).get('start') || 0)
        const say = (event) => parent.postMessage({ player: 'beamcube', event, time, duration: event === 'ready' ? 0 : ${duration} }, '*')
        say('ready')
        addEventListener('message', (e) => {
          if (e.data.player === 'beamcube' && e.data.command === 'seek') time = e.data.time
        })
        if (${has}) setInterval(() => {
          say('time')
          document.querySelector('p').textContent = 'At ' + time
        }, 50)
      </script>`,
    })
  )
}
const player = (browser: Browser) => browser.frameLocator('.player-frame iframe')
const embed = (browser: Browser) => browser.locator('.player-frame iframe')

test('Altair is picked from the list and plays the film', async ({ app, screen, browser, mockApi }) => {
  await altair(browser, { has: true, duration: 148 * MINUTE })
  await app.open(watchPath(MOVIE))
  await screen.getByRole('combobox', 'Server').tap()
  await screen.getByRole('option', /^Altair/).tap()
  await screen.getByRole('button', /^Play/).first().tap()

  await expect(embed(browser)).toHaveAttribute('src', new RegExp(`^https://embed\\.beamcube\\.top/embed/movie/${MOVIE.id}\\?`))
  await expect(player(browser).getByText('At 0')).toBeVisible()
  expect(mockApi.calls('GET', '/beamcube/check')[0].query.get('id')).toBe(String(MOVIE.id))
})

signedInTest('a film goes on from where it was left', async ({ app, screen, browser, mockApi }) => {
  mockApi.state.continueWatching = [{ tmdbId: MOVIE.id, mediaType: 'movie', progress: 0.5, server: 'beamcube', updatedAt: '2026-01-01T00:00:00' }]
  await altair(browser, { has: true, duration: 148 * MINUTE })
  await app.open(watchPath(MOVIE))
  await screen.getByRole('button', 'Resume').tap()
  await expect(player(browser).getByText(`At ${74 * MINUTE}`)).toBeVisible()
})

signedInTest('so does an episode whose running time only the player knows', async ({ app, screen, browser, mockApi }) => {
  mockApi.state.continueWatching = [
    { tmdbId: SHOW.id, mediaType: 'tv', season: 2, episode: 3, progress: 0.5, server: 'beamcube', updatedAt: '2026-01-01T00:00:00' },
  ]
  await altair(browser, { has: true, duration: 48 * MINUTE })
  await app.open(watchPath(SHOW))
  await screen.getByRole('button', 'Resume S2 · E3').tap()
  await expect(embed(browser)).toHaveAttribute('src', new RegExp(`/embed/tv/${SHOW.id}/2/3\\?`))
  await expect(player(browser).getByText(`At ${24 * MINUTE}`)).toBeVisible()
})

signedInTest('a title Altair doesn’t have says so, and offers another server', async ({ app, screen, browser, mockApi }) => {
  mockApi.state.continueWatching = [{ tmdbId: MOVIE.id, mediaType: 'movie', progress: 0.5, server: 'beamcube', updatedAt: '2026-01-01T00:00:00' }]
  mockApi.on('GET', '/beamcube/check', { json: { available: false, type: 'movie', embedUrl: '', error: 'Title not found' } })
  await altair(browser, { has: false })
  await app.open(watchPath(MOVIE))
  await screen.getByRole('button', 'Resume').tap()
  await expect(player(browser).getByText('Loading')).toBeVisible()
  await expect(screen.getByText('This server doesn’t have this title.')).toBeVisible()
  await expect(screen.getByRole('button', 'Try another server')).toBeVisible()
})
