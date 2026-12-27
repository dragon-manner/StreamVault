import { useEffect, useRef, useState } from 'react'
import { BEAMCUBE_ORIGIN } from '@/lib/config'
import { readBeamcubeEvent, readPlayerMessage, sendBeamcubeCommand, type BeamcubeCommand } from '@/lib/playerReport'
import { isTv } from '@app/native/platform'
import { earthTimeAfter, type EarthTime } from './earthTime'

const SKIP_S = 10
/** Presses add up until they stop for this long, and it goes there once. */
const SETTLE_MS = 450
/** A held key repeats faster than anyone can stop at a scene. */
const REPEAT_MS = 150
/** The time stays up this long after a skip. */
const SHOWN_MS = 2500
/** What the player says for this long after a command may still be from before it. */
const TOLD_MS = 1500

type Act = 'toggle' | 'play' | 'pause' | 'back' | 'forward'
const KEYS: Record<string, Act | undefined> = { Enter: 'toggle', ' ': 'toggle', k: 'toggle', ArrowLeft: 'back', ArrowRight: 'forward' }
/** A remote's own buttons. On a computer the browser sees to them. */
const REMOTE_KEYS: Record<string, Act | undefined> = { MediaPlayPause: 'toggle', MediaPlay: 'play', MediaPause: 'pause', MediaRewind: 'back', MediaFastForward: 'forward' }

/**
 * Earth by remote and by keyboard. Its player ignores a remote's OK and shows
 * nothing when it's told to skip (tried 2026-12-28), so the keys stay with the
 * app, which tells the player what to do (Beamcube takes commands) and shows
 * the time itself: OK, Space and K pause, ← → skip 10 s a press. A button of
 * ours that has the focus keeps its keys.
 *
 * Returns the time to show, while the keys are being used.
 */
export function useEarthKeys(frame: HTMLIFrameElement | null, on: boolean): EarthTime | null {
  const [shown, setShown] = useState<EarthTime | null>(null)
  /** What the player last said. Kept over a sheet opening and closing. */
  const said = useRef<EarthTime | null>(null)
  const told = useRef({ paused: false, until: 0 })

  useEffect(() => {
    if (!frame) return
    said.current = null
    told.current.until = 0
    const onMessage = (e: MessageEvent) => {
      const event = e.origin === BEAMCUBE_ORIGIN ? readBeamcubeEvent(readPlayerMessage(e.data)) : null
      if (!event) return
      const now = earthTimeAfter(said.current, event, performance.now() < told.current.until ? told.current.paused : undefined)
      said.current = now
      // It plays on, by these keys or its own buttons: the place it was paused at goes
      if (!now.paused) setShown((shown) => (shown?.paused ? null : shown))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [frame])

  useEffect(() => {
    if (!frame || !on) return
    let target: number | null = null
    let settle: ReturnType<typeof setTimeout> | undefined
    let hide: ReturnType<typeof setTimeout> | undefined
    let lastAt = 0

    const tell = (command: BeamcubeCommand, change: Partial<EarthTime>) => {
      sendBeamcubeCommand(frame, command)
      if (said.current) said.current = { ...said.current, ...change }
      told.current = { paused: said.current?.paused ?? false, until: performance.now() + TOLD_MS }
    }
    const show = (time: EarthTime) => {
      clearTimeout(hide)
      setShown(time)
      if (!time.paused) hide = setTimeout(() => setShown(null), SHOWN_MS)
    }
    const goThere = () => {
      if (target === null) return
      tell({ command: 'seek', time: target }, { at: target })
      target = null
    }
    const skip = (seconds: number) => {
      const now = said.current
      if (!now?.duration) return
      target = Math.min(Math.max((target ?? now.at) + seconds, 0), Math.max(now.duration - 5, 0))
      show({ ...now, at: target })
      clearTimeout(settle)
      settle = setTimeout(goThere, SETTLE_MS)
    }
    const pause = (paused: boolean) => {
      tell({ command: paused ? 'pause' : 'play' }, { paused })
      if (said.current?.duration) show({ ...said.current, at: target ?? said.current.at })
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return
      const focused = document.activeElement
      const free = !focused || focused === document.body || focused === frame
      const act = (isTv && REMOTE_KEYS[e.key]) || (free ? KEYS[e.key] : undefined)
      if (!act) return
      // Ours alone: the TV's own handling of the remote comes after (tv/tvRemote.ts)
      e.preventDefault()
      e.stopImmediatePropagation()
      if (act === 'back' || act === 'forward') {
        const now = performance.now()
        if (e.repeat && now - lastAt < REPEAT_MS) return
        lastAt = now
        skip(act === 'forward' ? SKIP_S : -SKIP_S)
      } else if (!e.repeat) {
        pause(act === 'toggle' ? said.current?.paused === false : act === 'pause')
      }
    }
    // On a TV the player's page mustn't keep the remote: its keys never reach the app from in there
    let back: ReturnType<typeof setTimeout> | undefined
    const onBlur = () => {
      if (!isTv) return
      // The frame has the focus a moment after the window says it lost it
      clearTimeout(back)
      back = setTimeout(() => {
        if (document.activeElement === frame) frame.blur()
      })
    }
    // Before anyone else's: at the window, on the way down
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', onBlur)
    onBlur()
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', onBlur)
      clearTimeout(back)
      clearTimeout(settle)
      // A sheet opened over it, say: the skip they made stands (a frame that's gone takes no command)
      goThere()
      clearTimeout(hide)
      setShown(null)
    }
  }, [frame, on])

  return shown
}
