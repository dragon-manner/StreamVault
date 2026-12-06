/**
 * ⚡ The Premium player's Netflix-style extras: Skip Intro while the intro
 * plays (its times come from TheIntroDB, through the backend's
 * /skip-segments), and the brightness setting. Deterministic: no agent
 * steps — the film is paused at the start, so the intro can't run out
 * before the tap. The skip plays the 90 s converted stream: the 8 s clip is
 * served whole, and a browser won't seek in a file it can't ask for ranges of.
 *
 * Which intro or recap to offer, and when credits count, is unit-tested:
 * src/lib/skipSegments.test.ts; the brightness levels, playerBrightness.test.ts.
 */

import { expect } from 'e2e'
import { adminTest } from './fixtures'
import { MOVIE, convertedPlayback, watchPath } from '../fixtures/data'

/** Run in the page: the film paused. */
const PAUSE = () => document.querySelector('video')?.pause()

adminTest('Skip Intro shows while the intro plays and jumps past it', async ({ app, screen, browser, mockApi }) => {
  // The 90 s converted stream: seekable (the 8 s clip is served whole, so a browser won't seek in it)
  mockApi.on('POST', '/debrid/play', { json: convertedPlayback() })
  mockApi.state.skipSegments[`movie:${MOVIE.id}`] = { intro: [{ start: 0, end: 40 }] }
  await app.open(watchPath(MOVIE))
  await screen.getByRole('combobox', 'Server').tap()
  await screen.getByRole('option', /^Premium/).tap()
  await screen.getByRole('button', /^Play( Now)?$/).first().tap()
  await expect(screen.getByTestId('debrid-video')).toBeVisible()
  await expect.poll(() => browser.evaluate(() => (document.querySelector('video')?.currentTime ?? 0) > 0)).toBe(true)
  await browser.evaluate(() => document.querySelector('video')?.pause())

  const skip = screen.getByRole('button', 'Skip Intro')
  await expect(skip).toBeVisible()
  await skip.tap()
  await expect(skip).toBeHidden()
  // The player's clock is the file's (a converted stream restarts at the jump)
  await expect(screen.getByRole('button', /^Show time (remaining|played)$/)).toContainText(/^0:(39|4\d)/)
  expect(mockApi.calls('GET', '/skip-segments/movie/:id').length, 'asked once the file was ready').toBeGreaterThan(0)
})

adminTest('no Skip Intro where nobody timed the intro', async ({ app, screen, browser }) => {
  await app.open(watchPath(MOVIE))
  await screen.getByRole('combobox', 'Server').tap()
  await screen.getByRole('option', /^Premium/).tap()
  await screen.getByRole('button', /^Play( Now)?$/).first().tap()
  await expect(screen.getByTestId('debrid-video')).toBeVisible()
  // Playing, then paused
  await expect.poll(() => browser.evaluate(() => (document.querySelector('video')?.currentTime ?? 0) > 0)).toBe(true)
  await browser.evaluate(PAUSE)
  await expect(screen.getByRole('button', /^Settings/)).toBeVisible()
  await expect(screen.getByRole('button', 'Skip Intro')).toHaveCount(0)
})

adminTest('Brightness in the settings lifts the picture, and resets to 100%', async ({ app, screen, browser }) => {
  await app.open(watchPath(MOVIE))
  await screen.getByRole('combobox', 'Server').tap()
  await screen.getByRole('option', /^Premium/).tap()
  await screen.getByRole('button', /^Play( Now)?$/).first().tap()
  await expect(screen.getByTestId('debrid-video')).toBeVisible()
  // Playing, then paused
  await expect.poll(() => browser.evaluate(() => (document.querySelector('video')?.currentTime ?? 0) > 0)).toBe(true)
  await browser.evaluate(PAUSE)
  await screen.getByRole('button', /^Settings/).tap()
  await screen.getByRole('button', /^Brightness/).tap()
  await screen.getByRole('button', 'Brighter').tap()
  await screen.getByRole('button', 'Brighter').tap()
  await expect(screen.getByText('120%')).toBeVisible()
  expect(await browser.evaluate(() => document.querySelector('video')?.style.filter)).toBe('brightness(1.2)')

  await screen.getByRole('button', 'Reset to 100%').tap()
  await expect(screen.getByText('100%')).toBeVisible()
  expect(await browser.evaluate(() => document.querySelector('video')?.style.filter), 'no filter at all at 100%').toBe('')
})
