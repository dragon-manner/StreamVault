/**
 * Tell every registered member that Premium is free for everyone (the
 * admin's free period, lib/premiumPromo) — the plain-text note in
 * lib/promoEmail, one email per person, through Resend.
 *
 *   cd backend
 *   bun --env-file=../.env.local --env-file=.env scripts/send-promo-email.ts            # dry run: who and what
 *   bun --env-file=../.env.local --env-file=.env scripts/send-promo-email.ts --send --log <file>
 *
 * Needs SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY and RESEND_API_KEY. Refuses
 * unless a free period is running (the email would be wrong). Every address
 * sent to is appended to the --log file, and an address already in it is
 * skipped, so a run that stops halfway can be run again without sending
 * anyone a second copy. Suspended accounts are left out. Addresses are never
 * printed — only counts.
 */

import { appendFileSync, existsSync, readFileSync } from 'fs'
import { supabaseAdmin } from '../src/lib/supabase'
import { sendEmail } from '../src/lib/mailer'
import { getPremiumPromo } from '../src/lib/premiumPromo'
import { buildPromoEmail } from '../src/lib/promoEmail'

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/
/** Resend allows a couple of sends a second; keep well under it. */
const GAP_MS = 700

const args = process.argv.slice(2)
const send = args.includes('--send')
const logIndex = args.indexOf('--log')
const logFile = logIndex >= 0 ? args[logIndex + 1] : null

/** The last day it's free, as people say it: an end in the small hours is the night of the day before. */
function lastDay(endsAt: string): string {
  const end = new Date(endsAt)
  if (end.getHours() < 6) end.setDate(end.getDate() - 1)
  return end.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
}

async function main() {
  if (send && !logFile) throw new Error('--send needs --log <file>, so a second run never emails anyone twice')

  const promo = await getPremiumPromo()
  if (!promo.active || !promo.endsAt) throw new Error('Premium is not free for everyone right now — start it in the admin dashboard first')
  const days = Math.max(1, Math.ceil((Date.parse(promo.endsAt) - Date.now()) / 86_400_000))
  const until = lastDay(promo.endsAt)

  const { data, error } = await supabaseAdmin.from('User').select('email, name, suspendedAt')
  if (error) throw new Error(`Could not read the accounts: ${error.message}`)
  const seen = new Set<string>()
  const people: { email: string; name: string | null }[] = []
  for (const row of (data ?? []) as { email: string | null; name: string | null; suspendedAt: string | null }[]) {
    const email = row.email?.trim()
    if (!email || !EMAIL_RE.test(email) || row.suspendedAt) continue
    if (seen.has(email.toLowerCase())) continue
    seen.add(email.toLowerCase())
    people.push({ email, name: row.name })
  }

  const done = new Set(
    logFile && existsSync(logFile)
      ? readFileSync(logFile, 'utf8')
          .split('\n')
          .map((l) => l.trim().toLowerCase())
          .filter(Boolean)
      : []
  )
  const todo = people.filter((p) => !done.has(p.email.toLowerCase()))

  console.log(`Free for everyone: ${days} days, until ${until} (ends ${promo.endsAt})`)
  console.log(`Members with an email: ${people.length} · already sent: ${people.length - todo.length} · to send: ${todo.length}`)
  const sample = buildPromoEmail('member@example.com', { name: 'Riley Example', days, lastDay: until })
  console.log(`\nSubject: ${sample.subject}\n\n${sample.text}\n`)
  if (!send) {
    console.log('Dry run — nothing sent. Add --send --log <file> to send.')
    return
  }

  let sent = 0
  let failed = 0
  let failedInARow = 0
  for (const person of todo) {
    const result = await sendEmail(buildPromoEmail(person.email, { name: person.name, days, lastDay: until }))
    if (result === 'sent') {
      sent++
      failedInARow = 0
      appendFileSync(logFile!, `${person.email}\n`)
    } else {
      failed++
      failedInARow++
      if (result === 'not-configured') throw new Error('RESEND_API_KEY is not set')
      // Something's wrong with the key or the domain, not this address: stop rather than fail through the list
      if (failedInARow >= 3) throw new Error(`Stopped: 3 sends in a row failed (sent ${sent} before that)`)
    }
    await new Promise((r) => setTimeout(r, GAP_MS))
  }
  console.log(`Sent ${sent}, failed ${failed}${failed ? ' — run it again with the same --log to retry those' : ''}.`)
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  }
)
