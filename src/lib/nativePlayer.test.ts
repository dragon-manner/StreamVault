import { afterEach, describe, expect, it } from 'bun:test'
import { appConvertsAudio, setLocalStreamProvider } from './localStream'
import { setNativePlayer, toWebVtt } from './nativePlayer'
import { detectBrowserVideoSupport, rankReleasesForPlayback } from './releasePlayback'
import type { DebridRelease } from './debridApi'

describe('toWebVtt', () => {
  const track = {
    longest: 3,
    cues: [
      { start: 1.5, end: 3, top: false, lines: [[{ text: 'Hello <there>', italic: false }], [{ text: 'friend', italic: true }]] },
      { start: 3661.25, end: 3662, top: true, lines: [[{ text: 'SIGN', italic: false }]] },
    ],
  }

  it('writes cues as WebVTT, italics kept and markup escaped', () => {
    expect(toWebVtt(track)).toBe(
      'WEBVTT\n\n00:00:01.500 --> 00:00:03.000\nHello &lt;there&gt;\n<i>friend</i>\n\n01:01:01.250 --> 01:01:02.000 line:10%\nSIGN\n'
    )
  })

  it('shifts every cue by the delay, dropping any that would end before the start', () => {
    const vtt = toWebVtt(track, -3)
    expect(vtt).not.toContain('Hello')
    expect(vtt).toContain('01:00:58.250 --> 01:00:59.000')
  })
})

describe('where Android’s own player plays', () => {
  afterEach(() => {
    setNativePlayer(null)
    setLocalStreamProvider(null)
  })
  const play = async () => ({ positionS: 0, durationS: 0, ended: false })

  it('takes the device’s decoders for the pictures it can play, not the web view’s', () => {
    setNativePlayer({ play, support: { hevc: true, av1: false } })
    expect(detectBrowserVideoSupport()).toEqual({ hevc: true, av1: false })
  })

  it('plays every sound itself, so Dolby/DTS and a second language count against no release', () => {
    expect(appConvertsAudio()).toBe(false)
    setNativePlayer({ play, support: { hevc: true, av1: false } })
    expect(appConvertsAudio()).toBe(true)
    const release = (name: string, seeders: string): DebridRelease =>
      ({ name, info_hash: name, size: '2000000000', seeders, num_files: '1', cached: true }) as DebridRelease
    const ranked = rankReleasesForPlayback(
      [release('Film.2020.1080p.WEB.H264.AAC', '10'), release('Film.2020.1080p.WEB-DL.DDP5.1.x265', '900')],
      detectBrowserVideoSupport(),
      { appConvertsAudio: appConvertsAudio() }
    )
    expect(ranked[0].name).toBe('Film.2020.1080p.WEB-DL.DDP5.1.x265')
  })
})
