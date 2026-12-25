/**
 * Public-domain films from the Internet Archive (archive.org).
 *
 * Anyone can upload there and tag a film as they like, so its word alone
 * isn't enough: a film is only listed with a public-domain licence, a year
 * from when that is plausible (LATEST_YEAR) AND a place in one of the
 * Archive's sorted film collections — what nobody there has looked at (ripped
 * discs tagged "public domain" among it) sits in opensource_movies or in a
 * collection's "_unsorted". Recent films come from a fixed list of open movies
 * whose makers released them freely.
 */

import { requestJson } from './http'
import { LibraryError, type LibraryItem, type LibraryPlayback, type LibraryShelf, type LibrarySource, type LibraryStream, type LibrarySubtitle } from './types'

const API = 'https://archive.org'
export const ARCHIVE_SOURCE_ID = 'archive'

/** US copyrights from 1964 on were renewed by law, those before only if someone asked: a later "public domain" tag is most likely a mistake. */
export const LATEST_YEAR = 1963
const EARLIEST_YEAR = 1890

/** The Blender Foundation's open movies, under Creative Commons. */
const OPEN_MOVIES = ['Sintel', 'CosmosLaundromatFirstCycle', 'BigBuckBunnyFULLHD60FPS', 'spring_blenderopenmovie', 'CaminandesLlamigos', 'ElephantsDream_628']
/** When those came out (match.ts asks the Archive for nothing else this recent). */
export const OPEN_MOVIE_YEARS = [2006, 2008, 2010, 2015, 2016, 2019]

/** Exploitation films sit among the classics there; a family's screen doesn't open on them. */
const NOT_FOR_SHELVES = /\b(sex|nud(e|ist|ism|ie)|naked|erotic|adult|stag|burlesque queen|marihuana|concentration camps?)\b/i

const SHELVES: { id: string; title: string; collection: string }[] = [
  { id: 'classics', title: 'Classic Films', collection: 'feature_films' },
  { id: 'noir', title: 'Film Noir', collection: 'Film_Noir' },
  { id: 'scifi', title: 'Sci-Fi & Horror', collection: 'SciFi_Horror' },
  { id: 'comedy', title: 'Comedies', collection: 'Comedy_Films' },
  { id: 'silent', title: 'The Silent Era', collection: 'silent_films' },
  { id: 'cartoons', title: 'Vintage Cartoons', collection: 'animationandcartoons' },
]
const SHELF_SIZE = 24
const SORTED = new Set(SHELVES.map((s) => s.collection))

interface ArchiveDoc {
  identifier: string
  title?: string | string[]
  year?: number | string
  licenseurl?: string
  collection?: string | string[]
  description?: string | string[]
  subject?: string | string[]
}

interface ArchiveFile {
  name: string
  source?: string
  format?: string
  size?: string
  length?: string
  width?: string
  height?: string
}

interface ArchiveMetadata {
  metadata?: ArchiveDoc & { date?: string; mediatype?: string }
  files?: ArchiveFile[]
  is_dark?: boolean
}

const first = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value)
const isPublicDomain = (license: string | undefined) => /publicdomain/i.test(license ?? '')

/** Whether a film may be listed: see the top of this file. */
export function mayStream(doc: Pick<ArchiveDoc, 'identifier' | 'licenseurl' | 'collection'>, year: number | undefined): boolean {
  if (OPEN_MOVIES.includes(doc.identifier)) return true
  const collections = [doc.collection ?? []].flat()
  const sorted = collections.some((c) => SORTED.has(c)) && !collections.some((c) => c === 'opensource_movies' || c.endsWith('_unsorted'))
  return sorted && isPublicDomain(doc.licenseurl) && year !== undefined && year >= EARLIEST_YEAR && year <= LATEST_YEAR
}

function yearOf(doc: ArchiveDoc & { date?: string }): number | undefined {
  const year = parseInt(String(doc.year ?? doc.date ?? ''), 10)
  return Number.isFinite(year) ? year : undefined
}

