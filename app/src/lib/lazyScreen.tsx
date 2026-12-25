import { lazy, useState, type ComponentType } from 'react'

/**
 * A screen loaded on first use, like React's lazy — but one whose code is
 * already here (usePreloadScreens) is drawn straight away. lazy always shows
 * the fallback for its first time, and React then holds that blank screen for
 * 300 ms, code or no code.
 */
export function lazyScreen<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  let ready: ComponentType<P> | undefined
  const preload = async () => {
    const mod = await load()
    ready = mod.default
    return mod
  }
  const Later = lazy(preload)
  function Screen(props: P) {
    // Settled when the screen opens: changing over while it's open would start it again
    const [Component] = useState<ComponentType<P>>(() => ready ?? (Later as unknown as ComponentType<P>))
    return <Component {...props} />
  }
  return Object.assign(Screen, { preload })
}
