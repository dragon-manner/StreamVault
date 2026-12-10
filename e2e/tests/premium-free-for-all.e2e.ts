/**
 * Premium free for everyone: the admin picks a number of days in the
 * dashboard, and for that long anyone in the StreamVault app plays ⚡
 * Premium — no sign-in, no approval (the app's side — its guests, its
 * one-time notice — runs in the app build, which this suite doesn't serve).
 * The website keeps Premium for the app and says it's free there. Stopping
 * it early is one button. Deterministic: no agent steps.
 */

import { expect } from 'e2e'
import { adminTest, test } from './fixtures'
import { MOVIE, watchPath } from '../fixtures/data'

const DAY = 86_400_000

adminTest('the admin makes Premium free for everyone for 10 days, then stops it', async ({ app, screen, mockApi }) => {
  await app.open('/admin/dashboard')
  const card = screen.getByRole('region', 'Premium free for everyone')
  await expect(card.getByRole('status')).toHaveText('Off')

  await card.getByRole('spinbutton', 'Free for').fill('10')
  await card.getByRole('button', 'Make Premium free for everyone').tap()
  await expect(card.getByRole('status')).toContainText('10 days left')
  const promo = mockApi.state.premiumPromo
  expect(promo, 'the free period is saved').not.toBeNull()
  const length = Date.parse(promo!.endsAt) - Date.parse(promo!.startedAt)
  expect(Math.abs(length - 10 * DAY) < 60_000, 'it runs 10 days from now').toBe(true)

  await card.getByRole('button', 'Stop now').tap()
  await expect(card.getByRole('status')).toHaveText('Off')
  expect(mockApi.calls('PUT', '/admin/settings/premium-promo').map((c) => c.body)).toEqual([{ days: 10 }, { stop: true }])
})

test('while Premium is free, the website tells a guest it is free in the app', async ({ app, screen, mockApi }) => {
  const now = Date.now()
  mockApi.state.premiumPromo = { startedAt: new Date(now - DAY).toISOString(), endsAt: new Date(now + 9 * DAY).toISOString() }

  await app.open(watchPath(MOVIE))
  await screen.getByRole('combobox', 'Server').tap()
  await screen.getByRole('option', /^Premium/).tap()
  await screen.getByRole('button', /^Play( Now)?$/).first().tap()

  await expect(screen.getByText('Premium is free in the app until', { exact: false })).toBeVisible()
  await expect(screen.getByRole('link', 'Get the app')).toBeVisible()
  expect(mockApi.calls('POST', '/debrid/play')).toHaveLength(0)
})
