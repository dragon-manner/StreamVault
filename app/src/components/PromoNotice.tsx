import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, m } from 'framer-motion'
import { Zap } from '@/components/icons'
import { Button } from './kit'
import { LogoMark } from './Logo'
import { useAvailableUpdate } from '@app/native/updates'
import { daysWord, promoDaysLeft, promoEndDay, usePremiumPromo } from '@/lib/premiumPromo'

/** The free period whose notice this device has seen (its `startedAt`). */
const SEEN_KEY = 'sv-premium-promo-seen'

function seenPeriod(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY)
  } catch {
    return null
  }
}

/**
 * The admin made ⚡ Premium free for everyone: said once, in a popup, the
 * first time the app opens during that free period — to everyone, signed in
 * or not. "Start Watching" (or Back / Escape / a tap outside) closes it for
 * good on this device; a new free period shows it again. Waits while an
 * update is on offer (UpdatePrompt comes first), and never shows over the
 * player (App leaves it out there).
 */
export function PromoNotice() {
  const { promo, running } = usePremiumPromo()
  const { update } = useAvailableUpdate()
  const [seen, setSeen] = useState(seenPeriod)
  const dialog = useRef<HTMLDivElement>(null)

  const period = promo?.startedAt ?? null
  const show = running && !!promo?.endsAt && !!period && seen !== period && !update

  const dismissRef = useRef(() => {})
  dismissRef.current = () => {
    if (!period) return
    try {
      localStorage.setItem(SEEN_KEY, period)
    } catch {
      /* private mode: shown again next time */
    }
    setSeen(period)
  }

  // The button takes the focus (keyboard, TV remote); Escape — the remote's Back — closes it
  useEffect(() => {
    if (!show) return
    const returnTo = document.activeElement as HTMLElement | null
    const focus = setTimeout(() => dialog.current?.querySelector<HTMLButtonElement>('[data-promo-primary]')?.focus(), 60)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismissRef.current()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      clearTimeout(focus)
      document.removeEventListener('keydown', onKey)
      returnTo?.focus?.()
    }
  }, [show])

  const days = promo?.endsAt ? promoDaysLeft(promo.endsAt) : 0

  return (
    <AnimatePresence>
      {show && promo?.endsAt && (
        <m.div
          key="promo-notice"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-[300] flex items-center justify-center bg-black/65 px-5"
          onClick={(e) => {
            if (e.target === e.currentTarget) dismissRef.current()
          }}
        >
          <div
            ref={dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="promo-title"
            aria-describedby="promo-text"
            className="material-float relative w-full max-w-[400px] overflow-hidden rounded-[28px] px-6 pb-5 pt-7 text-center"
          >
            <div className="relative mx-auto mb-4 h-14 w-14">
              <LogoMark className="h-14 w-14" />
              <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full bg-ios-yellow text-black" aria-hidden="true">
                <Zap className="h-3.5 w-3.5 fill-current" />
              </span>
            </div>
            <h2 id="promo-title" className="t-title3 mb-1.5 font-bold text-white">
              Premium is free for everyone
            </h2>
            <div id="promo-text" className="t-subhead mb-5 space-y-2 text-label-2">
              <p>
                {days > 1 ? `For the next ${daysWord(days)}` : 'For one more day'}, every movie and show plays on ⚡ Premium. Anyone can
                use it: no account and no sign-in needed.
              </p>
              <p>
                Free until <span className="font-semibold text-white">{promoEndDay(promo.endsAt)}</span>. Pick a title and press Play.
              </p>
              <p className="pt-1 font-medium text-white/85">Enjoy! — Team StreamVault</p>
            </div>
            <Button data-promo-primary size="lg" className="w-full" onClick={() => dismissRef.current()}>
              Start Watching
            </Button>
          </div>
        </m.div>
      )}
    </AnimatePresence>
  )
}
