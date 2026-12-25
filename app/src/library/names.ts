/** A title down to its letters: "The Kid!" and "Kid" compare equal. */
export const letters = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').replace(/^(the|a|an)(?=.{3})/, '')
