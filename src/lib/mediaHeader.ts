/**
 * A video file's codecs, audio tracks and running time, read from its own
 * header — what Real-Debrid's media info says, without its ~2 s wait (it
 * took 1.9-2.4 s for every file, measured 2026-11-28).
 *
 * The app reads a file through its relay anyway (lib/localStream), and
 * the header is in the first bytes it loads: a Matroska file's track list
 * sits a few KB in, an MP4's `moov` at the start, or at the end, a second
 * read away. So knowing whether the sound needs converting (Dolby/DTS) and
 * which track is in which language costs next to nothing beyond the first
 * bytes the film needs regardless.
 *
 * The answer has the shape of Real-Debrid's (DebridMediaSummary): tracks in
 * file order — the order ffmpeg numbers them, so `audioTracks[i]` is the
 * app's `0:a:i` — with ids made the way Real-Debrid makes them ("eng1",
 * "rus2"). Null for anything it can't read (AVI, a damaged header): the
 * caller then waits for Real-Debrid's answer.
 */

import type { DebridAudioTrack, DebridMediaSummary } from './debridApi'

/** Bytes `[start, end)` of the file. */
export type RangeRead = (start: number, end: number) => Promise<Uint8Array>

/** Read first: a Matroska track list is within this, and an MP4's `moov` when it's at the start. */
export const HEAD_BYTES = 256 * 1024
/** A further read when an element lies past what's loaded. */
const STEP_BYTES = 64 * 1024
/** Never this much for a header: a `moov` this big isn't worth waiting for (Real-Debrid's answer is). */
const MAX_HEADER_BYTES = 24 * 1024 * 1024
/** Reads at most, besides the first. */
const MAX_READS = 6

/** The file's tracks, from its header. Null when it can't be read. Never throws. */
export async function readMediaHeader(read: RangeRead, size: number): Promise<DebridMediaSummary | null> {
  try {
    const file = new FileWindow(read, size)
    const head = await file.bytes(0, Math.min(HEAD_BYTES, size || HEAD_BYTES))
    if (head.length < 16) return null
    if (u32(head, 0) === EBML_ID) return summarize(await readMatroska(file))
    if (ascii(head, 4, 4) === 'ftyp') return summarize(await readMp4(file))
    return null
  } catch {
    return null
  }
}

/** A track as a header describes it, before it's put the way Real-Debrid puts it. */
interface RawTrack {
  kind: 'video' | 'audio' | 'other'
  codec: string | null
  /** ISO 639-2 ("eng") or 639-1 ("en"); "und" when the file doesn't say. */
  lang: string
  channels: number | null
}

interface RawMedia {
  tracks: RawTrack[]
  duration: number | null
}

/** Real-Debrid's preferred-language rule (backend DEBRID_PREFERRED_AUDIO_LANGS): English, else the first track. */
const PREFERRED_AUDIO = ['eng', 'en']

function summarize(raw: RawMedia | null): DebridMediaSummary | null {
  if (!raw) return null
  const video = raw.tracks.find((t) => t.kind === 'video')
  const counts = new Map<string, number>()
  const audioTracks: DebridAudioTrack[] = raw.tracks
    .filter((t) => t.kind === 'audio')
    .map((t) => {
      const langIso = t.lang.toLowerCase()
      const n = (counts.get(langIso) ?? 0) + 1
      counts.set(langIso, n)
      return { id: `${langIso}${n}`, lang: languageLabel(langIso), langIso, codec: t.codec, channels: t.channels }
    })
  // A file with neither picture nor sound isn't a film: let Real-Debrid say what it is
  if (!video && audioTracks.length === 0) return null
  const preferred = PREFERRED_AUDIO.map((lang) => audioTracks.find((t) => t.langIso === lang)).find(Boolean) ?? audioTracks[0]
  return {
    videoCodec: video?.codec ?? null,
    audioTracks,
    selectedAudio: preferred?.id ?? null,
    duration: raw.duration && Number.isFinite(raw.duration) && raw.duration > 0 ? raw.duration : null,
  }
}

const languageNames = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' })
  } catch {
    return null
  }
})()

/** "English" for "eng" — as Real-Debrid names them ("Unknown" when the file doesn't say). */
function languageLabel(iso: string): string {
  if (!iso || iso === 'und') return 'Unknown'
  try {
    return languageNames?.of(iso) ?? iso
  } catch {
    return iso
  }
}

// ---------------------------------------------------------------------------
// Reading the file in windows
// ---------------------------------------------------------------------------

class FileWindow {
  private windows: Array<{ start: number; data: Uint8Array }> = []
  private reads = 0

  constructor(
    private readonly read: RangeRead,
    readonly size: number
  ) {}

