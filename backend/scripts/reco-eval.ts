/**
 * Offline evaluation of the home recommendations (CineMatch).
 *
 *   bun --env-file=../.env.local scripts/reco-eval.ts [--quiet] [--persona name]
 *
 * Each persona is a viewer with a coherent taste, as a watch history. Every
 * fifth title is held out; the rest become watch events, the profile is
 * built by the production code (buildUserProfile), and the full pipeline
 * runs: candidate sources, filters, ranking. Measured:
 *   - hit@20 / hit@50: held-out titles found in the top 20 / 50 (would the
 *     engine have shown the viewer what they went on to watch?)
 *   - on-taste@20: top 20 sharing a genre with the persona's main genres
 *   - language@20: top 20 in a language the persona watches
 *   - obscure@20: top 20 with under 300 votes on TMDB (unknown quantities)
 * plus the top picks and the row titles, to read. Needs TMDB_API_KEY (and
 * Supabase for the collaborative source: read-only).
 */
import { buildUserProfile, type InteractionRow } from '../src/cinematch/features/userProfile'
import { fetchAllSources } from '../src/cinematch/candidates'
import { applyFilters } from '../src/cinematch/filtering'
import { rankCandidates } from '../src/cinematch/ranking'
import { buildSections } from '../src/cinematch/mixer/sectionBuilder'
import { fetchTMDB } from '../src/cinematch/utils/tmdb'
import type { MediaType } from '../src/cinematch/types'

interface Title {
  name: string
  year?: number
  type: MediaType
}

const m = (name: string, year: number): Title => ({ name, year, type: 'movie' })
const t = (name: string, year?: number): Title => ({ name, year, type: 'tv' })

const PERSONAS: Record<string, Title[]> = {
  'sci-fi': [
    m('Interstellar', 2014), m('Inception', 2010), m('Arrival', 2016), m('Blade Runner 2049', 2017), m('Dune', 2021),
    m('The Martian', 2015), m('Ex Machina', 2015), m('Tenet', 2020), m('Edge of Tomorrow', 2014), m('Gravity', 2013),
  ],
  bollywood: [
    m('3 Idiots', 2009), m('Dangal', 2016), m('PK', 2014), m('Zindagi Na Milegi Dobara', 2011), m('Queen', 2014),
    m('Andhadhun', 2018), m('Drishyam', 2015), m('Taare Zameen Par', 2007), m('Gully Boy', 2019), m('Chhichhore', 2019),
  ],
  anime: [
    t('Attack on Titan', 2013), t('Demon Slayer: Kimetsu no Yaiba', 2019), t('Jujutsu Kaisen', 2020), t('Death Note', 2006),
    t('My Hero Academia', 2016), t('One-Punch Man', 2015), t('Fullmetal Alchemist: Brotherhood', 2009), t('Hunter x Hunter', 2011),
    t('Chainsaw Man', 2022), t('Vinland Saga', 2019),
  ],
  'crime-tv': [
    t('Breaking Bad', 2008), t('Better Call Saul', 2015), t('Narcos', 2015), t('Ozark', 2017), t('Peaky Blinders', 2013),
    t('The Sopranos', 1999), t('Mindhunter', 2017), t('True Detective', 2014), t('The Wire', 2002), t('Fargo', 2014),
  ],
  horror: [
    m('The Conjuring', 2013), m('Hereditary', 2018), m('Get Out', 2017), m('It', 2017), m('Insidious', 2011),
    m('A Quiet Place', 2018), m('Sinister', 2012), m('The Babadook', 2014), m('Talk to Me', 2023), m('Smile', 2022),
  ],
  family: [
    m('Toy Story', 1995), m('Finding Nemo', 2003), m('Coco', 2017), m('Inside Out', 2015), m('Up', 2009),
    m('Zootopia', 2016), m('Moana', 2016), m('Frozen', 2013), m('Ratatouille', 2007), m('How to Train Your Dragon', 2010),
  ],
  'rom-com': [
    m('Crazy Rich Asians', 2018), m('The Proposal', 2009), m('10 Things I Hate About You', 1999), m('La La Land', 2016),
    m('Notting Hill', 1999), m('About Time', 2013), m('Pretty Woman', 1990), m('Crazy, Stupid, Love.', 2011),
    m('The Holiday', 2006), m('When Harry Met Sally...', 1989),
  ],
  mixed: [
    m('Interstellar', 2014), m('Spider-Man: No Way Home', 2021), m('Avengers: Endgame', 2019), m('3 Idiots', 2009),
    t('Attack on Titan', 2013), t('Breaking Bad', 2008), m('Oppenheimer', 2023), m('Jawan', 2023), m('The Dark Knight', 2008),
    t('Stranger Things', 2016),
  ],
}

