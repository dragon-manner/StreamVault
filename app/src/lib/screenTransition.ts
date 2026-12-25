import { useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Location, NavigationType } from 'react-router-dom'
import { isTv } from '@app/native/platform'

/** Longest a new screen may take to be there before the fade starts without it. */
const READY_WAIT_MS = 250

export interface Shown {
  location: Location
  type: NavigationType
}

const reduced = () => document.documentElement.classList.contains('sv-reduce-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Whether going from one path to another fades. Not to or from a player (its picture mustn't freeze), nor within a screen. Pure. */
export function fades(from: string, to: string, isFullscreen: (path: string) => boolean): boolean {
  return from !== to && !isFullscreen(from) && !isFullscreen(to)
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * One screen fades into the next (the View Transitions API: the browser holds
 * a picture of the old screen while the new one is put in place, so nothing
 * flashes black between them). What's returned is the screen to draw, a
 * moment behind the router's while the picture is taken. Where the API, the
 * device (a TV) or the viewer (reduced motion) says no, screens simply change.
 */
export function useScreenTransition(location: Location, type: NavigationType, isFullscreen: (path: string) => boolean): Shown {
  const [shown, setShown] = useState<Shown>({ location, type })
  const running = useRef<ViewTransition | null>(null)
  /** Where the router is by now: a fade that starts late mustn't put an older screen back. */
  const latest = useRef<Shown>({ location, type })
  latest.current = { location, type }
  const waiting =
    shown.location !== location &&
    !isTv &&
    typeof document.startViewTransition === 'function' &&
    document.visibilityState === 'visible' &&
    fades(shown.location.pathname, location.pathname, isFullscreen) &&
    !reduced()

  useLayoutEffect(() => {
    if (shown.location === location) return
    if (!waiting) {
      setShown({ location, type })
      return
    }
    // Tapped on while the last one still fades: that one is done now
    running.current?.skipTransition()
    const transition = document.startViewTransition(async () => {
      flushSync(() => setShown(latest.current))
      // A screen opened for the first time takes a tick to hand over its code
      const until = performance.now() + READY_WAIT_MS
      while (document.querySelector('[data-screen-loading]') && performance.now() < until) await pause(8)
    })
    running.current = transition
    // Skipped (another tap, the window hidden): the screen changed all the same
    transition.ready.catch(() => {})
    transition.finished.catch(() => {}).finally(() => {
      if (running.current === transition) running.current = null
    })
    // Only a new location starts one
  }, [location])

  return waiting ? shown : { location, type }
}
