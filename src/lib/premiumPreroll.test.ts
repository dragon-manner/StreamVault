import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import type { DebridReadyPlayback } from './debridApi'
import {
  setLocalStreamProvider,
  type LocalStream,
  type LocalStreamMedia,
  type LocalStreamProvider,
  type LocalStreamRequest,
} from './localStream'
import { matroskaFile } from './mediaHeader.fixtures'
import { setNativePlayer } from './nativePlayer'
import {
  claimPreroll,
  dropPreroll,
  hasPreroll,
  mayPreroll,
  peekPreroll,
  prerollPremium,
  resetPrerollForTests,
  settlePendingPlayback,
} from './premiumPreroll'

/** Just enough of a media element for the hidden helper. */
class FakeMedia {
  currentTime = 0
  muted = false
  preload = ''
  playsInline = false
  src = ''
  loads = 0
  private listeners = new Map<string, () => void>()
  constructor(readonly kind: string) {}
  addEventListener(type: string, fn: () => void) {
    this.listeners.set(type, fn)
  }
  fire(type: string) {
    this.listeners.get(type)?.()
  }
  removeAttribute(name: string) {
    if (name === 'src') this.src = ''
  }
  load() {
    this.loads++
  }
}

function playback(name = 'Film.2020.1080p.mkv', media: DebridReadyPlayback['media'] = null): DebridReadyPlayback {
  return {
    status: 'ready',
    torrentId: 'T',
    fileId: 1,
    fileName: name,
    fileSize: 4_000_000_000,
    mimeType: 'video/x-matroska',
    directUrl: `https://44-4.download.real-debrid.com/d/ABCDEFGHIJKLM/${name}`,
    downloadId: 'ABCDEFGHIJKLM44',
    hls: null,
    media,
  }
}

