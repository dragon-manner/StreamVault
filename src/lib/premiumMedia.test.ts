import { afterEach, describe, expect, it } from 'bun:test'
import type { DebridMediaStreams, DebridMediaSummary, DebridReadyPlayback } from './debridApi'
import { setLocalStreamProvider, type LocalStreamProvider } from './localStream'
import { setNativePlayer } from './nativePlayer'
import { mediaWaitOption, readsTracksItself, resolvePendingMedia } from './premiumMedia'

const answer: DebridReadyPlayback = {
  status: 'ready',
  torrentId: 'T',
  fileId: 1,
  fileName: 'Film.2020.1080p.WEB-DL.DDP5.1.mkv',
  fileSize: 4e9,
  mimeType: 'video/x-matroska',
  directUrl: 'https://44-4.download.real-debrid.com/d/ABCDEFGHIJKLM44/Film.mkv',
  downloadId: 'ABCDEFGHIJKLM44',
  hls: null,
  media: null,
  mediaPending: true,
}

const fromHeader: DebridMediaSummary = {
  videoCodec: 'h264',
  audioTracks: [{ id: 'eng1', lang: 'English', langIso: 'eng', codec: 'eac3', channels: 6 }],
  selectedAudio: 'eng1',
  duration: 7200,
}

const fromRd: DebridMediaStreams = {
  media: { ...fromHeader, duration: 7200.04 },
  hls: 'https://stream.real-debrid.com/t/x/full.m3u8',
}

const after = <T,>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms))

describe('resolvePendingMedia', () => {
  it('takes the file’s own header when it comes first — without Real-Debrid’s ~2 s', async () => {
    const started = Date.now()
    const played = await resolvePendingMedia(answer, {
      fileUrl: 'https://stream-vault.site/_rd/1/file',
      readHeader: () => after(10, fromHeader),
      fetchMedia: () => after(2000, fromRd),
    })
    expect(Date.now() - started).toBeLessThan(500)
    expect(played).toMatchObject({ media: fromHeader, hls: null, mediaPending: false })
  })

  it('takes Real-Debrid’s answer when it comes first (an MP4 indexed at its end, say)', async () => {
    const played = await resolvePendingMedia(answer, {
      fileUrl: 'https://stream-vault.site/_rd/1/file',
      readHeader: () => after(300, fromHeader),
      fetchMedia: () => after(10, fromRd),
    })
    expect(played).toMatchObject({ media: fromRd.media, hls: fromRd.hls, mediaPending: false })
  })

  it('waits for the other when the first has nothing (a file the header reader doesn’t know)', async () => {
    const played = await resolvePendingMedia(answer, {
      fileUrl: 'https://stream-vault.site/_rd/1/file',
      readHeader: () => after(5, null),
      fetchMedia: () => after(50, fromRd),
    })
    expect(played.media).toEqual(fromRd.media)
  })

  it('waits for Real-Debrid’s conversion when this device can’t decode the picture', async () => {
    const av2 = { ...fromHeader, videoCodec: 'av2' }
    const played = await resolvePendingMedia(answer, {
      fileUrl: 'https://stream-vault.site/_rd/1/file',
      readHeader: () => after(5, av2),
      fetchMedia: () => after(50, { ...fromRd, media: { ...fromRd.media!, videoCodec: 'av2' } }),
    })
    expect(played.hls).toBe(fromRd.hls)
  })

  it('starts with the tracks unknown once the budget is out, as when Real-Debrid was slow', async () => {
    const played = await resolvePendingMedia(answer, {
      fileUrl: 'https://stream-vault.site/_rd/1/file',
      readHeader: () => after(1000, fromHeader),
      fetchMedia: () => after(1000, fromRd),
      budgetMs: 30,
    })
    expect(played).toMatchObject({ media: null, mediaPending: false })
  })

  it('leaves an answer that had its media info as it is', async () => {
    const full = { ...answer, mediaPending: undefined, media: fromHeader }
    expect(await resolvePendingMedia(full, { fileUrl: null })).toBe(full)
  })
})

describe('mediaWaitOption', () => {
  afterEach(() => {
    setLocalStreamProvider(null)
    setNativePlayer(null)
  })

  it('asks for the link alone only where the app can be told a file’s tracks after opening it', () => {
    expect(readsTracksItself()).toBe(false)
    expect(mediaWaitOption()).toEqual({})
    const android: LocalStreamProvider = { canConvert: true, open: async () => null }
    setLocalStreamProvider(android)
    expect(mediaWaitOption()).toEqual({})
    setLocalStreamProvider({ ...android, canConfigure: true })
    expect(mediaWaitOption()).toEqual({ mediaWait: 0 })
  })

  it('asks for the link alone where Android’s own player plays: it reads the tracks as it opens the file', () => {
    setLocalStreamProvider({ canConvert: true, open: async () => null })
    setNativePlayer({ play: async () => ({ positionS: 0, durationS: 0, ended: false }) })
    expect(readsTracksItself()).toBe(true)
    expect(mediaWaitOption()).toEqual({ mediaWait: 0 })
  })
})