interface Resolved {
  id: number
  type: MediaType
  name: string
  genres: number[]
  language: string
}

/** The title's TMDB entry: the exact name in that year first (Queen 2014 is not Queen Margot), retried on a miss. */
async function resolve(title: Title): Promise<Resolved | null> {
  const q = encodeURIComponent(title.name)
  const yearParam = title.year ? (title.type === 'movie' ? `&primary_release_year=${title.year}` : `&first_air_date_year=${title.year}`) : ''
  for (let attempt = 0; attempt < 3; attempt++) {
    const data = (await fetchTMDB(`/search/${title.type}?query=${q}${yearParam}`, { timeoutMs: 8000 })) as { results?: Array<Record<string, unknown>> } | null
    const results = data?.results ?? []
    const exact = results.find((r) => String(r.title ?? r.name).toLowerCase() === title.name.toLowerCase())
    const hit = exact ?? results[0]
    if (hit) {
      return {
        id: hit.id as number,
        type: title.type,
        name: (hit.title ?? hit.name) as string,
        genres: (hit.genre_ids as number[]) ?? [],
        language: (hit.original_language as string) ?? '',
      }
    }
  }
  console.warn(`  (not found on TMDB: ${title.name})`)
  return null
}

async function resolveAll(titles: Title[]): Promise<Resolved[]> {
  const out: Resolved[] = []
  for (const title of titles) {
    const r = await resolve(title)
    if (r) out.push(r)
  }
  return out
}

const DAY = 86_400_000