  /** Bytes `[start, start + length)` — from what's loaded, else read now (a little more, for what follows). */
  async bytes(start: number, length: number): Promise<Uint8Array> {
    const end = this.size > 0 ? Math.min(start + length, this.size) : start + length
    for (const w of this.windows) {
      if (start >= w.start && end <= w.start + w.data.length) return w.data.subarray(start - w.start, end - w.start)
    }
    if (end - start > MAX_HEADER_BYTES) throw new Error('header too large')
    if (this.reads++ > MAX_READS) throw new Error('too many reads')
    const readEnd = this.size > 0 ? Math.min(Math.max(end, start + STEP_BYTES), this.size) : Math.max(end, start + STEP_BYTES)
    const data = await this.read(start, readEnd)
    this.windows.push({ start, data })
    if (data.length < end - start) throw new Error('short read')
    return data.subarray(0, end - start)
  }
}

function u32(b: Uint8Array, at: number): number {
  return ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0
}

function ascii(b: Uint8Array, at: number, length: number): string {
  let s = ''
  for (let i = at; i < at + length && i < b.length; i++) s += String.fromCharCode(b[i])
  return s
}

// ---------------------------------------------------------------------------
// Matroska (.mkv)
// ---------------------------------------------------------------------------

const EBML_ID = 0x1a45dfa3
const SEGMENT = 0x18538067
const SEEK_HEAD = 0x114d9b74
const SEEK = 0x4dbb
const SEEK_ID = 0x53ab
const SEEK_POSITION = 0x53ac
const INFO = 0x1549a966
const TIMESTAMP_SCALE = 0x2ad7b1
const DURATION = 0x4489
const TRACKS = 0x1654ae6b
const TRACK_ENTRY = 0xae
const TRACK_TYPE = 0x83
const CODEC_ID = 0x86
const LANGUAGE = 0x22b59c
const LANGUAGE_BCP47 = 0x22b59d
const AUDIO = 0xe1
const CHANNELS = 0x9f
const CLUSTER = 0x1f43b675

interface Element {
  id: number
  /** Where its data starts, and how long it is (-1: "unknown", to the end of its parent). */
  dataStart: number
  size: number
}

/** An element header at `at` in `b`, or null when it doesn't fit. */
function elementAt(b: Uint8Array, at: number, base = 0): Element | null {
  const first = b[at]
  if (first === undefined || first === 0) return null
  const idLength = Math.clz32(first) - 23
  if (idLength < 1 || idLength > 4 || at + idLength >= b.length) return null
  let id = 0
  for (let i = 0; i < idLength; i++) id = id * 256 + b[at + i]
  const sizeAt = at + idLength
  const lead = b[sizeAt]
  if (lead === undefined || lead === 0) return null
  const sizeLength = Math.clz32(lead) - 23
  if (sizeLength < 1 || sizeLength > 8 || sizeAt + sizeLength > b.length) return null
  let size = lead & (0xff >> sizeLength)
  let allOnes = size === 0xff >> sizeLength
  for (let i = 1; i < sizeLength; i++) {
    const byte = b[sizeAt + i]
    size = size * 256 + byte
    allOnes = allOnes && byte === 0xff
  }
  return { id, dataStart: base + sizeAt + sizeLength, size: allOnes ? -1 : size }
}

/** The children of an element whose data is `b`. */
function* children(b: Uint8Array): Generator<{ id: number; data: Uint8Array }> {
  let at = 0
  while (at < b.length) {
    const el = elementAt(b, at)
    if (!el) return
    const end = el.size < 0 ? b.length : el.dataStart + el.size
    yield { id: el.id, data: b.subarray(el.dataStart, Math.min(end, b.length)) }
    at = end
  }
}

function uint(b: Uint8Array): number {
  let n = 0
  for (const byte of b) n = n * 256 + byte
  return n
}

function float(b: Uint8Array): number | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.length === 4) return view.getFloat32(0)
  if (b.length === 8) return view.getFloat64(0)
  return null
}

function text(b: Uint8Array): string {
  return new TextDecoder().decode(b).replace(/\0+$/, '').trim()
}

