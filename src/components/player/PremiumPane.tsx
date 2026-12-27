/**
 * The ⚡ Premium server's slot in the player.
 *
 * Premium (Real-Debrid) plays for the site's admin and for signed-in accounts
 * the admin approved in the dashboard — the backend refuses everyone else —
 * so this is the gate in front of the real player: those viewers get
 * DebridPlayerPane, anyone else a short notice saying why, with the sign-ins.
 *
 * It is also the code-splitting seam: DebridPlayerPane, its controls and
 * hls.js are fetched only once someone who may use Premium opens it.
 */

import { Suspense, lazy, useState } from 'react'
import { Link } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { usePremiumAccess } from '@/hooks/usePremiumAccess'
import { useSignInAgain } from '@/hooks/useSignInAgain'
import type { AccessReason } from '@/lib/premiumAccess'
import AdminLoginModal from '@/components/admin/AdminLoginModal'
import type { DebridPlayerPaneProps } from './DebridPlayerPane'
import { ActionRow, PaneBackdrop, PremiumLoading, StatusMessage, primaryAction, secondaryAction } from './PremiumLoading'
import { loadDebridPlayer } from './loadDebridPlayer'
import { promoEndDay } from '@/lib/premiumPromo'
import { useLeaveFullscreenWhen } from '@/lib/shellWindow'

const DebridPlayerPane = lazy(() => loadDebridPlayer().then((module) => ({ default: module.DebridPlayerPane })))

/** Why Premium won't play, and — `elsewhere` — what still does. */
const NOTICES: Record<Exclude<AccessReason, 'granted'>, { heading: string; body: string; elsewhere: string }> = {
  'sign-in-required': {
    heading: 'Premium is invite-only',
    body: "It plays for the site's admin and for accounts the admin approves.",
    elsewhere: 'Every other server is free and open to everyone.',
  },
  'not-approved': {
    heading: 'Premium is invite-only',
    body: "Your account doesn't have Premium access.",
    elsewhere: 'Every other server is free and open to everyone.',
  },
  paused: {
    heading: 'Your Premium access is paused',
    body: 'The admin has paused Premium for your account for now.',
    elsewhere: 'Every other server still works.',
  },
  'paused-for-all': {
    heading: 'Premium is paused right now',
    body: 'Premium is switched off for the moment.',
    elsewhere: 'Every other server still works.',
  },
  suspended: {
    heading: 'This account is suspended',
    body: 'The admin has suspended this account.',
    elsewhere: 'You can still watch on every other server.',
  },
  'update-required': {
    heading: 'Update the app to keep using Premium',
    body: 'This version of StreamVault is too old for Premium. Update it from My Space → About (or download the latest release).',
    elsewhere: 'Every other server still works.',
  },
  'app-only': {
    heading: 'Your Premium is in the app',
    body: 'Premium on your account plays in the StreamVault app for Android, Linux and Windows.',
    elsewhere: 'Every other server works here.',
  },
  'sign-in-over': {
    heading: 'Sign in again to watch with Premium',
    body: 'Your sign-in has ended.',
    elsewhere: 'Every other server works without it.',
  },
  'check-failed': {
    heading: 'We couldn’t check your Premium access',
    body: 'StreamVault’s server didn’t answer. We’ll keep trying.',
    elsewhere: 'Every other server still works.',
  },
}

const APP_DOWNLOAD_URL = 'https://github.com/dragon-manner/StreamVault/releases/latest'

interface PremiumPaneProps extends DebridPlayerPaneProps {
  /**
   * What still plays when Premium doesn't, said under the reason — "every
   * other server" unless the page has none (the F1 archive).
   */
  elsewhere?: string
}

export function PremiumPane({ elsewhere, ...props }: PremiumPaneProps) {
  const access = usePremiumAccess()
  // The admin token lands a moment before the sign-in animation ends; stay on
  // the notice until the modal says it's done, so the animation isn't cut off.
  const [signingIn, setSigningIn] = useState(false)
  const signInAgain = useSignInAgain()
  // The desktop app: a notice instead of the film is no place to be stuck full screen
  useLeaveFullscreenWhen(!access.loading && !access.premium)

  if (access.loading) {
    return (
      <PremiumLoading
        backdropUrl={props.backdropUrl}
        onSwitchServer={props.onSwitchServer}
        switchLabel={props.exitLabel}
        onBack={props.onBack}
        title={props.title}
        step="find"
        percent={null}
        message="Checking your access…"
      />
    )
  }

  if (!access.premium || signingIn) {
    // Premium is free for everyone right now — in the app (the website's guests and unapproved accounts land here)
    const freeInApp = !!access.freeUntil && ['sign-in-required', 'not-approved', 'app-only'].includes(access.reason)
    const notice = freeInApp
      ? {
          heading: `Premium is free in the app until ${promoEndDay(access.freeUntil!)}`,
          body: 'No account and no sign-in needed: get the StreamVault app for Android, Linux or Windows, pick a title and press Play.',
          elsewhere: 'Every other server works here too.',
        }
      : NOTICES[access.reason === 'granted' ? 'sign-in-required' : access.reason]
    return (
      <PaneBackdrop backdropUrl={props.backdropUrl} onBack={props.onBack}>
        <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-white/10" aria-hidden="true">
          <Lock className="h-5 w-5 text-white/80" />
        </span>
        <StatusMessage heading={notice.heading} body={`${notice.body} ${elsewhere ?? notice.elsewhere}`} />
        <ActionRow>
          <button onClick={props.onSwitchServer} className={primaryAction}>
            {props.exitLabel ?? 'Switch server'}
          </button>
          {(access.reason === 'app-only' || freeInApp) && (
            <a href={APP_DOWNLOAD_URL} target="_blank" rel="noopener noreferrer" className={secondaryAction}>
              Get the app
            </a>
          )}
          {access.reason === 'sign-in-required' && !freeInApp && (
            <Link to="/login" className={secondaryAction}>
              Sign in
            </Link>
          )}
          {access.reason === 'sign-in-over' && (
            <button onClick={signInAgain} className={secondaryAction}>
              Sign in again
            </button>
          )}
          {access.reason === 'check-failed' && (
            <button onClick={access.retry} className={secondaryAction}>
              Try again
            </button>
          )}
          <button onClick={() => setSigningIn(true)} className={secondaryAction}>
            Admin sign-in
          </button>
        </ActionRow>
        <AdminLoginModal isOpen={signingIn} onClose={() => setSigningIn(false)} onSuccess={() => setSigningIn(false)} />
      </PaneBackdrop>
    )
  }

  return (
    <Suspense
      fallback={
        <PremiumLoading
          backdropUrl={props.backdropUrl}
          onSwitchServer={props.onSwitchServer}
          switchLabel={props.exitLabel}
          onBack={props.onBack}
          title={props.title}
          step="find"
          percent={null}
          message="Loading the Premium player…"
        />
      }
    >
      <DebridPlayerPane {...props} />
    </Suspense>
  )
}
