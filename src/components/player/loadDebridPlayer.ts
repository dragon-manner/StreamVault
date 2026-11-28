/**
 * The Premium player's code (DebridPlayerPane, its controls), split from
 * the page and fetched on first use (PremiumPane). The places that get a
 * title ready on Premium ahead of Play (lib/premiumWarm) fetch it then too,
 * so Play doesn't wait on a download.
 */
export const loadDebridPlayer = () => import('./DebridPlayerPane')

/** Fetch the Premium player's code now, ahead of Play. Never throws. */
export function preloadDebridPlayer(): void {
  void loadDebridPlayer().catch(() => {
    // Fetched again when Play needs it
  })
}
