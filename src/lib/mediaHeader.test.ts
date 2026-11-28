import { describe, expect, it } from 'bun:test'
import { HEAD_BYTES, readMediaHeader } from './mediaHeader'
import { matroskaFile, mp4File, reader } from './mediaHeader.fixtures'

describe('readMediaHeader', () => {
  it('reads a Matroska file’s tracks in file order, named as Real-Debrid names them', async () => {
    // Paterson.2016.1080p.mkv, as Real-Debrid described it: two Russian DTS tracks, then the English one
    const file = matroskaFile(
      [
        { kind: 'video', codec: 'V_MPEG4/ISO/AVC', lang: 'eng' },
        { kind: 'audio', codec: 'A_DTS', lang: 'rus', channels: 6 },
        { kind: 'audio', codec: 'A_DTS', lang: 'rus', channels: 6 },
        { kind: 'audio', codec: 'A_DTS', lang: 'eng', channels: 6 },
        { kind: 'subtitle', codec: 'S_HDMV/PGS', lang: 'eng' },
      ],
      { durationS: 7078.177, filler: 4096 }
    )
    const { read, reads } = reader(file)
    expect(await readMediaHeader(read, file.length)).toEqual({
      videoCodec: 'h264',
      audioTracks: [
        { id: 'rus1', lang: 'Russian', langIso: 'rus', codec: 'dts', channels: 6 },
        { id: 'rus2', lang: 'Russian', langIso: 'rus', codec: 'dts', channels: 6 },
        { id: 'eng1', lang: 'English', langIso: 'eng', codec: 'dts', channels: 6 },
      ],
      selectedAudio: 'eng1',
      duration: 7078.177,
    })
    expect(reads).toEqual([[0, file.length]])
  })

  it('knows the codecs that decide conversion', async () => {
    const file = matroskaFile([
      { kind: 'video', codec: 'V_MPEGH/ISO/HEVC' },
      { kind: 'audio', codec: 'A_EAC3', lang: 'hin' },
      { kind: 'audio', codec: 'A_AC3', lang: 'hin' },
      { kind: 'audio', codec: 'A_TRUEHD', lang: 'eng' },
      { kind: 'audio', codec: 'A_AAC/MPEG4/LC', lang: 'jpn' },
    ])
    const media = await readMediaHeader(reader(file).read, file.length)
    expect(media?.videoCodec).toBe('hevc')
    expect(media?.audioTracks.map((t) => t.codec)).toEqual(['eac3', 'ac3', 'truehd', 'aac'])
  })

  it('takes the older language field over the newer, as ffmpeg and Real-Debrid do — and English when neither is there', async () => {
    // The.Vast.of.Night.2020.MULTi: Real-Debrid says "fre1", "eng1"
    const file = matroskaFile([
      { kind: 'video', codec: 'V_MPEGH/ISO/HEVC' },
      { kind: 'audio', codec: 'A_EAC3', lang: 'fre', bcp47: 'fr' },
      { kind: 'audio', codec: 'A_EAC3', lang: 'eng', bcp47: 'en' },
      { kind: 'audio', codec: 'A_EAC3', bcp47: 'hi-IN' },
      { kind: 'audio', codec: 'A_EAC3' },
    ])
    const media = await readMediaHeader(reader(file).read, file.length)
    expect(media?.audioTracks.map((t) => t.id)).toEqual(['fre1', 'eng1', 'hi1', 'eng2'])
  })

  it('finds a track list placed after the film through the seek head', async () => {
    const file = matroskaFile(
      [
        { kind: 'video', codec: 'V_MPEG4/ISO/AVC' },
        { kind: 'audio', codec: 'A_AAC', lang: 'eng' },
      ],
      { filler: HEAD_BYTES * 2, tracksAfterFilm: true }
    )
    const { read, reads } = reader(file)
    const media = await readMediaHeader(read, file.length)
    expect(media?.audioTracks.map((t) => t.id)).toEqual(['eng1'])
    expect(reads.length).toBe(2)
  })

  it('reads an MP4 with its index at the start in one read, and at the end in two', async () => {
    const tracks = [
      { kind: 'video' as const, codec: 'avc1' },
      { kind: 'audio' as const, codec: 'mp4a', lang: 'eng', channels: 2 },
      { kind: 'audio' as const, codec: 'ec-3', lang: 'spa', channels: 6 },
    ]
    const expected = {
      videoCodec: 'h264',
      audioTracks: [
        { id: 'eng1', lang: 'English', langIso: 'eng', codec: 'aac', channels: 2 },
        { id: 'spa1', lang: 'Spanish', langIso: 'spa', codec: 'eac3', channels: 6 },
      ],
      selectedAudio: 'eng1',
      duration: 5400,
    }
    const fast = mp4File(tracks, { filler: 1000 })
    const atStart = reader(fast)
    expect(await readMediaHeader(atStart.read, fast.length)).toEqual(expected)
    expect(atStart.reads).toHaveLength(1)

    const tail = mp4File(tracks, { filler: HEAD_BYTES * 3, moovAtEnd: true })
    const atEnd = reader(tail)
    expect(await readMediaHeader(atEnd.read, tail.length)).toEqual(expected)
    expect(atEnd.reads).toHaveLength(2)
  })

  it('picks the first track when none is English, and says "Unknown" for an unlabelled one', async () => {
    const file = mp4File([
      { kind: 'video', codec: 'hvc1' },
      { kind: 'audio', codec: 'mp4a' },
    ])
    const media = await readMediaHeader(reader(file).read, file.length)
    expect(media).toMatchObject({ videoCodec: 'hevc', selectedAudio: 'und1', audioTracks: [{ id: 'und1', lang: 'Unknown', langIso: 'und' }] })
  })

  it('gives up — null, never a throw — on what it can’t read', async () => {
    const avi = new Uint8Array([...new TextEncoder().encode('RIFF\u0000\u0000\u0000\u0000AVI LIST'), ...new Array(64).fill(0)])
    expect(await readMediaHeader(reader(avi).read, avi.length)).toBeNull()
    const cut = matroskaFile([{ kind: 'video', codec: 'V_MPEG4/ISO/AVC' }]).slice(0, 20)
    expect(await readMediaHeader(reader(cut).read, cut.length)).toBeNull()
    expect(await readMediaHeader(() => Promise.reject(new Error('offline')), 1e9)).toBeNull()
  })
})
