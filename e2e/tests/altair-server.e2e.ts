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

/**
 * Altair's player: 'ready', then (when it `has` the title) the time as it moves
 * on, from `start` or wherever it's sent. Its buttons do what happens mid-film:
 * the viewer jumps to the middle, the stream breaks (and it says 'play' at 0,
 * with no picture, as it tries another source), it plays again.
 */
async function altair(browser: Browser, { has, duration = 0 }: { has: boolean; duration?: number }) {
  await browser.route(/^https:\/\/embed\.beamcube\.top\//, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><p>Loading</p><button id="middle">To the middle</button><button id="break">Break</button><button id="mend">Mend</button><script>
        let broken = false
        let from, played
        const goTo = (time) => ([from, played] = [time, 0])
        goTo(Number(new URLSearchParams(location.search).get('start') || 0))
        const say = (event, time = from + played) => parent.postMessage({ player: 'beamcube', event, time, duration: event === 'ready' ? 0 : ${duration} }, '*')
        say('ready')
        addEventListener('message', (e) => {
          if (e.data.player === 'beamcube' && e.data.command === 'seek') goTo(e.data.time)
        })
        document.querySelector('#middle').onclick = () => goTo(${duration} / 2)
        document.querySelector('#break').onclick = () => {
          broken = true
          say('error')
          say('play', 0)
        }
        document.querySelector('#mend').onclick = () => {
          broken = false
          goTo(from)
        }
        if (${has}) setInterval(() => {
          if (broken) return
          say('time')
          // Under a second in all, so the place it's left at is the one it was sent to
          played = Math.min(played + 0.1, 0.9)
          document.querySelector('p').textContent = 'At ' + from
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

test('a film that breaks midway offers another server, until it plays again', async ({ app, screen, browser }) => {
  await altair(browser, { has: true, duration: 148 * MINUTE })
  await app.open(watchPath(MOVIE))
  await screen.getByRole('combobox', 'Server').tap()
  await screen.getByRole('option', /^Altair/).tap()
  await screen.getByRole('button', /^Play/).first().tap()
  await expect(player(browser).getByText('At 0')).toBeVisible()
  await expect(screen.getByRole('button', 'Try another server')).toBeHidden()

  await player(browser).getByRole('button', { name: 'Break' }).click()
  await expect(screen.getByRole('button', 'Try another server')).toBeVisible()
  await player(browser).getByRole('button', { name: 'Mend' }).click()
  await expect(screen.getByRole('button', 'Try another server')).toBeHidden()
})

signedInTest('back from Premium, Altair goes on from where the film is by then', async ({ app, screen, browser, mockApi }) => {
  mockApi.state.continueWatching = [{ tmdbId: MOVIE.id, mediaType: 'movie', progress: 0.25, server: 'beamcube', updatedAt: '2026-01-01T00:00:00' }]
  await altair(browser, { has: true, duration: 148 * MINUTE })
  await app.open(watchPath(MOVIE))
  test.skip((await browser.evaluate(() => window.innerWidth)) < 768, 'on a phone the player fills the screen: no server list while it plays')
  await screen.getByRole('button', 'Resume').tap()
  await expect(player(browser).getByText(`At ${37 * MINUTE}`)).toBeVisible()
  await player(browser).getByRole('button', { name: 'To the middle' }).click()
  await expect(player(browser).getByText(`At ${74 * MINUTE}`)).toBeVisible()
  // The stream breaks there: the 0 it then says it's at isn't the viewer's place
  await player(browser).getByRole('button', { name: 'Break' }).click()
  await expect(screen.getByRole('button', 'Try another server')).toBeVisible()

  await screen.getByRole('combobox', 'Server').tap()
  await screen.getByRole('option', /^Premium/).tap()
  await expect(embed(browser)).toBeHidden()
  await screen.getByRole('combobox', 'Server').tap()
  await screen.getByRole('option', /^Altair/).tap()
  await expect(embed(browser)).toHaveAttribute('src', new RegExp(`[?&]start=${74 * MINUTE}(&|$)`))
})
