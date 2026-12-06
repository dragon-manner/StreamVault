import { ScoredCandidate, UserProfile } from '../types'
import { languagePenalty, mediaTypePenalty } from './phoenixScorer'

// Multi-Armed Bandit / Epsilon-Greedy approach to recommendation discovery
// Injects a small percentage of out-of-profile or lower-ranked items into the top
// to prevent "echo chambers" where users only ever see what they already watched.
/** Where the two discovery picks go in the top 20 (0-based): its tail, after the surest picks. */
const WILDCARD_SLOTS = [15, 19]

/**
 * Two discovery picks in the top 20, so the list isn't only more of the
 * same: from further down, a well-rated title next to the user's taste (it
 * shares a genre they like, and brings one they don't watch much), in a
 * language and a kind (film or series) they watch. They used to go to a
 * random place in the top 15 and be anything outside the user's top genres:
 * Spider-Verse sat at #10 for a horror fan, The Wolf of Wall Street at #6 for
 * someone who watches Hindi films, and the order changed on every load.
 */
export function applyWildcardInjection(
  ranked: ScoredCandidate[],
  profile: UserProfile
): ScoredCandidate[] {
  // A new user's profile is empty: cold start and popularity, not discovery
  if (profile.isNewUser || ranked.length < 20) {
    return ranked
  }

  const sorted = [...ranked].sort((a, b) => b.score - a.score)
  const bottomSlice = sorted.slice(20)

  const liked = new Set(
    Object.entries(profile.genreVector)
      .filter(([, weight]) => weight > 0.2)
      .map(([id]) => Number(id))
  )
  const topGenres = new Set(
    Object.entries(profile.genreVector)
      .filter(([, weight]) => weight > 0.5)
      .map(([id]) => Number(id))
  )

  const wildcards: ScoredCandidate[] = []
  for (const candidate of bottomSlice) {
    if (wildcards.length >= WILDCARD_SLOTS.length) break
    const nextToTaste = candidate.genreIds.some((g) => liked.has(g))
    const brings = candidate.genreIds.some((g) => !topGenres.has(g))
    const familiar = languagePenalty(candidate.originalLanguage, profile.languageVector) === 0 &&
      mediaTypePenalty(candidate.mediaType, profile.mediaVector) === 0
    if (nextToTaste && brings && familiar && candidate.qualityScore >= 0.6) {
      wildcards.push({ ...candidate, sourceReason: 'Surprise me! Discovery pick', source: 'wildcard' as const })
    }
  }
  if (wildcards.length === 0) return sorted

  const picked = new Set(wildcards.map((w) => `${w.mediaType}:${w.tmdbId}`))
  const rest = sorted.filter((c) => !picked.has(`${c.mediaType}:${c.tmdbId}`))
  const out: ScoredCandidate[] = []
  let next = 0
  for (let slot = 0; out.length < rest.length + wildcards.length; slot++) {
    const w = WILDCARD_SLOTS.indexOf(slot)
    if (w >= 0 && wildcards[w]) {
      // Scored just under the pick before it, so a later sort keeps the slot
      out.push({ ...wildcards[w], score: (out[out.length - 1]?.score ?? wildcards[w].score) - 1e-6 })
    } else if (next < rest.length) {
      out.push(rest[next++])
    } else {
      break
    }
  }
  return out
}