/** A watch history as UserInteractions rows: newest first, a few plays each, spread over two months. */
function interactionsFor(titles: Resolved[], now: number): InteractionRow[] {
  const rows: InteractionRow[] = []
  titles.forEach((title, i) => {
    const at = now - (titles.length - i) * 6 * DAY
    for (let k = 0; k < 3; k++) {
      rows.push({
        tmdbId: title.id,
        mediaType: title.type,
        eventType: 'watch',
        weight: 1,
        createdAt: new Date(at + k * 3_600_000).toISOString(),
        progress: k === 2 ? 0.95 : 0.4,
      })
    }
  })
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

function topGenres(titles: Resolved[], n: number): Set<number> {
  const counts = new Map<number, number>()
  for (const title of titles) for (const g of title.genres) counts.set(g, (counts.get(g) ?? 0) + 1)
  return new Set([...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([g]) => g))
}

interface Run {
  hit20: number
  hit50: number
  heldOut: number
  /** Top-20 counts. */
  onTaste: number
  language: number
  medium: number
  obscure: number
  ms: number
}

/** One run: the persona minus `heldOutAt`, the pipeline, where the held-out titles landed. */
async function run(name: string, resolved: Resolved[], heldOutAt: (i: number) => boolean, details: boolean): Promise<Run> {
  const heldOut = resolved.filter((_, i) => heldOutAt(i))
  const seen = resolved.filter((_, i) => !heldOutAt(i))
  const started = Date.now()
  const profile = await buildUserProfile(`eval-${name}`, interactionsFor(seen, Date.now()), { seedFromStore: false })
  const raw = await fetchAllSources(profile)
  const ranked = await rankCandidates(applyFilters(raw, profile), profile)
  const ms = Date.now() - started

  const key = (id: number, type: string) => `${type}:${id}`
  const position = new Map(ranked.map((c, i) => [key(c.tmdbId, c.mediaType), i]))
  const rankOf = (r: Resolved) => position.get(key(r.id, r.type)) ?? Infinity

  const genres = topGenres(seen, 3)
  const languages = new Set(seen.map((r) => r.language))
  const tvShare = seen.filter((r) => r.type === 'tv').length / Math.max(1, seen.length)
  const media = new Set<string>([...(tvShare >= 0.2 ? ['tv'] : []), ...(tvShare <= 0.8 ? ['movie'] : [])])
  const top20 = ranked.slice(0, 20)

  if (details) {
    console.log(`\n=== ${name} — held out: ${heldOut.map((r) => `${r.name} (#${rankOf(r) === Infinity ? '—' : rankOf(r) + 1})`).join(', ')}`)
    console.log(`  seeds: ${profile.recentlyWatched.map((r) => r.title).join(' · ')}`)
    top20.forEach((c, i) =>
      console.log(
        `  ${String(i + 1).padStart(2)}. ${c.title} (${c.mediaType} ${(c.releaseDate || '').slice(0, 4)}, ${c.originalLanguage ?? '?'}, ★${c.voteAverage?.toFixed(1)}/${c.voteCount}) ` +
          `${c.source}${c.seedTitle ? ` ← ${c.seedTitle}` : ''} ${c.score.toFixed(3)}`
      )
    )
    const sections = buildSections(ranked, profile)
    for (const s of sections.slice(0, 7)) console.log(`  [row] ${s.title}: ${s.items.slice(0, 7).map((i) => i.title).join(' | ')}`)
  }
  return {
    hit20: heldOut.filter((r) => rankOf(r) < 20).length,
    hit50: heldOut.filter((r) => rankOf(r) < 50).length,
    heldOut: heldOut.length,
    onTaste: top20.filter((c) => c.genreIds.some((g) => genres.has(g))).length,
    language: top20.filter((c) => !c.originalLanguage || languages.has(c.originalLanguage)).length,
    medium: top20.filter((c) => media.has(c.mediaType)).length,
    obscure: top20.filter((c) => c.voteCount < 300).length,
    ms,
  }
}

interface Result extends Run {
  persona: string
  runs: number
}

/**
 * Leave-one-out: every title held out once, the other nine the history (a
 * hit means the engine would have put that title in front of this viewer).
 * The details printed are for one run (every fifth title held out).
 */
async function evaluate(name: string, titles: Title[], quiet: boolean): Promise<Result> {
  const resolved = await resolveAll(titles)
  if (!quiet) await run(name, resolved, (i) => i % 5 === 4, true)
  const runs: Run[] = []
  for (let k = 0; k < resolved.length; k++) runs.push(await run(name, resolved, (i) => i === k, false))
  const total = (f: (r: Run) => number) => runs.reduce((a, r) => a + f(r), 0)
  return {
    persona: name,
    runs: runs.length,
    hit20: total((r) => r.hit20),
    hit50: total((r) => r.hit50),
    heldOut: total((r) => r.heldOut),
    onTaste: total((r) => r.onTaste) / runs.length,
    language: total((r) => r.language) / runs.length,
    medium: total((r) => r.medium) / runs.length,
    obscure: total((r) => r.obscure) / runs.length,
    ms: Math.round(total((r) => r.ms) / runs.length),
  }
}

const quiet = process.argv.includes('--quiet')
const only = process.argv.includes('--persona') ? process.argv[process.argv.indexOf('--persona') + 1] : null
const results: Result[] = []
for (const [name, titles] of Object.entries(PERSONAS)) {
  if (only && name !== only) continue
  results.push(await evaluate(name, titles, quiet))
}
const sum = (f: (r: Result) => number) => results.reduce((a, r) => a + f(r), 0)
const avg = (f: (r: Result) => number) => (sum(f) / results.length).toFixed(1)
const row = (label: string, hit20: string, hit50: string, cols: string[]) =>
  console.log(`${label.padEnd(12)} ${hit20.padStart(7)} ${hit50.padStart(7)} ${cols.map((c) => c.padStart(9)).join(' ')}`)
console.log('\nleave-one-out; top-20 columns are averages per run (of 20)')
row('persona', 'hit@20', 'hit@50', ['on-taste', 'language', 'medium', 'obscure', 'ms'])
for (const r of results) {
  row(r.persona, `${r.hit20}/${r.heldOut}`, `${r.hit50}/${r.heldOut}`, [r.onTaste, r.language, r.medium, r.obscure].map((n) => n.toFixed(1)).concat(String(r.ms)))
}
row('TOTAL', `${sum((r) => r.hit20)}/${sum((r) => r.heldOut)}`, `${sum((r) => r.hit50)}/${sum((r) => r.heldOut)}`, [
  avg((r) => r.onTaste), avg((r) => r.language), avg((r) => r.medium), avg((r) => r.obscure), '',
])
process.exit(0)
