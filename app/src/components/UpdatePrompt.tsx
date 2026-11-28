import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Loader2 } from 'lucide-react'
import { Button } from './kit'
import { LogoMark } from './Logo'
import { APP_VERSION, isAndroid, isNativeApp } from '@app/native/platform'
import { useAvailableUpdate } from '@app/native/updates'
import { useInstallUpdate, type InstallState } from '@app/native/installUpdate'
import { formatBytes } from '@/lib/debridApi'

/**
 * "Later" holds until the app is next opened: then it asks again. Kept
 * outside the component, so leaving the player (where it isn't shown) and
 * coming back doesn't bring it back the same session.
 */
let snoozed: string | null = null

/**
 * A newer release is out: a popup on opening the app — on Linux, Windows and
 * Android (phone and TV) alike — with Update now and Later. Update now
 * downloads and installs it in place (lib/installUpdate): the AppImage is
 * swapped and the app restarts, the Windows installer runs, Android's
 * installer opens. Never over the player (App leaves it out there).
 */
export function UpdatePrompt() {
  const { update } = useAvailableUpdate()
  const { state, install } = useInstallUpdate()
  const [later, setLater] = useState(snoozed)
  const dialog = useRef<HTMLDivElement>(null)

  const show = isNativeApp && !!update && later !== update.version
  const busy = state.phase === 'downloading' || state.phase === 'installing'

  const dismissRef = useRef(() => {})
  dismissRef.current = () => {
    if (!update || busy) return
    snoozed = update.version
    setLater(update.version)
  }

  // The main button takes the focus (keyboard, TV remote); Escape — the remote's Back — is Later
  useEffect(() => {
    if (!show) return
    const returnTo = document.activeElement as HTMLElement | null
    const focus = setTimeout(() => dialog.current?.querySelector<HTMLButtonElement>('[data-update-primary]')?.focus(), 60)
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

  return (
    <AnimatePresence>
      {show && update && (
        <motion.div
          key="update-prompt"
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
            aria-labelledby="update-title"
            aria-describedby="update-text"
            className="material-float relative w-full max-w-[380px] overflow-hidden rounded-[28px] px-6 pb-5 pt-7 text-center"
          >
            <LogoMark className="mx-auto mb-4 h-14 w-14" />
            <h2 id="update-title" className="t-title3 mb-1.5 font-bold text-white">
              Update available
            </h2>
            <p id="update-text" className="t-subhead mb-5 text-label-2">
              StreamVault {update.version} is ready
              {update.assetSize ? ` (${formatBytes(update.assetSize)})` : ''}. You have {APP_VERSION}.
            </p>

            {state.phase === 'downloading' && (
              <div
                className="mb-4 h-1.5 overflow-hidden rounded-full bg-white/10"
                role="progressbar"
                aria-label="Downloading the update"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={state.percent ?? undefined}
              >
                <div
                  className={state.percent === null ? 'h-full w-1/3 animate-pulse rounded-full bg-tint' : 'h-full rounded-full bg-tint transition-[width] duration-300'}
                  style={state.percent === null ? undefined : { width: `${state.percent}%` }}
                />
              </div>
            )}
            {state.phase === 'error' && (
              <p role="alert" className="t-footnote mb-4 text-ios-red">
                {state.message}
              </p>
            )}

            <Button data-update-primary size="lg" className="w-full" disabled={busy} onClick={() => void install(update)}>
              {busy && <Loader2 className="animate-spin" />}
              {primaryLabel(state)}
            </Button>
            {!busy && (
              <Button variant="gray" size="lg" className="mt-2.5 w-full bg-transparent text-label-2" onClick={() => dismissRef.current()}>
                Later
              </Button>
            )}
            {state.phase === 'installing' && isAndroid && (
              <p className="t-footnote mt-3 text-label-2">Confirm the install in the screen Android opened.</p>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function primaryLabel(state: InstallState): string {
  switch (state.phase) {
    case 'downloading':
      return state.percent !== null ? `Downloading ${state.percent}%` : 'Downloading…'
    case 'installing':
      return isAndroid ? 'Opening the installer…' : 'Installing…'
    case 'error':
      return 'Try again'
    default:
      return 'Update now'
  }
}
