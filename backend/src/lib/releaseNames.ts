/**
 * What a release's name says about it. No imports, so it can be shared with
 * lib/preloadPick, which the frontend's tests hold to the player's own rules.
 */

/**
 * True when the release name marks it as a non-English-only release — a
 * foreign dub tag (ITA, FRENCH, RUS, ...) or a title in a non-Latin script —
 * with no sign of an English track alongside (ENG, MULTi, Dual). Mirrored in
 * src/lib/debridApi.ts.
 */
export function isLikelyNonEnglishRelease(name: string): boolean {
  if (/\b(ENG|English|MULTi|Dual)\b/i.test(name)) return false
  return (
    // Greek/Cyrillic/Arabic/Indic/.../CJK letters; punctuation and emoji fall outside.
    /[\u0370-\u1FFF\u3000-\uFFEF]/u.test(name) ||
    /\b(ITA|iTALiAN|FRENCH|TRUEFRENCH|VFF|VFQ|VF2|GERMAN|SPANISH|ESP|Castellano|Latino|RUS|UKR|POL|Hindi|Tamil|Telugu|Dubbed|KOR|JAP)\b/i.test(name)
  )
}

/** True when the release name declares an IMAX (theatrical or "Enhanced") cut. */
export function isImaxRelease(name: string): boolean {
  return /\bIMAX\b/i.test(name)
}