/** Let the preload's set-up (a few awaits) run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

type FakeStream = LocalStream & { played: number; closed: number; configured: LocalStreamMedia[] }

describe('premiumPreroll', () => {
  const realDocument = globalThis.document
  const realNavigator = globalThis.navigator
  const realVideo = globalThis.HTMLVideoElement
  const realMediaSource = globalThis.MediaSource
  const realFetch = globalThis.fetch
  /** The hidden helpers made (detectBrowserVideoSupport makes elements of its own to ask about codecs). */
  let created: FakeMedia[]
  let connection: { saveData?: boolean; type?: string }
  let opened: LocalStreamRequest[]
  let streams: FakeStream[]
  let gate: Promise<void>

  /** The app's own server (lib/localStream), as the app registers it. */
  const provide = ({ convert = false, configure = false } = {}) => {
    const provider: LocalStreamProvider = {
      canConvert: convert,
      canConfigure: configure,
      async open(request) {
        opened.push(request)
        await gate
        const n = opened.length
        const stream: FakeStream = {
          fileUrl: `https://stream-vault.site/_rd/${n}/file`,
          convertUrl: convert ? `https://stream-vault.site/_rd/${n}/convert` : null,
          played: 0,
          closed: 0,
          configured: [],
          play() {
            stream.played++
          },
          close() {
            stream.closed++
          },
          ...(configure
            ? {
                configure(media: LocalStreamMedia) {
                  stream.configured.push(media)
                },
              }
            : {}),
        }
        streams.push(stream)
        return stream
      },
    }
    setLocalStreamProvider(provider)
  }

  beforeEach(() => {
    created = []
    connection = {}
    opened = []
    streams = []
    gate = Promise.resolve()
    class FakeVideoElement extends FakeMedia {}
    Object.assign(globalThis, {
      document: {
        createElement: (kind: string) => {
          const el = kind === 'video' ? new FakeVideoElement(kind) : new FakeMedia(kind)
          queueMicrotask(() => {
            if (el.preload === 'auto') created.push(el)
          })
          return el
        },
      },
      HTMLVideoElement: FakeVideoElement,
    })
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Chrome/142.0', connection }, configurable: true, writable: true })
  })

  afterEach(() => {
    resetPrerollForTests()
    setLocalStreamProvider(null)
    setNativePlayer(null)
    Object.assign(globalThis, { document: realDocument, HTMLVideoElement: realVideo, MediaSource: realMediaSource, fetch: realFetch })
    Object.defineProperty(globalThis, 'navigator', { value: realNavigator, configurable: true, writable: true })
  })

  it('loads nothing on the website', async () => {
    expect(mayPreroll()).toBe(false)
    prerollPremium(playback())
    await settle()
    expect(created).toHaveLength(0)
    expect(peekPreroll(playback())).toBeNull()
  })

  it('loads nothing on Data Saver or a cellular connection', () => {
    provide()
    expect(mayPreroll()).toBe(true)
    connection.saveData = true
    expect(mayPreroll()).toBe(false)
    connection.saveData = false
    connection.type = 'cellular'
    expect(mayPreroll()).toBe(false)
    connection.type = 'wifi'
    expect(mayPreroll()).toBe(true)
  })

  it('opens the file through the app loading only its start, read by a hidden element as the player will read it', async () => {
    provide()
    const film = playback()
    prerollPremium(film)
    await settle()
    expect(opened).toHaveLength(1)
    expect(opened[0]).toMatchObject({ preroll: true, size: film.fileSize, urls: [film.directUrl] })
    expect(created.map((el) => el.kind)).toEqual(['audio'])
    expect(created[0]).toMatchObject({ muted: true, preload: 'auto', src: 'https://stream-vault.site/_rd/1/file' })
    expect(peekPreroll(film)).toEqual({ nearUrl: null, app: streams[0], converted: null })
  })

  it('holds the helper at the resume point once the file’s index is in', async () => {
    provide()
    prerollPremium(playback(), { startAt: 754 })
    await settle()
    expect(created[0].currentTime).toBe(0)
    created[0].fire('loadedmetadata')
    expect(created[0].currentTime).toBe(754)
  })

  it('swaps to a <video> helper when the device can’t decode the file’s audio', async () => {
    provide()
    prerollPremium(playback())
    await settle()
    created[0].fire('error')
    await settle()
    expect(created.map((el) => el.kind)).toEqual(['audio', 'video'])
    expect(created[0].src).toBe('')
    expect(created[1].src).toBe('https://stream-vault.site/_rd/1/file')
  })

  it('is taken once: the player claims the stream, which loads ahead in full from then, and the helper lets go', async () => {
    provide()
    const film = playback()
    prerollPremium(film)
    await settle()
    expect(hasPreroll(film)).toBe(true)
    expect(created[0].src).not.toBe('')
    expect(claimPreroll(film)).toBe(true)
    expect(claimPreroll(film)).toBe(false)
    expect(peekPreroll(film)).toBeNull()
    expect(streams[0].played).toBe(1)
    expect(created[0].src).toBe('')
    // The player's own from here: it closes it, not the preload
    expect(streams[0].closed).toBe(0)
    resetPrerollForTests()
    expect(streams[0].closed).toBe(0)
  })

  it('serves only the file and audio track it was loaded for', async () => {
    provide()
    const film = playback('Film.2020.1080p.mkv', {
      videoCodec: 'h264',
      audioTracks: [
        { id: 'a1', lang: 'Hindi', langIso: 'hi', codec: 'aac', channels: 2 },
        { id: 'a2', lang: 'English', langIso: 'en', codec: 'aac', channels: 2 },
      ],
      selectedAudio: 'a1',
      duration: 7200,
    })
    prerollPremium(film)
    await settle()
    expect(peekPreroll(playback('Other.2021.1080p.mkv'))).toBeNull()
    expect(peekPreroll({ ...film, media: { ...film.media!, selectedAudio: 'a2' } })).toBeNull()
    expect(peekPreroll(film)).not.toBeNull()
  })

  it('keeps one title at a time, closing what nobody took', async () => {
    provide()
    const first = playback('First.2020.1080p.mkv')
    prerollPremium(first)
    await settle()
    prerollPremium(playback('Second.2021.1080p.mkv'))
    await settle()
    expect(hasPreroll(first)).toBe(false)
    expect(created[0].src).toBe('')
    expect(created[1].src).toBe('https://stream-vault.site/_rd/2/file')
    expect(streams.map((s) => s.closed)).toEqual([1, 0])
  })

  it('starts the app’s conversion at the resume point for a file whose audio it converts', async () => {
    Object.assign(globalThis, { MediaSource: { isTypeSupported: () => true } })
    const asked: string[] = []
    globalThis.fetch = (async (input: string | URL | Request) => {
      asked.push(String(input))
      return new Response(new ReadableStream({ start: (c) => c.close() }), { headers: { 'X-Start-Time': '598.4' } })
    }) as typeof fetch
    provide({ convert: true })
    const film = playback('Film.2020.1080p.WEB-DL.DDP5.1.mkv', {
      videoCodec: 'h264',
      audioTracks: [{ id: 'a1', lang: 'English', langIso: 'en', codec: 'eac3', channels: 6 }],
      selectedAudio: 'a1',
      duration: 7200,
    })
    prerollPremium(film, { startAt: 600.7 })
    await settle()
    expect(asked).toEqual(['https://stream-vault.site/_rd/1/convert?t=600'])
    expect(created).toHaveLength(0)
    expect(peekPreroll(film)?.converted?.at).toBe(600)
  })

  it('drops a preload still being set up when the player starts without it — closing the stream once it opens', async () => {
    let open!: () => void
    gate = new Promise((resolve) => (open = resolve))
    provide()
    const film = playback()
    prerollPremium(film)
    await settle()
    expect(peekPreroll(film)).toBeNull()
    dropPreroll(film)
    open()
    await settle()
    expect(streams[0].closed).toBe(1)
    expect(created).toHaveLength(0)
  })

  describe('where Android’s own player plays (the Android app)', () => {
    const native = () => setNativePlayer({ play: async () => ({ positionS: 0, durationS: 0, ended: false }) })

    it('opens the file through the app ahead of Play with no hidden element: the app’s server loads its start itself', async () => {
      provide({ convert: true })
      native()
      const film = playback('Film.2020.1080p.WEB-DL.DDP5.1.mkv')
      prerollPremium(film)
      await settle()
      expect(opened).toHaveLength(1)
      expect(opened[0]).toMatchObject({ preroll: true, urls: [film.directUrl] })
      expect(created).toEqual([])
      expect(peekPreroll(film)).toMatchObject({ nearUrl: null, app: { fileUrl: streams[0].fileUrl }, converted: null })
      expect(claimPreroll(film)).toBe(true)
      expect(streams[0].played).toBe(1)
    })

    it('doesn’t read the tracks of an answer sent without them: the player does, and takes the preload over as it is', async () => {
      provide()
      native()
      let asked = 0
      globalThis.fetch = (async (_input: string | URL | Request) => {
        asked++
        return new Response('not found', { status: 404 })
      }) as typeof fetch
      const film: DebridReadyPlayback = { ...playback(), mediaPending: true }
      prerollPremium(film)
      await settle()
      expect(asked).toBe(0)
      expect(await settlePendingPlayback(film)).toBe(film)
      expect(peekPreroll(film)?.app?.fileUrl).toBe(streams[0].fileUrl)
    })

    it('still loads nothing on a cellular connection', () => {
      provide()
      native()
      connection.type = 'cellular'
      expect(mayPreroll()).toBe(false)
    })
  })

  describe('an answer sent before Real-Debrid’s media info (the Linux app)', () => {
    // Paterson.2016.1080p.mkv: two Russian tracks, then the English one
    const header = matroskaFile(
      [
        { kind: 'video', codec: 'V_MPEG4/ISO/AVC' },
        { kind: 'audio', codec: 'A_AAC', lang: 'rus', channels: 2 },
        { kind: 'audio', codec: 'A_AAC', lang: 'rus', channels: 2 },
        { kind: 'audio', codec: 'A_AAC', lang: 'eng', channels: 2 },
      ],
      { durationS: 7078 }
    )
    const pending = (): DebridReadyPlayback => ({ ...playback('Paterson.2016.1080p.mkv'), mediaPending: true })
    let relayReads: string[]
    let rdAsked: number

    /** The app's relay serving the file's bytes; Real-Debrid's media info slow to come. */
    const serveFile = ({ relay = true } = {}) => {
      relayReads = []
      rdAsked = 0
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        if (url.includes('/debrid/media/')) {
          rdAsked++
          await new Promise((resolve) => setTimeout(resolve, 200))
          return Response.json({ media: { videoCodec: 'h264', audioTracks: [], selectedAudio: null, duration: 7078 }, hls: null })
        }
        if (relay && url.includes('/_rd/')) {
          const range = new Headers(init?.headers).get('Range') ?? ''
          relayReads.push(range)
          const [, from, to] = /bytes=(\d+)-(\d+)/.exec(range) ?? []
          // The film goes on past the header
          const bytes = new Uint8Array(Number(to) + 1 - Number(from))
          bytes.set(header.slice(Number(from), Number(to) + 1))
          return new Response(bytes, { status: 206 })
        }
        return new Response('not found', { status: 404 })
      }) as typeof fetch
    }

    it('opens the file at once, reads its tracks from the first bytes, and tells the relay which to convert', async () => {
      provide({ configure: true })
      serveFile()
      prerollPremium(pending(), { audioLang: 'en' })
      const played = await settlePendingPlayback(pending(), { audioLang: 'en' })
      expect(opened).toHaveLength(1)
      expect(opened[0]).toMatchObject({ preroll: true, audioIndex: 0, videoCodec: null, duration: null })
      expect(relayReads[0]).toMatch(/^bytes=0-/)
      expect(played).toMatchObject({ mediaPending: false, media: { videoCodec: 'h264', selectedAudio: 'eng1', duration: 7078 } })
      // The English track is the file's third: the relay converts that one
      expect(streams[0].configured).toEqual([{ duration: 7078, audioIndex: 2, videoCodec: 'h264' }])
      expect(rdAsked).toBe(1)
      // Loaded ahead as for any preload, and taken by the player like one
      expect(created.map((el) => el.kind)).toEqual(['audio'])
      expect(peekPreroll(played)?.app).toBe(streams[0])
      expect(claimPreroll(played)).toBe(true)
    })

    it('when Play comes first, sets the file up for the player — opened once, nothing loaded ahead', async () => {
      provide({ configure: true })
      serveFile()
      const played = await settlePendingPlayback(pending(), { audioLang: 'ru' })
      expect(opened).toHaveLength(1)
      expect(played.media?.selectedAudio).toBe('rus1')
      expect(created).toHaveLength(0)
      expect(peekPreroll(played)).toEqual({ nearUrl: null, app: streams[0], converted: null })
      // Even on a cellular connection: the viewer pressed Play
      resetPrerollForTests()
      connection.type = 'cellular'
      expect((await settlePendingPlayback(pending())).media?.videoCodec).toBe('h264')
    })

    it('a player arriving mid-way joins the preload instead of opening the file again', async () => {
      let open!: () => void
      gate = new Promise((resolve) => (open = resolve))
      provide({ configure: true })
      serveFile()
      prerollPremium(pending(), { audioLang: 'en' })
      await settle()
      const joining = settlePendingPlayback(pending(), { audioLang: 'en' })
      open()
      const played = await joining
      expect(opened).toHaveLength(1)
      expect(peekPreroll(played)?.app).toBe(streams[0])
    })

    it('falls back to Real-Debrid’s answer when the app can’t open the file', async () => {
      const provider: LocalStreamProvider = { canConvert: false, canConfigure: true, open: async () => null }
      setLocalStreamProvider(provider)
      serveFile({ relay: false })
      const played = await settlePendingPlayback(pending())
      expect(rdAsked).toBe(1)
      expect(played).toMatchObject({ mediaPending: false, media: { videoCodec: 'h264', duration: 7078 } })
    })

    it('leaves an answer that came with its media info as it is', async () => {
      const full = playback()
      expect(await settlePendingPlayback(full)).toBe(full)
    })
  })
})
