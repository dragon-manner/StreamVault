import type { ComponentType, SVGProps } from 'react'

/** The same props the lucide icons took, so callers keep `size`, `strokeWidth`, `className`. */
export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'ref'> {
  size?: number | string
  strokeWidth?: number | string
}

export type AppIcon = ComponentType<IconProps>

/** An icon's two drawings: the outline, and — where the set has one — a solid one for `fill-*`. */
export interface IconBodies {
  outline: string
  solid?: string
  /** True when the only drawing is solid (a brand mark): never outlined. */
  solidOnly?: boolean
}

/** Tailwind's `fill-primary`, `md:fill-white`... but not `fill-none` / `fill-transparent`. */
const FILL_CLASS = /(?:^|\s)(?:[\w-]+:)*fill-(?!none(?:\s|$)|transparent(?:\s|$))/

/**
 * Solar's outlines are drawn at a 1.5 stroke; lucide's default was 2. Callers
 * keep passing lucide-scale widths (2, 2.4, 3...), scaled here so the default
 * lands on the set's own 1.5.
 */
const STROKE_SCALE = 0.75

/**
 * Builds an icon component from its SVG bodies (see scripts/gen-icons.ts).
 * It is outlined by default; with a `fill-*` class (or a `fill` prop) it draws
 * the set's solid version instead — a filled heart, star, play button.
 */
export function createIcon(name: string, { outline, solid, solidOnly = false }: IconBodies): AppIcon {
  function Icon({ size = 24, strokeWidth = 2, className, fill, ...rest }: IconProps) {
    const wantsFill = fill !== undefined && fill !== 'none' ? true : !!className && FILL_CLASS.test(className)
    const useSolid = solidOnly || (!!solid && wantsFill)
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        width={size}
        height={size}
        aria-hidden="true"
        className={className}
        {...(useSolid
          ? { fill: 'currentColor', stroke: 'none' }
          : {
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: Number(strokeWidth) * STROKE_SCALE,
              strokeLinecap: 'round' as const,
              strokeLinejoin: 'round' as const,
            })}
        {...rest}
        dangerouslySetInnerHTML={{ __html: useSolid ? (solid ?? outline) : outline }}
      />
    )
  }
  Icon.displayName = name
  return Icon
}
