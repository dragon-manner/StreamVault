/**
 * What a title's page and card say before anything plays: the trailer,
 * episode ratings, the franchise it's part of, and the card's preview, which
 * waits until the pointer has rested on it. Deterministic: no agent steps.
 */

import { expect } from 'e2e'
import type { Browser } from '@e2e-dev/web'
import { test } from './fixtures'
import { FRANCHISE, MOVIE, SHOW, watchPath } from '../fixtures/data'

const TRAILER = /^https:\/\/www\.youtube-nocookie\.com\/embed\/e2e-trailer\?/
const isPhone = async (browser: Browser) => (await browser.evaluate(() => window.innerWidth)) < 768

test('the trailer plays over the page, and closes back to it', async ({ app, screen, browser }) => {
  await app.open(watchPath(MOVIE))
  await screen.getByRole('button', 'Trailer').tap()
  const dialog = screen.getByRole('dialog', /Trailer/)
  await expect(browser.locator('iframe[title="Inception — trailer"]')).toHaveAttribute('src', TRAILER)
  await dialog.getByRole('button', 'Close trailer').tap()
  await expect(dialog).toBeHidden()
  await expect(screen.getByRole('heading', 'Inception', { level: 1 })).toBeVisible()
})

test('a title without a trailer offers none', async ({ app, screen, mockApi }) => {
  mockApi.on('GET', '/tmdb/:type(movie|tv)/:id(\\d+)/videos', { json: { results: [] } })
  await app.open(watchPath(MOVIE))
  await expect(screen.getByRole('button', /^Play/).first()).toBeVisible()
  await expect(screen.getByRole('button', 'Trailer')).toBeHidden()
})

test('a refresh that fails leaves the title on screen, and playing', async ({ app, screen, browser, mockApi }) => {
  await app.open(watchPath(MOVIE))
  await screen.getByRole('button', /^Play/).first().tap()
  const player = browser.locator('.player-frame iframe')
  await expect(player).toBeVisible()
  const DETAILS = '/tmdb/:type(movie|tv)/:id(\\d+)'
  const asked = mockApi.calls('GET', DETAILS).length
  mockApi.on('GET', DETAILS, { status: 503, json: {} })
  // Hours in, the connection drops and comes back
  await browser.evaluate(() => {
    const now = Date.now
    Date.now = () => now() + 3 * 60 * 60 * 1000
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
    return null
  })
  // The first try and the retry
  await expect.poll(() => mockApi.calls('GET', DETAILS).length).toBe(asked + 2)
  await expect(player).toBeVisible()
  await expect(screen.getByRole('heading', /Couldn.t load/)).toBeHidden()
})

test('episodes are listed with their ratings, once enough people have voted', async ({ app, screen }) => {
  await app.open(watchPath(SHOW))
  const episodes = screen.getByRole('region', 'Episodes')
  await expect(episodes.getByRole('button', /^Episode 2: .*, rated 8\.1$/)).toBeVisible()
  await expect(episodes.getByRole('button', /^Episode 5: /)).toBeVisible()
  await expect(episodes.getByRole('button', /^Episode 5: .*rated/)).toBeHidden()
})

test('a show is browsed by season', async ({ app, screen, browser }) => {
  await app.open(watchPath(SHOW))
  const episodes = screen.getByRole('region', 'Episodes')
  // Season 2 has 13 episodes in the fixture, season 1 only 7
  await expect(episodes.getByRole('listitem')).toHaveCount(7)
  if (await isPhone(browser)) {
    await episodes.getByRole('combobox', 'Season').tap()
    await screen.getByRole('option', 'Season 2').tap()
  } else {
    // Picking what Play starts turns the list below to it as well
    await screen.getByRole('combobox', 'Season').first().tap()
    await screen.getByRole('option', 'Season 2').tap()
    await screen.getByRole('combobox', 'Episode').tap()
    await screen.getByRole('option', 'Episode 13').tap()
  }
  await expect(episodes.getByRole('listitem')).toHaveCount(13)
})

test('the franchises are on the film tab, whichever tab was opened first', async ({ app, screen, browser }) => {
  await app.open('/tv')
  const banner = screen.getByRole('banner')
  await banner.getByRole((await isPhone(browser)) ? 'tab' : 'link', 'Movies').tap()
  await expect(browser).toHaveURL(/\/movies$/)
  // Down the page as a reader goes: the row loads as it comes near
  await expect
    .poll(() =>
      browser.evaluate(() => {
        window.scrollBy(0, 300)
        return !!document.querySelector('a[href="/franchises"] svg')
      })
    )
    .toBe(true)
  await expect(screen.getByRole('region', 'Franchises').getByRole('link', new RegExp(FRANCHISE.name))).toBeVisible()
})

test('a film leads to its franchise: everything in it, in order', { tags: ['smoke'] }, async ({ app, screen, browser }) => {
  await app.open(watchPath(MOVIE))
  await screen.getByRole('link', /Part of Dream Heist/).tap()
  await expect(browser).toHaveURL(new RegExp(`/franchise/${FRANCHISE.slug}$`))
  await expect(screen.getByRole('heading', FRANCHISE.name, { level: 1 })).toBeVisible()
  await expect(screen.getByText('2 films')).toBeVisible()
  await expect(screen.getByTestId('media-card')).toHaveCount(3)

  await screen.getByRole('button', 'Series').tap()
  await expect(screen.getByTestId('media-card')).toHaveCount(1)
  await screen.getByTestId('media-card').tap()
  await expect(screen.getByRole('heading', 'Breaking Bad', { level: 1 })).toBeVisible()
})

test('all franchises are listed; one that does not exist says so', async ({ app, screen }) => {
  await app.open('/franchises')
  await screen.getByRole('link', FRANCHISE.name).tap()
  await expect(screen.getByRole('heading', FRANCHISE.name, { level: 1 })).toBeVisible()

  await app.open('/franchise/nothing-here')
  await expect(screen.getByRole('heading', "This franchise didn't load")).toBeVisible()
})

test('the preview waits for the pointer to rest four seconds, then shows the trailer', async ({ app, screen, browser }) => {
  await app.open(`/franchise/${FRANCHISE.slug}`)
  if (await isPhone(browser)) return // a finger has nothing to hover with
  const card = screen.getByTestId('media-card').first()
  await expect(card).toBeVisible()
  await browser.evaluate(() => {
    const seen = window as unknown as { hoveredAt: number; previewAfter: number }
    document.querySelector('[data-testid="media-card"]')?.addEventListener('pointerenter', () => (seen.hoveredAt ||= performance.now()))
    new MutationObserver((_, observer) => {
      if (!document.querySelector('[data-testid="quick-view"]')) return
      seen.previewAfter = performance.now() - seen.hoveredAt
      observer.disconnect()
    }).observe(document.body, { childList: true, subtree: true })
    return true
  })
  await card.hover()
  const preview = screen.getByTestId('quick-view')
  await expect(preview).toBeVisible({ timeout: 8_000 })
  expect(await browser.evaluate(() => (window as unknown as { previewAfter: number }).previewAfter)).toBeGreaterThanOrEqual(3_900)
  await expect(browser.locator('[data-testid="quick-view"] iframe')).toHaveAttribute('src', TRAILER)
})