/** Titles as uploaders write them, tidied: "Charlie Chaplin's " The Pawnshop"" → "The Pawnshop". */
export function cleanTitle(raw: string): string {
  const title = raw.replace(/\s+/g, ' ').trim()
  const quoted = /^[^"]{0,40}["“]\s*([^"”]+?)\s*["”]\s*$/.exec(title)
  return (quoted ? quoted[1] : title)
    .replace(/\s*[-–(]\s*(full hd.*|blender open movie|\d{4}\)?)\s*$/i, '')
    .replace(/\s*\(\s*/g, ' (')
    .replace(/\s*\)\s*/g, ') ')
    .trim()
}

/** Descriptions come as HTML from strangers: the words only. */
export function plainText(html: string | undefined): string | undefined {
  if (!html) return undefined
  const text = html
    .replace(/<(br|\/p|\/div|\/li)[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
  return text || undefined
}

function toItem(doc: ArchiveDoc & { date?: string }): LibraryItem {
  return {
    source: 'archive',
    sourceId: ARCHIVE_SOURCE_ID,
    id: doc.identifier,
    kind: 'movie',
    title: cleanTitle(first(doc.title) ?? doc.identifier),
    year: yearOf(doc),
    overview: plainText(first(doc.description)),
    poster: `${API}/services/img/${encodeURIComponent(doc.identifier)}`,
    license: isPublicDomain(doc.licenseurl) ? 'Public domain' : 'Creative Commons',
  }
}

async function query(q: string, rows: number): Promise<LibraryItem[]> {
  const params = new URLSearchParams({ q, rows: String(rows), output: 'json' })
  for (const field of ['identifier', 'title', 'year', 'licenseurl', 'collection']) params.append('fl[]', field)
  params.append('sort[]', 'downloads desc')
  const answer = await requestJson<{ response?: { docs?: ArchiveDoc[] } }>(`${API}/advancedsearch.php?${params}`, {}, { timeoutMs: 20_000 })
  const seen = new Set<string>()
  return (answer?.response?.docs ?? [])
    .filter((doc) => mayStream(doc, yearOf(doc)) && !NOT_FOR_SHELVES.test(first(doc.title) ?? ''))
    .map(toItem)
    .filter((item) => {
      // The same film uploaded several times: the most watched copy stands for it
      const key = item.title.toLowerCase().replace(/[^a-z0-9]/g, '')
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
}

const LISTABLE = `mediatype:movies AND licenseurl:*publicdomain* AND year:[${EARLIEST_YEAR} TO ${LATEST_YEAR}] AND collection:(${[...SORTED].join(' OR ')}) AND NOT collection:opensource_movies AND NOT collection:feature_films_unsorted`

/** "5504.57" or "1:31:44", in seconds. */
export function parseLength(length: string | undefined): number | null {
  if (!length) return null
  const parts = length.split(':').map(Number)
  if (parts.some((n) => !Number.isFinite(n))) return null
  const seconds = parts.reduce((sum, n) => sum * 60 + n, 0)
  return seconds > 0 ? seconds : null
}

/** The files the app can play, best picture first; several films in one upload keep to the longest. Pure. */
export function playableFiles(identifier: string, files: ArchiveFile[]): { streams: LibraryStream[]; durationS: number | null } {
  const videos = files
    .filter((f) => /\.(mp4|m4v|webm|ogv)$/i.test(f.name) && Number(f.size) > 0)
    .map((f) => ({ file: f, length: parseLength(f.length), height: Number(f.height) || 0, size: Number(f.size) }))
  const longest = Math.max(0, ...videos.map((v) => v.length ?? 0))
  const film = longest > 0 ? videos.filter((v) => v.length !== null && v.length > longest * 0.9) : videos
  const streams = film
    .map((v) => {
      const kbps = v.length ? Math.round((v.size * 8) / 1000 / v.length) : null
      const ogg = /\.ogv$/i.test(v.file.name)
      return { v, ogg, kbps }
    })
    // Ogg last: it's the smallest picture, and not every device decodes it
    .sort((a, b) => Number(a.ogg) - Number(b.ogg) || b.v.height - a.v.height || b.v.size - a.v.size)
    .map(({ v, kbps }) => ({
      id: v.file.name,
      label: v.height ? `${v.height}p` : 'Standard',
      open: async () => `${API}/download/${encodeURIComponent(identifier)}/${v.file.name.split('/').map(encodeURIComponent).join('/')}`,
      kind: 'file' as const,
      kbps,
      size: v.size,
      extension: v.file.name.split('.').pop(),
    }))
  return { streams, durationS: longest || null }
}

const LANGUAGES: Record<string, [string, string]> = {
  en: ['eng', 'English'], es: ['spa', 'Spanish'], fr: ['fre', 'French'], de: ['ger', 'German'], it: ['ita', 'Italian'], pt: ['por', 'Portuguese'], hi: ['hin', 'Hindi'], ar: ['ara', 'Arabic'], ru: ['rus', 'Russian'], nl: ['dut', 'Dutch'],
}

function subtitleFiles(identifier: string, files: ArchiveFile[]): LibrarySubtitle[] {
  return files
    .filter((f) => /\.(srt|vtt)$/i.test(f.name))
    .map((f) => {
      const auto = /\.asr\.(srt|vtt)$/i.test(f.name)
      const code = /[._-]([a-z]{2})\.(srt|vtt)$/i.exec(f.name)?.[1]?.toLowerCase()
      const [language, name] = LANGUAGES[code ?? 'en'] ?? LANGUAGES.en
      return {
        id: f.name,
        language,
        name: auto ? `${name} (automatic)` : name,
        // /cors/ rather than /download/: only that one lets a page read the text
        url: `${API}/cors/${encodeURIComponent(identifier)}/${f.name.split('/').map(encodeURIComponent).join('/')}`,
      }
    })
}

async function metadata(id: string): Promise<ArchiveMetadata> {
  const data = await requestJson<ArchiveMetadata>(`${API}/metadata/${encodeURIComponent(id)}`, {}, { timeoutMs: 20_000 })
  if (!data?.metadata || data.is_dark) throw new LibraryError('The Internet Archive has taken this film down.', 'not-found')
  if (!mayStream(data.metadata, yearOf(data.metadata))) throw new LibraryError("This film isn't confirmed as public domain, so StreamVault doesn't play it.", 'not-found')
  return data
}

export const archiveSource: LibrarySource = {
  id: ARCHIVE_SOURCE_ID,
  kind: 'archive',
  name: 'Internet Archive',

  async shelves(): Promise<LibraryShelf[]> {
    const open = query(`identifier:(${OPEN_MOVIES.join(' OR ')})`, OPEN_MOVIES.length)
    const rows = SHELVES.map((s) => query(`collection:${s.collection} AND ${LISTABLE}`, SHELF_SIZE))
    const settled = await Promise.allSettled([...rows, open])
    // One slow shelf doesn't empty the screen; all of them failing is worth saying
    const failed = settled.find((r) => r.status === 'rejected')
    if (failed && settled.every((r) => r.status === 'rejected')) throw failed.reason
    return [...SHELVES, { id: 'open', title: 'Open Movies' }]
      .map((shelf, i) => {
        const result = settled[i]
        return { id: shelf.id, title: shelf.title, items: result.status === 'fulfilled' ? result.value : [] }
      })
      .filter((s) => s.items.length > 0)
  },

  async search(text) {
    // The query language's own characters would change what's asked
    const words = text.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim()
    if (!words) return []
    return query(`title:(${words}) AND ${LISTABLE}`, 40)
  },

  async item(id) {
    const data = await metadata(id)
    return { ...toItem(data.metadata!), runtimeS: playableFiles(id, data.files ?? []).durationS ?? undefined }
  },

  episodes: async () => [],

  async playback(item): Promise<LibraryPlayback> {
    const data = await metadata(item.id)
    const { streams, durationS } = playableFiles(item.id, data.files ?? [])
    if (streams.length === 0) throw new LibraryError('The Internet Archive has no copy of this film that plays here.', 'unplayable')
    return { streams, subtitles: subtitleFiles(item.id, data.files ?? []), durationS }
  },
}
