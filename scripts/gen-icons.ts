/**
 * Writes src/components/icons/index.ts — the app's icons.
 *
 * The icons are Solar (https://icones.js.org/collection/solar, © 480 Design,
 * CC BY 4.0), plus Remix's GitHub mark (Apache 2.0) because Solar has no brand
 * marks. Only the ~100 icons the UI uses are copied out of the (huge)
 * @iconify-json packages into one small file, so nothing is fetched at run
 * time and the app works offline. Names are lucide's, so an icon is swapped by
 * changing its import path.
 *
 *   bun run gen:icons
 *
 * Add an icon: give it a line in ICONS below, run the command, commit both.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

interface IconifyEntry {
  body?: string
  parent?: string
  rotate?: number
  hFlip?: boolean
  vFlip?: boolean
}
interface IconifySet {
  icons: Record<string, IconifyEntry>
  aliases?: Record<string, IconifyEntry>
}

const load = (pkg: string): IconifySet => JSON.parse(readFileSync(require.resolve(`${pkg}/icons.json`), 'utf8'))
const solar = load('@iconify-json/solar')
const remix = load('@iconify-json/ri')

/** An icon's body, following aliases. */
function bodyOf(set: IconifySet, name: string): string | undefined {
  let entry = set.icons[name] ?? set.aliases?.[name]
  while (entry && !entry.body && entry.parent) {
    if (entry.rotate || entry.hFlip || entry.vFlip) throw new Error(`${name} is a transformed alias; pick its parent`)
    entry = set.icons[entry.parent] ?? set.aliases?.[entry.parent]
  }
  return entry?.body
}

/** Solar's outlines carry `stroke-width="1.5"` on each shape; the component sets one width for the whole icon. */
const unstroke = (body: string) =>
  body
    .replace(/ stroke-width="[^"]*"/g, '')
    // 5 decimals of path precision is invisible at 24px and most of the file's weight
    .replace(/-?\d+\.\d{3,}/g, (n) => String(Math.round(parseFloat(n) * 100) / 100))

/** Solar has no bare plus / cross / tick / minus / ring / spinner, so these are drawn in its style (round caps, outline). */
const CUSTOM: Record<string, string> = {
  Plus: '<path d="M12 5v14M5 12h14"/>',
  Minus: '<path d="M5 12h14"/>',
  X: '<path d="M6 6l12 12M18 6L6 18"/>',
  Check: '<path d="M4.5 12.5l5 5L19.5 7"/>',
  Circle: '<circle cx="12" cy="12" r="9"/>',
  Loader2: '<path d="M12 3a9 9 0 1 0 9 9"/>',
}

