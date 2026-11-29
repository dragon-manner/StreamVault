import { isAndroid, isTv } from './platform'
import { tabletViewport } from '@app/lib/tabletViewport'

/**
 * A tablet in landscape gets the wide layout, as a computer does. Many are
 * 900-1000 CSS px across (a 1920x1200 screen at density 2 is 960), just
 * short of where it starts, so they got the phone layout stretched: the
 * header and the tab bar took half the height, one row of huge posters
 * between them. Here the page is laid out 1024 px wide (lib/tabletViewport) and the web
 * view fits it to the screen (MainActivity lets it, as on a TV), and back
 * to the device's width in portrait, where the phone layout suits it.
 * Phones and TVs are left as they are. Call once at start, after detectTv().
 */
export function fitTabletLayout(): void {
  if (!isAndroid || isTv || typeof document === 'undefined') return
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
  if (!meta) return
  const deviceWidth = meta.content
  const apply = () => {
    const content = tabletViewport(screen.width, screen.height, deviceWidth)
    if (meta.content !== content) meta.content = content
  }
  apply()
  screen.orientation?.addEventListener('change', apply)
  window.addEventListener('resize', apply)
}
