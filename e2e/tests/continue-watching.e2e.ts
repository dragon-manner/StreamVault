/**
 * Continue Watching, from a guest's first film to a signed-in show's next
 * episode: the place is the player's own, it survives every way out of the
 * player, and a backend that's down doesn't lose it. Deterministic: no agent
 * steps.
 *
 * The embed stand-in posts the position the way the real player does.
 */

import { expect } from 'e2e'
import type { Browser } from '@e2e-dev/web'
import { signedInTest, test } from './fixtures'
import { MOVIE, SHOW, watchPath } from '../fixtures/data'

const MINUTE = 60

/**
 * The default server's player, saying it is `position` seconds into `duration`.
 * It says "Playing" once it has told the page a few times: seen, the page knows.
 */
async function playerAt(browser: Browser, position: number, duration: number) {
  await browser.route(/^https:\/\/vidfast\.vc\//, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><p></p><script>
        const data = { event: 'timeupdate', currentTime: ${position}, duration: ${duration} }
        let told = 0
        setInterval(() => {
          parent.postMessage({ type: 'PLAYER_EVENT', data }, '*')
          if (++told === 3) document.querySelector('p').textContent = 'Playing'
        }, 50)
      </script>`,
    })
  )
}
const playing = (browser: Browser) => browser.frameLocator('.player-frame iframe').getByText('Playing')
const isPhone = async (browser: Browser) => (await browser.evaluate(() => window.innerWidth)) < 768

test('a guest leaves a film with the browser’s Back, and picks it up where it was', { tags: ['smoke'] }, async ({ app, screen, browser }) => {
  await playerAt(browser, 74 * MINUTE, 148 * MINUTE)
  await app.open('/')
  await app.open(watchPath(MOVIE))
  await screen.getByRole('button', /^Play/).first().tap()
  await expect(playing(browser)).toBeVisible()
  await browser.back()

  const card = screen.getByTestId('continue-card')
  await expect(card).toContainText('Inception')
  await expect(card).toContainText('1h 14m left')

  await app.open(watchPath(MOVIE))
  await expect(screen.getByRole('button', 'Resume')).toBeVisible()
  await expect(screen.getByRole('progressbar', 'Watched')).toBeVisible()
})

test('closing the tab keeps the place too', async ({ app, screen, browser }) => {
  await playerAt(browser, 37 * MINUTE, 148 * MINUTE)
  await app.open(watchPath(MOVIE))
  await screen.getByRole('button', /^Play/).first().tap()
  await expect(playing(browser)).toBeVisible()
  // A page that goes away without the app being told: a closed tab, a typed address
  await browser.goto(new URL('/', app.baseUrl).href)
  await expect(screen.getByTestId('continue-card')).toContainText('1h 51m left')
})

signedInTest('a finished episode moves the show on to the next one', async ({ app, screen, browser, mockApi }) => {
  await playerAt(browser, 47 * MINUTE, 47 * MINUTE)
  await app.open(watchPath(SHOW))
  await screen.getByRole('button', /^Play/).first().tap()
  await expect(playing(browser)).toBeVisible()
  await browser.goto(new URL('/', app.baseUrl).href)

  const card = screen.getByTestId('continue-card')
  await expect(card).toContainText('S1 · E2')
  await expect(card).toContainText('Next episode')
  await expect.poll(() => mockApi.state.continueWatching[0]).toMatchObject({ tmdbId: SHOW.id, mediaType: 'tv', season: 1, episode: 1, progress: 0.99 })

  await app.open(watchPath(SHOW))
  await expect(screen.getByRole('button', 'Play S1 · E2')).toBeVisible()
})

signedInTest('a backend that is down loses nothing: the place shows, and is sent once it answers', async ({ app, screen, browser, mockApi }) => {
  let up = false
  await browser.route(/api\.e2e\.test\/continue-watching$/, (route) =>
    up ? route.fallback() : route.fulfill({ status: 503, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' })
  )
  await playerAt(browser, 74 * MINUTE, 148 * MINUTE)
  await app.open(watchPath(MOVIE))
  await screen.getByRole('button', /^Play/).first().tap()
  await expect(playing(browser)).toBeVisible()
  await browser.goto(new URL('/', app.baseUrl).href)
  await expect(screen.getByTestId('continue-card')).toContainText('Inception')
  expect(mockApi.state.continueWatching).toHaveLength(0)

  up = true
  await browser.reload()
  await expect(screen.getByTestId('continue-card')).toContainText('Inception')
  await expect.poll(() => mockApi.state.continueWatching[0]).toMatchObject({ tmdbId: MOVIE.id, progress: 0.5 })
})

signedInTest('a title’s page resumes on the episode and the server it was left on', async ({ app, screen, mockApi }) => {
  mockApi.state.continueWatching = [
    { tmdbId: SHOW.id, mediaType: 'tv', season: 2, episode: 3, progress: 0.4, server: 'vidsrc_sh', updatedAt: '2026-01-01T00:00:00' },
  ]
  await app.open(watchPath(SHOW))
  await expect(screen.getByRole('button', 'Resume S2 · E3')).toBeVisible()
  await expect(screen.getByRole('combobox', 'Server')).toContainText('Canopus')
})

signedInTest('another server goes on from there, and the place is never put down to one that hasn’t played it', async ({ app, screen, browser, mockApi }) => {
  const kept = () => mockApi.state.continueWatching[0]
  await playerAt(browser, 74 * MINUTE, 148 * MINUTE)
  await app.open(watchPath(MOVIE))
  // On a phone the player fills the screen: servers are changed before it plays
  if (await isPhone(browser)) return
  await screen.getByRole('button', /^Play/).first().tap()
  await expect(playing(browser)).toBeVisible()
  await screen.getByRole('combobox', 'Server').tap()
  await screen.getByRole('option', /^Canopus/).tap()
  await expect.poll(kept).toMatchObject({ tmdbId: MOVIE.id, progress: 0.5, server: 'vidfast_pro' })

  // This one's player says nothing: a minute with it open counts from where the last one was
  await browser.evaluate(() => {
    const now = Date.now
    Date.now = () => now() + 60_000
    return null
  })
  await screen.getByRole('button', 'Back to details').first().tap()
  await expect.poll(kept).toMatchObject({ tmdbId: MOVIE.id, server: 'vidsrc_sh' })
  expect(kept()?.progress).toBeGreaterThan(0.5)
  expect(kept()?.progress).toBeLessThan(0.52)
})

signedInTest('an episode picked in the player is still the one picked after it', async ({ app, screen, browser, mockApi }) => {
  mockApi.state.continueWatching = [{ tmdbId: SHOW.id, mediaType: 'tv', season: 1, episode: 1, progress: 0.4, updatedAt: '2026-01-01T00:00:00' }]
  await app.open(watchPath(SHOW))
  if (await isPhone(browser)) return
  await screen.getByRole('button', 'Resume S1 · E1').tap()
  await screen.getByRole('button', 'Next episode').tap()
  await screen.getByRole('button', 'Back to details').first().tap()
  await expect(screen.getByRole('button', /^Play Now$/)).toBeVisible()
  await expect(screen.getByRole('combobox', 'Episode')).toContainText('2')
})

signedInTest('a title can be taken off the row', async ({ app, screen, mockApi }) => {
  mockApi.state.continueWatching = [{ tmdbId: MOVIE.id, mediaType: 'movie', progress: 0.5, updatedAt: '2026-01-01T00:00:00' }]
  await app.open('/')
  await screen.getByRole('button', 'Remove Inception from Continue Watching').tap()
  await expect(screen.getByTestId('continue-card')).toBeHidden()
  await expect.poll(() => mockApi.state.continueWatching.length).toBe(0)
})
