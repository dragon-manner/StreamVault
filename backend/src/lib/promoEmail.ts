import type { Email } from './mailer'

/**
 * The note to registered members when the admin makes Premium free for
 * everyone (lib/premiumPromo), sent by scripts/send-promo-email.ts.
 *
 * Plain text only — no HTML, no images, two links, one person per email,
 * their first name in the greeting — so Gmail reads it as a note from
 * someone, not a campaign: it lands in the inbox, not Promotions.
 */

export const ANDROID_APK_URL = 'https://stream-vault.site/apk'
export const DESKTOP_APP_URL = 'https://github.com/dragon-manner/StreamVault/releases/latest'

/** First name for the greeting — nothing that looks like an email address. */
export function greetingName(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0]
  if (!first || first.includes('@') || first.length > 40) return null
  return first
}

export function buildPromoEmail(to: string, opts: { name?: string | null; days: number; lastDay: string }): Email {
  const first = greetingName(opts.name)
  const days = `${opts.days} ${opts.days === 1 ? 'day' : 'days'}`
  const text = [
    first ? `Hi ${first},` : 'Hi,',
    '',
    'Quick one from StreamVault.',
    '',
    `For the next ${days}, until ${opts.lastDay}, Premium is free for everyone in the StreamVault app. No account, no sign-in, nothing to request: install the app, pick a movie or a show, and press Play. It plays in 4K or 1080p, with no ads.`,
    '',
    'Nothing changes for your own account. If you already have Premium, you keep it after these days too.',
    '',
    'If you know someone who would enjoy this, please pass it on: friends, family, the group chat. We would love to get as many people as possible watching on StreamVault again.',
    '',
    'Get the app:',
    `Android phone or TV: ${ANDROID_APK_URL}`,
    `Linux and Windows: ${DESKTOP_APP_URL}`,
    '',
    'Already have it? Open it and accept the update when it asks, so it knows about the free days.',
    '',
    'Enjoy the films,',
    'Team StreamVault',
  ].join('\n')
  return { to, subject: `Premium is free for everyone for the next ${days}`, text }
}
