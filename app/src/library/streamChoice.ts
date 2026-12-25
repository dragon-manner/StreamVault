/** Which of an item's streams to play on this connection. Pure, so it can be tested. */

import type { LibraryStream } from './types'

/** A stream is only comfortable with this much room over its own bitrate. */
const HEADROOM = 1.3

/** The best stream the connection carries, else the lightest. With no figure for the connection, the best there is. */
export function startingStream(streams: LibraryStream[], connectionKbps: number | null): LibraryStream | null {
  if (streams.length === 0) return null
  if (connectionKbps === null) return streams[0]
  const fits = streams.find((s) => s.kbps === null || s.kbps * HEADROOM <= connectionKbps)
  return fits ?? lightest(streams)
}

/** The next lighter stream than `current` — clearly lighter, or it would stall the same way. Null when there's none. */
export function lighterStream(streams: LibraryStream[], current: LibraryStream): LibraryStream | null {
  if (current.kbps === null) return null
  const limit = current.kbps * 0.75
  const lighter = streams.filter((s) => s.id !== current.id && s.kbps !== null && s.kbps <= limit)
  return lighter.sort((a, b) => b.kbps! - a.kbps!)[0] ?? null
}

/** What to try when `failed` won't play: the best one not tried yet. */
export function nextStream(streams: LibraryStream[], tried: ReadonlySet<string>): LibraryStream | null {
  return streams.find((s) => !tried.has(s.id)) ?? null
}

function lightest(streams: LibraryStream[]): LibraryStream {
  return streams.reduce((a, b) => ((b.kbps ?? Infinity) < (a.kbps ?? Infinity) ? b : a))
}

/** The browser's own estimate tops out at 10 Mbit/s: that means "10 or more", which says nothing against a stream. */
const DOWNLINK_CAP_MBPS = 10

/** What the connection carries, in kbit/s, when it's known to be slow; null when it's fast or nobody knows. */
export function knownSlowKbps(downlinkMbps: number | undefined): number | null {
  if (!downlinkMbps || downlinkMbps >= DOWNLINK_CAP_MBPS) return null
  return downlinkMbps * 1000
}
