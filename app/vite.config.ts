import { defineConfig, type CSSOptions } from 'vite'
import react from '@vitejs/plugin-react-swc'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import cascadeLayers from '@csstools/postcss-cascade-layers'
import isPseudoClass from '@csstools/postcss-is-pseudo-class'
import { readFileSync } from 'fs'

/**
 * The StreamVault app (Android via Capacitor, Linux via Electron).
 *
 * It is its own UI, but it runs on the website's code: `@/…` resolves into
 * the site's src/ (API client, auth, servers, the Premium player, admin
 * panels), and `@app/…` is this folder. Shared packages resolve from the
 * repo root's node_modules, and are deduped so the site's files and the
 * app's share one React, one Query client and one Auth0 context.
 *
 * Both shells serve this build as https://stream-vault.site, so the backend's
 * CORS list, Auth0's allowed origins and the embed servers' domain checks all
 * see the site they already trust.
 */

/**
 * `WEBOS=1 vite build` makes the LG webOS TV build (webos/): Chromium 87 on
 * webOS 22 has no `@layer` (99), which drops Tailwind 4's whole stylesheet,
 * so the layers are flattened at build time and JS/CSS are lowered to 87.
 */
const webos = process.env.WEBOS === '1'

/** Chromium 87 can't parse `to bottom in oklab` (gradient colour space), which would drop every Tailwind gradient: use the default one. */
/** `:where()` and `:is()` arrived in Chromium 88: a rule using either is dropped whole on 87 (the TV's focus ring, Tailwind's space and divide utilities). `:where` becomes `:is`, which is then spelled out as plain selectors. */
const whereAsIs = {
  postcssPlugin: 'sv-where-as-is',
  Rule(rule: { selector: string }) {
    if (rule.selector.includes(':where(')) rule.selector = rule.selector.replace(/:where\(/g, ':is(')
  },
}

const plainGradients = {
  postcssPlugin: 'sv-plain-gradients',
  Declaration(decl: { prop: string; value: string }) {
    if (decl.prop === '--tw-gradient-position') decl.value = decl.value.replace(/\s+in\s+(?:oklab|oklch|lab|lch)\b/, '')
  },
}

type PostcssPlugins = NonNullable<Exclude<CSSOptions['postcss'], string | undefined>['plugins']>

/** dvh/svh/lvh (108) are unknown to Chromium 87, which would drop every full-height rule: vh is the nearest. */
const plainViewportUnits = {
  postcssPlugin: 'sv-plain-viewport-units',
  Declaration(decl: { value: string }) {
    if (/\d(?:dv|sv|lv)[hw]\b/.test(decl.value)) decl.value = decl.value.replace(/(\d)(?:dv|sv|lv)([hw])\b/g, '$1v$2')
  },
}

/**
 * The TV reads from across the room, and webOS shows the page 1920 CSS px wide
 * (no scaled-down layout like Android TV's): text is made bigger at build time
 * — every font-size, and Tailwind's --text-* sizes — and nothing else.
 * WEBOS_FONT_SCALE changes it (default 1.25).
 */
const FONT_SCALE = Number(process.env.WEBOS_FONT_SCALE) || 1.25
const scaleLengths = (value: string) =>
  value.replace(/(-?\d*\.?\d+)(px|rem)\b/g, (_, n: string, unit: string) => `${Math.round(parseFloat(n) * FONT_SCALE * 1000) / 1000}${unit}`)
const scaled = new WeakSet<object>() // PostCSS visits a changed declaration again: each is scaled once
const biggerText = {
  postcssPlugin: 'sv-bigger-text',
  Declaration(decl: { prop: string; value: string }) {
    const isSize = decl.prop === 'font-size' || (/^--text-/.test(decl.prop) && !decl.prop.endsWith('--line-height'))
    if (!isSize || decl.value.includes('var(') || scaled.has(decl)) return
    scaled.add(decl)
    decl.value = scaleLengths(decl.value)
  },
}

/**
 * Tailwind 4 writes translate-*, scale-* and rotate-* as the separate `translate`, `scale` and `rotate`
 * properties, which arrived in Chromium 104: on webOS 22 every centring `-translate-x-1/2`, press-scale
 * and spinner would do nothing. Each such rule gets one `transform` reading the same variables instead
 * (the utilities still combine on one element, as they do natively); keyframes get a plain transform.
 */
const individualTransforms = {
  postcssPlugin: 'sv-individual-transforms',
  Once(root: import('postcss').Root) {
    const isKeyframes = (node: import('postcss').Container | undefined) => node?.type === 'atrule' && /keyframes$/.test((node as import('postcss').AtRule).name)
    root.walkRules((rule) => {
      const individual = rule.nodes.filter((n): n is import('postcss').Declaration => n.type === 'decl' && /^(translate|scale|rotate)$/.test(n.prop))
      if (individual.length === 0) return
      if (isKeyframes(rule.parent as import('postcss').Container | undefined)) {
        const parts = individual.map((d) => `${d.prop}(${d.prop === 'translate' ? d.value.trim().split(/\s+/).join(', ') : d.value})`)
        individual.forEach((d) => d.remove())
        rule.append({ prop: 'transform', value: parts.join(' ') })
        return
      }
      for (const d of individual) {
        const own = !d.value.includes('var(--tw-') // an arbitrary value (scale-[1.2], translate-[10px]) sits in the property itself
        const [first, second = first] = d.value.trim().split(/\s+/)
        if (d.prop === 'rotate') d.replaceWith({ prop: '--sv-rotate', value: d.value })
        else if (own && d.prop === 'scale' && first !== 'none') d.replaceWith({ prop: '--tw-scale-x', value: first }, { prop: '--tw-scale-y', value: second })
        else if (own && d.prop === 'translate' && first !== 'none') d.replaceWith({ prop: '--tw-translate-x', value: first }, { prop: '--tw-translate-y', value: d.value.trim().split(/\s+/)[1] ?? '0px' })
        else d.remove()
      }
      // Percentages in scale() are newer than Chromium 87 too: the variables become plain ratios
      rule.walkDecls(/^--tw-scale-[xyz]$/, (d) => {
        const m = /^(-?\d*\.?\d+)%$/.exec(d.value.trim())
        if (m) d.value = String(parseFloat(m[1]) / 100)
      })
      rule.append({
        prop: 'transform',
        value: 'translate(var(--tw-translate-x, 0px), var(--tw-translate-y, 0px)) rotate(var(--sv-rotate, 0deg)) scale(var(--tw-scale-x, 1), var(--tw-scale-y, 1))',
      })
    })
  },
}

/**
 * `aspect-ratio` arrived in Chromium 88: on webOS 22 every aspect-video / aspect-[2/3] box without an
 * image to size it (the genre tiles, skeletons, the trailer frame) collapses to nothing. The old way
 * instead: a ::before whose top padding (a percentage of the width) holds the height. It is a 1px float
 * (a flex item in a flex box), so content taller than the ratio — a poster's own image — still sets the height
 * rather than adding to it; the box needs overflow hidden (or to be a flex box) to contain the float.
 */
const aspectFallback = {
  postcssPlugin: 'sv-aspect-fallback',
  Once(root: import('postcss').Root, { Rule }: { Rule: typeof import('postcss').Rule }) {
    const theme = new Map<string, string>()
    root.walkDecls(/^--aspect-/, (d) => void theme.set(d.prop, d.value.trim()))
    const inKeyframes = (n: import('postcss').Node) => {
      for (let p = n.parent; p; p = p.parent) if (p.type === 'atrule' && /keyframes$/.test((p as import('postcss').AtRule).name)) return true
      return false
    }
    root.walkDecls('aspect-ratio', (decl) => {
      const rule = decl.parent
      if (!rule || rule.type !== 'rule' || inKeyframes(rule)) return
      let value = decl.value.trim()
      const named = /^var\((--aspect-[\w-]+)\)$/.exec(value)
      if (named) value = theme.get(named[1]) ?? value
      const before = (rule as import('postcss').Rule).selectors.map((sel) => `${sel}::before`).join(',')
      if (value === 'auto') {
        rule.after(new Rule({ selector: before, nodes: [{ prop: 'display', value: 'none' }] as never }))
        return
      }
      const m = /^(\d*\.?\d+)(?:\s*\/\s*(\d*\.?\d+))?$/.exec(value)
      if (!m) return
      const percent = Math.round((parseFloat(m[2] ?? '1') / parseFloat(m[1])) * 100000) / 1000
      rule.after(
        new Rule({
          selector: before,
          nodes: [
            { prop: 'content', value: '""' },
            { prop: 'float', value: 'left' },
            { prop: 'width', value: '1px' },
            { prop: 'margin-left', value: '-1px' },
            { prop: 'height', value: '0' },
            { prop: 'padding-top', value: `${percent}%` },
          ] as never,
        })
      )
    })
  },
}

const pkg = JSON.parse(readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as { version: string }
/** CI stamps the release version (<major.minor from package.json>.<run>, 2.0.x since StreamVault 2.0) in; local builds use package.json's. */
const version = process.env.APP_VERSION || pkg.version

/** Public values — they ship in the website's bundle too. Overridable for a staging build. */
const env = {
  VITE_API_URL: process.env.VITE_API_URL || 'https://streamvault-backend-bq9p.onrender.com',
  VITE_AUTH0_DOMAIN: process.env.VITE_AUTH0_DOMAIN || 'stream-vault.jp.auth0.com',
  VITE_AUTH0_CLIENT_ID: process.env.VITE_AUTH0_CLIENT_ID || 'l9CtScPwZcvX8f7vSs96YyospYnE3P2Y',
  VITE_AUTH0_AUDIENCE: process.env.VITE_AUTH0_AUDIENCE || 'https://streamvault/api',
}

export default defineConfig({
  root: __dirname,
  base: '/',
  plugins: [tailwindcss(), react()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
    ...Object.fromEntries(Object.entries(env).map(([key, value]) => [`import.meta.env.${key}`, JSON.stringify(value)])),
  },
  resolve: {
    alias: {
      '@app': path.resolve(__dirname, 'src'),
      // The app asks for the admin code in its own sheet, not the website's dialog (listed before '@', which would match first)
      '@/components/admin/AdminLoginModal': path.resolve(__dirname, 'src/components/AdminLoginSheet.tsx'),
      '@': path.resolve(__dirname, '../src'),
      // Signed out, with no Auth0: for a TV build served over plain http while testing (Auth0's SDK refuses an insecure origin)
      ...(process.env.VITE_MOCK_AUTH === 'true' ? { '@auth0/auth0-react': path.resolve(__dirname, '../src/auth/mock-auth0.tsx') } : {}),
    },
    dedupe: ['react', 'react-dom', 'react-router-dom', '@tanstack/react-query', '@auth0/auth0-react', 'sonner'],
  },
  server: { port: 5175 },
  // PostCSS flattens the layers; the lightningcss minifier then turns oklch()/oklab() into plain colours (Chromium 87 has neither)
  css: webos ? { postcss: { plugins: [whereAsIs, isPseudoClass({ preserve: false }), cascadeLayers(), plainGradients, plainViewportUnits, biggerText, individualTransforms, aspectFallback] as unknown as PostcssPlugins }, lightningcss: { targets: { chrome: 87 << 16 } } } : undefined,
  build: {
    outDir: webos ? 'dist-webos' : 'dist',
    emptyOutDir: true,
    target: webos ? 'chrome87' : 'es2022',
    cssTarget: webos ? 'chrome87' : undefined,
    cssMinify: webos ? 'lightningcss' : undefined,
    chunkSizeWarningLimit: 1200,
  },
})