/** lucide name → Solar icon (without the -linear / -bold suffix). */
const ICONS: Record<string, string> = {
  AlertCircle: 'danger-circle',
  AlertTriangle: 'danger-triangle',
  ArrowLeft: 'arrow-left',
  ArrowRight: 'arrow-right',
  ArrowUpAZ: 'sort-alphabetically',
  ArrowUpDown: 'sort-vertical',
  Ban: 'forbidden-circle',
  Bookmark: 'bookmark',
  Calendar: 'calendar',
  CalendarDays: 'calendar-date',
  Captions: 'subtitles',
  CheckCircle2: 'check-circle',
  ChevronDown: 'alt-arrow-down',
  ChevronLeft: 'alt-arrow-left',
  ChevronRight: 'alt-arrow-right',
  ChevronUp: 'alt-arrow-up',
  CircleAlert: 'danger-circle',
  CircleCheck: 'check-circle',
  CircleUserRound: 'user-circle',
  Clapperboard: 'clapperboard',
  Clock: 'clock-circle',
  Cloud: 'cloud',
  Copy: 'copy',
  Download: 'download-minimalistic',
  Expand: 'full-screen',
  ExternalLink: 'square-arrow-right-up',
  Eye: 'eye',
  EyeOff: 'eye-closed',
  Film: 'video-frame',
  Flag: 'flag-2',
  FolderOpen: 'folder-open',
  Gauge: 'speedometer-middle',
  Hash: 'hashtag',
  Gift: 'gift',
  Heart: 'heart',
  Home: 'home-2',
  House: 'home-2',
  Inbox: 'inbox',
  Info: 'info-circle',
  LayoutDashboard: 'widget-4',
  ListVideo: 'playlist',
  Lock: 'lock',
  LockOpen: 'lock-unlocked',
  LogOut: 'logout-2',
  Magnet: 'magnet',
  MapPin: 'map-point',
  Maximize: 'full-screen',
  Minimize: 'quit-full-screen',
  MonitorPlay: 'monitor',
  Moon: 'moon',
  MoreVertical: 'menu-dots-vertical',
  Pause: 'pause',
  PictureInPicture2: 'pip-2',
  Play: 'play',
  RefreshCw: 'refresh',
  RotateCcw: 'restart',
  Search: 'magnifier',
  Send: 'plain',
  Server: 'server-2',
  Settings: 'settings',
  Share: 'share',
  Share2: 'share',
  Shield: 'shield',
  ShieldCheck: 'shield-check',
  Shrink: 'quit-full-screen',
  SkipBack: 'skip-previous',
  SkipForward: 'skip-next',
  Smartphone: 'smartphone',
  Sparkles: 'stars',
  Square: 'stop',
  Star: 'star',
  Subtitles: 'subtitles',
  Sun: 'sun',
  SunDim: 'sun-2',
  ThumbsDown: 'dislike',
  ThumbsUp: 'like',
  Timer: 'stopwatch',
  Trash2: 'trash-bin-minimalistic',
  TriangleAlert: 'danger-triangle',
  Trophy: 'cup-star',
  Tv: 'tv',
  User: 'user',
  UserRound: 'user-rounded',
  Users: 'users-group-rounded',
  Volume1: 'volume-small',
  Volume2: 'volume-loud',
  VolumeX: 'volume-cross',
  Wifi: 'wi-fi',
  Zap: 'bolt',
}

const lines: string[] = []
const names: string[] = []
const q = (s: string) => JSON.stringify(s)

function emit(name: string, outline: string, solid?: string, solidOnly = false) {
  names.push(name)
  const parts = [`outline: ${q(outline)}`]
  if (solid) parts.push(`solid: ${q(solid)}`)
  if (solidOnly) parts.push('solidOnly: true')
  lines.push(`export const ${name} = createIcon(${q(name)}, { ${parts.join(', ')} })`)
}

for (const [name, body] of Object.entries(CUSTOM)) emit(name, body)

for (const [name, base] of Object.entries(ICONS)) {
  const outline = bodyOf(solar, `${base}-linear`)
  if (!outline) throw new Error(`Solar has no ${base}-linear (for ${name})`)
  const solid = bodyOf(solar, `${base}-bold`)
  emit(name, unstroke(outline), solid && unstroke(solid))
}

// Subtitles with a slash through them: Solar has no "off" version
emit('CaptionsOff', unstroke(bodyOf(solar, 'subtitles-linear')!) + '<path d="M4 4l16 16"/>')

const github = bodyOf(remix, 'github-fill')
if (!github) throw new Error('Remix has no github-fill')
emit('Github', github, github, true)

const sorted = lines.sort((a, b) => a.localeCompare(b))
const out = `// Generated by scripts/gen-icons.ts — edit that, not this.
// Solar icons © 480 Design (CC BY 4.0); the GitHub mark is Remix Icon (Apache 2.0).
import { createIcon } from './Icon'

export type { AppIcon, IconProps } from './Icon'

${sorted.join('\n')}
`
writeFileSync(new URL('../src/components/icons/index.ts', import.meta.url), out)
console.log(`${names.length} icons written`)
