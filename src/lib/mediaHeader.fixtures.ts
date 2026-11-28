/**
 * Video file headers built byte by byte, for tests of lib/mediaHeader and
 * what reads through it — the parts a real muxer writes (checked against
 * ffmpeg-made files and Real-Debrid's own files, 2026-11-28).
 */

export interface FixtureTrack {
  kind: 'video' | 'audio' | 'subtitle'
  /** Matroska codec id ("V_MPEG4/ISO/AVC", "A_EAC3") or MP4 sample entry ("avc1", "ec-3"). */
  codec: string
  /** Matroska's older language field (ISO 639-2); left out when not given. */
  lang?: string
  /** Matroska's newer one ("en-US"). */
  bcp47?: string
  channels?: number
}

// --- Matroska ---------------------------------------------------------------

function vint(n: number): number[] {
  for (let length = 1; length <= 8; length++) {
    if (n < 2 ** (7 * length) - 1) {
      const bytes: number[] = []
      let rest = n
      for (let i = 0; i < length; i++) {
        bytes.unshift(rest % 256)
        rest = Math.floor(rest / 256)
      }
      bytes[0] |= 0x80 >> (length - 1)
      return bytes
    }
  }
  throw new Error('too big')
}

function idBytes(id: number): number[] {
  const bytes: number[] = []
  let rest = id
  while (rest > 0) {
    bytes.unshift(rest & 0xff)
    rest = Math.floor(rest / 256)
  }
  return bytes
}

function el(id: number, body: number[]): number[] {
  return [...idBytes(id), ...vint(body.length), ...body]
}

const str = (s: string) => [...new TextEncoder().encode(s)]
const uintBytes = (n: number) => (n < 256 ? [n] : [(n >> 8) & 0xff, n & 0xff])
function float64(n: number): number[] {
  const b = new Uint8Array(8)
  new DataView(b.buffer).setFloat64(0, n)
  return [...b]
}

function trackEntry(t: FixtureTrack, n: number): number[] {
  const type = t.kind === 'video' ? 1 : t.kind === 'audio' ? 2 : 17
  return el(0xae, [
    ...el(0xd7, [n]),
    ...el(0x83, [type]),
    ...el(0x86, str(t.codec)),
    ...(t.lang ? el(0x22b59c, str(t.lang)) : []),
    ...(t.bcp47 ? el(0x22b59d, str(t.bcp47)) : []),
    ...(t.channels ? el(0xe1, el(0x9f, uintBytes(t.channels))) : []),
  ])
}

/**
 * A Matroska file: header, segment info and track list, then `filler` bytes
 * standing in for the film. `tracksAfterFilm`: the track list after the film,
 * found through the seek head (some muxers put it there).
 */
export function matroskaFile(tracks: FixtureTrack[], { durationS = 5400, filler = 0, tracksAfterFilm = false } = {}): Uint8Array {
  const ebml = el(0x1a45dfa3, el(0x4282, str('matroska')))
  const info = el(0x1549a966, [...el(0x2ad7b1, [0x0f, 0x42, 0x40]), ...el(0x4489, float64(durationS * 1000))])
  const trackList = el(0x1654ae6b, tracks.flatMap((t, i) => trackEntry(t, i + 1)))
  const film = filler > 0 ? el(0xec, new Array(filler).fill(0)) : []
  // A seek head of fixed size, so the positions it holds don't move it
  const seekHead = (tracksAt: number) =>
    el(0x114d9b74, el(0x4dbb, [...el(0x53ab, idBytes(0x1654ae6b)), ...el(0x53ac, [0, 0, (tracksAt >> 16) & 0xff, (tracksAt >> 8) & 0xff, tracksAt & 0xff].slice(-4))]))
  let body: number[]
  if (tracksAfterFilm) {
    const lead = seekHead(0).length + info.length + film.length
    body = [...seekHead(lead), ...info, ...film, ...trackList]
  } else {
    body = [...info, ...trackList, ...film]
  }
  return new Uint8Array([...ebml, ...el(0x18538067, body)])
}

// --- MP4 ----------------------------------------------------------------------

function box(type: string, body: number[]): number[] {
  const size = 8 + body.length
  return [(size >>> 24) & 0xff, (size >> 16) & 0xff, (size >> 8) & 0xff, size & 0xff, ...str(type), ...body]
}

const u32 = (n: number) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]

function packedLanguage(lang: string): number[] {
  const c = [...lang].map((ch) => ch.charCodeAt(0) - 0x60)
  const packed = (c[0] << 10) | (c[1] << 5) | c[2]
  return [(packed >> 8) & 0xff, packed & 0xff]
}

function trak(t: FixtureTrack): number[] {
  const handler = t.kind === 'video' ? 'vide' : t.kind === 'audio' ? 'soun' : 'sbtl'
  const mdhd = box('mdhd', [0, 0, 0, 0, ...u32(0), ...u32(0), ...u32(1000), ...u32(0), ...packedLanguage(t.lang ?? 'und'), 0, 0])
  const hdlr = box('hdlr', [0, 0, 0, 0, ...u32(0), ...str(handler), ...u32(0), ...u32(0), ...u32(0), 0])
  // A sample entry: 6 reserved, data reference index, 8 reserved, then (audio) the channel count
  const entry = box(t.codec, [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, t.channels ?? 2, 0, 16, 0, 0, 0, 0, 0, 0, 0, 0])
  const stsd = box('stsd', [0, 0, 0, 0, ...u32(1), ...entry])
  return box('trak', box('mdia', [...mdhd, ...hdlr, ...box('minf', box('stbl', stsd))]))
}

/** An MP4 file: `ftyp`, the film (`mdat`, `filler` bytes) and `moov` — before the film, or after it. */
export function mp4File(tracks: FixtureTrack[], { durationS = 5400, filler = 0, moovAtEnd = false } = {}): Uint8Array {
  const ftyp = box('ftyp', [...str('isom'), ...u32(512), ...str('isomiso2avc1mp41')])
  const mvhd = box('mvhd', [0, 0, 0, 0, ...u32(0), ...u32(0), ...u32(1000), ...u32(durationS * 1000), ...new Array(80).fill(0)])
  const moov = box('moov', [...mvhd, ...tracks.flatMap(trak)])
  const mdat = box('mdat', new Array(filler).fill(0))
  return new Uint8Array(moovAtEnd ? [...ftyp, ...mdat, ...moov] : [...ftyp, ...moov, ...mdat])
}

/** Range reads of `file`, counting them. */
export function reader(file: Uint8Array): { read: (start: number, end: number) => Promise<Uint8Array>; reads: Array<[number, number]> } {
  const reads: Array<[number, number]> = []
  return {
    reads,
    read: async (start, end) => {
      reads.push([start, end])
      return file.slice(start, end)
    },
  }
}
