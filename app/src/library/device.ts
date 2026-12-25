/** How this copy of StreamVault names itself to a home server (its Devices list, and which streams are this device's). */

import { APP_VERSION, deviceLabel } from '@app/native/platform'

const KEY = 'sv-app:library-device'
let id: string | null = null

export function deviceId(): string {
  if (id) return id
  try {
    id = localStorage.getItem(KEY)
    if (!id) {
      id = crypto.randomUUID()
      localStorage.setItem(KEY, id)
    }
  } catch {
    // No storage: the same device for as long as the app is open
    id = id ?? crypto.randomUUID()
  }
  return id
}

export const deviceName = (): string => `StreamVault on ${deviceLabel()}`
export const deviceVersion = (): string => APP_VERSION

let probe: HTMLVideoElement | null = null
/** Whether this device's web view plays `type` — what may be asked of a server as it is, without converting. */
export function plays(type: string): boolean {
  if (typeof document === 'undefined') return false
  probe ??= document.createElement('video')
  return probe.canPlayType(type) !== ''
}

/** The picture codecs this device plays. */
export function videoCodecs(): string[] {
  const codecs = ['h264']
  if (plays('video/mp4; codecs="hvc1.1.6.L120.90"')) codecs.push('hevc')
  if (plays('video/webm; codecs="vp9"')) codecs.push('vp9')
  if (plays('video/mp4; codecs="av01.0.08M.08"')) codecs.push('av1')
  return codecs
}

/** The sound codecs every web view plays; Dolby and DTS are left for the server to convert. */
export const AUDIO_CODECS = ['aac', 'mp3', 'opus', 'flac', 'vorbis']

/** Lower-bitrate versions a home server can make, best first. */
export const CONVERSIONS = [
  { id: '1080p', label: '1080p', width: 1920, height: 1080, kbps: 8000 },
  { id: '720p', label: '720p', width: 1280, height: 720, kbps: 4000 },
  { id: '480p', label: '480p', width: 854, height: 480, kbps: 1500 },
] as const
export type Conversion = (typeof CONVERSIONS)[number]

/** The conversions worth offering for a file: none that would be larger than the file itself. */
export function conversionsFor(fileKbps: number | null, fileHeight: number | null): Conversion[] {
  const smaller = CONVERSIONS.filter((c) => (fileKbps === null || c.kbps < fileKbps) && (!fileHeight || c.height <= fileHeight))
  // Something the server can always make, should the file itself not play
  return smaller.length ? smaller : [CONVERSIONS[CONVERSIONS.length - 1]]
}
