/**
 * ⚡ A release that doesn't play smoothly is swapped for one that does, the
 * way the viewer would from the Quality menu — found in the background
 * while the film plays on, started where the viewer was, and said so with
 * an Undo. It never steps under 1080p by itself: a smaller copy is only
 * offered. Deterministic: no agent steps.
 *
 * No headless browser drops frames on cue, so the device's frame counter
 * (getVideoPlaybackQuality) is stood in for: a third of the frames of the
 * converted stream never reach the screen.
 *
 * Which stalls and dropped frames count, and which release to move to, is
 * unit-tested: src/lib/streamRecovery.test.ts and releasePlayback.test.ts.
 */

import { expect } from 'e2e'
import { adminTest } from './fixtures'
import { MOVIE, convertedPlayback, release, watchPath } from '../fixtures/data'

/** Settling after the start (8 s), a full window of judder (10 s) read every 2 s, then the new release. */
const SWITCH_WAIT_MS = 35_000

/** A third of the converted stream's frames never reach the screen. */
const judder = (browser: { addInitScript(script: () => void): Promise<unknown> }) =>
  browser.addInitScript(() => {
    const since = performance.now()
    HTMLVideoElement.prototype.getVideoPlaybackQuality = function (this: HTMLVideoElement) {
      const total = Math.floor(((performance.now() - since) / 1000) * 24)
      // Real-Debrid's converted stream plays through hls.js, from a blob: address.
      const dropped = this.currentSrc.startsWith('blob:') ? Math.floor(total / 3) : 0
      return { totalVideoFrames: total, droppedVideoFrames: dropped, corruptedVideoFrames: 0, creationTime: performance.now() }
    }
  })

// Seeders put BIG first
const BIG = { name: 'Inception.2010.1080p.BluRay.x264.AAC-BIG', size: String(9_000_000_000), seeders: '900' }
const LIGHT = { name: 'Inception.2010.1080p.WEBRip.x264.AAC-LIGHT', size: String(2_500_000_000), seeders: '50' }
const SMALL = { name: 'Inception.2010.720p.BluRay.x264.AAC-SMALL', size: String(1_500_000_000) }

adminTest('a release that judders is swapped for a lighter 1080p one, and Undo goes back', async ({ app, screen, browser, mockApi }) => {
  await judder(browser)
  const [big, light, small] = [release(BIG), release(LIGHT), release(SMALL)]
  mockApi.on('GET', '/debrid/media-search', { json: { data: [big, light, small] } })
  mockApi.on('POST', '/debrid/play', { json: convertedPlayback() })
  const played = () => mockApi.calls('POST', '/debrid/play').map((c) => (c.body as { hash: string }).hash)

  await app.open(watchPath(MOVIE))
  await screen.getByRole('combobox', 'Server').tap()
  await screen.getByRole('option', /^Premium/).tap()
  await screen.getByRole('button', /^Play( Now)?$/).first().tap()
  await expect(screen.getByTestId('debrid-video')).toBeVisible()
  // The lighter 1080p one is asked about too, in case it played from its file (it doesn't: both convert).
  const atStart = played()
  expect(atStart[0], 'starts on the 1080p release').toBe(big.info_hash)

  const notice = screen.getByText(/^Switched to 1080p · 2\.33 GB — the last copy wasn’t playing smoothly on this device\.$/)
  await expect(notice).toBeVisible({ timeout: SWITCH_WAIT_MS })
  expect(played().slice(atStart.length), 'moved to the lighter release').toEqual([light.info_hash])
  await expect(screen.getByTestId('debrid-video')).toBeVisible()

  await screen.getByRole('button', 'Undo').tap()
  await expect(notice).toBeHidden()
  await expect(screen.getByTestId('debrid-video')).toBeVisible()
  expect(played().slice(atStart.length), 'back on the release the viewer had').toEqual([light.info_hash, big.info_hash])
  expect(played(), 'the 720p one is never asked for').not.toContain(small.info_hash)
})

adminTest('when only a 720p copy is lighter, it is offered and not taken', async ({ app, screen, browser, mockApi }) => {
  await judder(browser)
  const [big, small] = [release(BIG), release(SMALL)]
  mockApi.on('GET', '/debrid/media-search', { json: { data: [big, small] } })
  mockApi.on('POST', '/debrid/play', { json: convertedPlayback() })
  const played = () => mockApi.calls('POST', '/debrid/play').map((c) => (c.body as { hash: string }).hash)

  await app.open(watchPath(MOVIE))
  await screen.getByRole('combobox', 'Server').tap()
  await screen.getByRole('option', /^Premium/).tap()
  await screen.getByRole('button', /^Play( Now)?$/).first().tap()
  await expect(screen.getByTestId('debrid-video')).toBeVisible()

  const offer = screen.getByRole('button', /^Switch to 720p · 1\.4 GB$/)
  await expect(offer).toBeVisible({ timeout: SWITCH_WAIT_MS })
  expect(played(), 'still on the 1080p release').toEqual([big.info_hash])

  await offer.tap()
  await expect(screen.getByTestId('debrid-video')).toBeVisible()
  await expect.poll(played).toEqual([big.info_hash, small.info_hash])
})
