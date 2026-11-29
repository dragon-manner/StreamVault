/**
 * The viewport a tablet's page gets (app/src/native/tabletLayout.ts): pure, so it's testable.
 */

/** Where the wide layout (top bar, more titles to a row) starts: Tailwind's `lg`. */
export const WIDE_LAYOUT_PX = 1024
/** A tablet: this many CSS px or more across its narrow side (Android's own line, 600 dp). */
const TABLET_MIN_PX = 600

/** The viewport for a screen of `width` x `height` CSS px (as it's held now): `deviceWidth` unless a tablet in landscape short of the wide layout. */
export function tabletViewport(width: number, height: number, deviceWidth: string): string {
  const tablet = Math.min(width, height) >= TABLET_MIN_PX
  return tablet && width > height && width < WIDE_LAYOUT_PX ? `width=${WIDE_LAYOUT_PX}, viewport-fit=cover, user-scalable=no` : deviceWidth
}