/** Matroska's codec ids, by the names Real-Debrid and ffmpeg use. */
function matroskaCodec(id: string): string | null {
  const known: Array<[RegExp, string]> = [
    [/^V_MPEG4\/ISO\/AVC/, 'h264'],
    [/^V_MPEGH\/ISO\/HEVC/, 'hevc'],
    [/^V_AV1/, 'av1'],
    [/^V_VP9/, 'vp9'],
    [/^V_VP8/, 'vp8'],
    [/^V_MPEG4\/ISO\//, 'mpeg4'],
    [/^V_MPEG2/, 'mpeg2video'],
    [/^V_MS\/VFW/, 'vfw'],
    [/^A_AAC/, 'aac'],
    [/^A_EAC3/, 'eac3'],
    [/^A_AC3/, 'ac3'],
    [/^A_DTS/, 'dts'],
    [/^A_TRUEHD/, 'truehd'],
    [/^A_OPUS/, 'opus'],
    [/^A_FLAC/, 'flac'],
    [/^A_VORBIS/, 'vorbis'],
    [/^A_MPEG\/L3/, 'mp3'],
    [/^A_MPEG\/L2/, 'mp2'],
    [/^A_PCM/, 'pcm'],
  ]
  return known.find(([re]) => re.test(id))?.[1] ?? (id ? id.toLowerCase() : null)
}

function matroskaTracks(b: Uint8Array): RawTrack[] {
  const tracks: RawTrack[] = []
  for (const entry of children(b)) {
    if (entry.id !== TRACK_ENTRY) continue
    let type = 0
    let codec: string | null = null
    let lang: string | null = null
    let bcp47: string | null = null
    let channels: number | null = null
    for (const field of children(entry.data)) {
      if (field.id === TRACK_TYPE) type = uint(field.data)
      else if (field.id === CODEC_ID) codec = matroskaCodec(text(field.data))
      else if (field.id === LANGUAGE) lang = text(field.data) || null
      else if (field.id === LANGUAGE_BCP47) bcp47 = text(field.data)
      else if (field.id === AUDIO) {
        for (const a of children(field.data)) if (a.id === CHANNELS) channels = uint(a.data)
      }
    }
    // As ffmpeg reads it, and so Real-Debrid ("fre1", not "fr1"): the older
    // field when it's there, else the newer one ("en-US" → "en"), else
    // Matroska's default, English
    tracks.push({ kind: type === 1 ? 'video' : type === 2 ? 'audio' : 'other', codec, lang: lang ?? bcp47?.split('-')[0] ?? 'eng', channels })
  }
  return tracks
}

function matroskaDuration(b: Uint8Array): number | null {
  let scale = 1_000_000
  let duration: number | null = null
  for (const field of children(b)) {
    if (field.id === TIMESTAMP_SCALE) scale = uint(field.data) || scale
    else if (field.id === DURATION) duration = float(field.data)
  }
  return duration === null ? null : (duration * scale) / 1e9
}

async function readMatroska(file: FileWindow): Promise<RawMedia | null> {
  const head = await file.bytes(0, Math.min(HEAD_BYTES, file.size || HEAD_BYTES))
  const ebml = elementAt(head, 0)
  if (!ebml || ebml.id !== EBML_ID || ebml.size < 0) return null
  const segment = elementAt(head, ebml.dataStart + ebml.size)
  if (!segment || segment.id !== SEGMENT) return null
  const segmentStart = segment.dataStart

  let tracks: RawTrack[] | null = null
  let duration: number | null = null
  let tracksAt: number | null = null
  let infoAt: number | null = null
  // The top-level elements, up to the first cluster (the film itself)
  let at = segmentStart
  for (let steps = 0; steps < 64 && (tracks === null || duration === null); steps++) {
    const header = await file.bytes(at, 12)
    const el = elementAt(header, 0, at)
    if (!el || el.size < 0 || el.id === CLUSTER) break
    if (el.id === TRACKS) tracks = matroskaTracks(await file.bytes(el.dataStart, el.size))
    else if (el.id === INFO) duration = matroskaDuration(await file.bytes(el.dataStart, el.size))
    else if (el.id === SEEK_HEAD) {
      for (const seek of children(await file.bytes(el.dataStart, el.size))) {
        if (seek.id !== SEEK) continue
        let target = 0
        let position = -1
        for (const f of children(seek.data)) {
          if (f.id === SEEK_ID) target = uint(f.data)
          else if (f.id === SEEK_POSITION) position = uint(f.data)
        }
        if (position < 0) continue
        if (target === TRACKS) tracksAt = segmentStart + position
        else if (target === INFO) infoAt = segmentStart + position
      }
    }
    at = el.dataStart + el.size
    if (file.size > 0 && at >= file.size) break
  }
  // Placed after the film (rare): where the seek head says
  if (tracks === null && tracksAt !== null) tracks = await matroskaAt(file, tracksAt, TRACKS, matroskaTracks)
  if (duration === null && infoAt !== null) duration = await matroskaAt(file, infoAt, INFO, matroskaDuration)
  return tracks ? { tracks, duration } : null
}

async function matroskaAt<T>(file: FileWindow, at: number, id: number, parse: (b: Uint8Array) => T): Promise<T | null> {
  const el = elementAt(await file.bytes(at, 12), 0, at)
  return el && el.id === id && el.size >= 0 ? parse(await file.bytes(el.dataStart, el.size)) : null
}

// ---------------------------------------------------------------------------
// MP4 (.mp4, .m4v)
// ---------------------------------------------------------------------------

interface Box {
  type: string
  /** Where its contents start (after the header), and its contents' length. */
  dataStart: number
  size: number
}

/** A box header at `at` in `b` (positions in `b` + `base`), or null. */
function boxAt(b: Uint8Array, at: number, base = 0, fileSize = 0): Box | null {
  if (at + 8 > b.length) return null
  let size = u32(b, at)
  const type = ascii(b, at + 4, 4)
  let header = 8
  if (size === 1) {
    if (at + 16 > b.length) return null
    size = u32(b, at + 8) * 2 ** 32 + u32(b, at + 12)
    header = 16
  } else if (size === 0) {
    size = fileSize > 0 ? fileSize - (base + at) : b.length - at
  }
  if (size < header) return null
  return { type, dataStart: base + at + header, size: size - header }
}

function* boxes(b: Uint8Array): Generator<{ type: string; data: Uint8Array }> {
  let at = 0
  while (at + 8 <= b.length) {
    const box = boxAt(b, at)
    if (!box) return
    yield { type: box.type, data: b.subarray(box.dataStart, Math.min(box.dataStart + box.size, b.length)) }
    at = box.dataStart + box.size
  }
}

function child(b: Uint8Array, ...path: string[]): Uint8Array | null {
  let current: Uint8Array | null = b
  for (const type of path) {
    let found: Uint8Array | null = null
    for (const box of boxes(current)) {
      if (box.type === type) {
        found = box.data
        break
      }
    }
    if (!found) return null
    current = found
  }
  return current
}

/** MP4 sample-entry codes, by the names Real-Debrid and ffmpeg use. */
const MP4_CODECS: Record<string, string> = {
  avc1: 'h264', avc3: 'h264', hvc1: 'hevc', hev1: 'hevc', dvh1: 'hevc', dvhe: 'hevc', av01: 'av1', vp09: 'vp9',
  mp4v: 'mpeg4', mp4a: 'aac', 'ac-3': 'ac3', 'ec-3': 'eac3', dtsc: 'dts', dtsh: 'dts', dtsl: 'dts', dtse: 'dts',
  dtsx: 'dts', mlpa: 'truehd', Opus: 'opus', fLaC: 'flac', '.mp3': 'mp3',
}

function mp4Track(trak: Uint8Array): RawTrack | null {
  const mdia = child(trak, 'mdia')
  if (!mdia) return null
  const hdlr = child(mdia, 'hdlr')
  const handler = hdlr ? ascii(hdlr, 8, 4) : ''
  const kind = handler === 'vide' ? 'video' : handler === 'soun' ? 'audio' : 'other'
  const mdhd = child(mdia, 'mdhd')
  let lang = 'und'
  if (mdhd) {
    const at = mdhd[0] === 1 ? 32 : 20
    const packed = (mdhd[at] << 8) | mdhd[at + 1]
    const code = String.fromCharCode(((packed >> 10) & 31) + 0x60, ((packed >> 5) & 31) + 0x60, (packed & 31) + 0x60)
    if (/^[a-z]{3}$/.test(code)) lang = code
  }
  const stsd = child(mdia, 'minf', 'stbl', 'stsd')
  let codec: string | null = null
  let channels: number | null = null
  if (stsd && stsd.length >= 16) {
    const entry = ascii(stsd, 12, 4)
    codec = MP4_CODECS[entry] ?? entry.trim().toLowerCase()
    // An audio sample entry: channel count after its 8-byte header, 6 reserved, 2 index, 8 reserved
    if (kind === 'audio' && stsd.length >= 8 + 26) channels = (stsd[8 + 24] << 8) | stsd[8 + 25]
  }
  return { kind, codec, lang, channels }
}

function mp4Duration(moov: Uint8Array): number | null {
  const mvhd = child(moov, 'mvhd')
  if (!mvhd) return null
  const v1 = mvhd[0] === 1
  const scale = u32(mvhd, v1 ? 20 : 12)
  const duration = v1 ? u32(mvhd, 24) * 2 ** 32 + u32(mvhd, 28) : u32(mvhd, 16)
  return scale > 0 ? duration / scale : null
}

async function readMp4(file: FileWindow): Promise<RawMedia | null> {
  // Box by box from the start: the `moov` comes before the picture, or after it (then a second read, at the end)
  let at = 0
  for (let steps = 0; steps < 32; steps++) {
    if (file.size > 0 && at + 8 > file.size) return null
    const header = await file.bytes(at, 16)
    const box = boxAt(header, 0, at, file.size)
    if (!box) return null
    if (box.type === 'moov') {
      const moov = await file.bytes(box.dataStart, box.size)
      const tracks: RawTrack[] = []
      for (const b of boxes(moov)) {
        if (b.type !== 'trak') continue
        const track = mp4Track(b.data)
        if (track) tracks.push(track)
      }
      return { tracks, duration: mp4Duration(moov) }
    }
    at = box.dataStart + box.size
  }
  return null
}
