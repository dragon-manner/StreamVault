import { describe, expect, test } from 'bun:test'
import { cleanTitle, mayStream, parseLength, plainText, playableFiles } from './archive'
import { sameFilm } from './artwork'
import { conversionsFor } from './device'
import { normalizeServerUrl, serverUrlCandidates } from './http'
import { deviceProfile, standardHeight } from './jellyfin'
import { orderConnections, playsDirectly } from './plex'
import { isHomeAddress, knownSlowKbps, lighterStream, nextStream, startingStream } from './streamChoice'
import type { LibraryStream } from './types'

const PD = 'http://creativecommons.org/licenses/publicdomain/'

describe('what may be streamed from the Internet Archive', () => {
  const sorted = ['Comedy_Films', 'feature_films', 'moviesandfilms']
  test('a public-domain film from a sorted collection, from when that is plausible', () => {
    expect(mayStream({ identifier: 'his_girl_friday', licenseurl: PD, collection: sorted }, 1940)).toBe(true)
  })
  test('not what nobody has sorted: ripped discs carry the same tag', () => {
    expect(mayStream({ identifier: 'his-girl-friday-1940-4-k-uhd-rip', licenseurl: PD, collection: ['opensource_movies'] }, 1940)).toBe(false)
    expect(mayStream({ identifier: 'x', licenseurl: PD, collection: ['feature_films_unsorted', 'feature_films'] }, 1940)).toBe(false)
    expect(mayStream({ identifier: 'x', licenseurl: PD }, 1940)).toBe(false)
  })
  test('nor one from after renewals became automatic', () => {
    expect(mayStream({ identifier: 'x', licenseurl: PD, collection: sorted }, 1974)).toBe(false)
  })
  test('never a recent film, whatever its uploader says', () => {
    expect(mayStream({ identifier: 'some_blockbuster', licenseurl: PD, collection: sorted }, 2024)).toBe(false)
    expect(mayStream({ identifier: 'some_blockbuster', licenseurl: 'http://creativecommons.org/licenses/by/4.0/' }, 2024)).toBe(false)
  })
  test('nor one without a year or a licence', () => {
    expect(mayStream({ identifier: 'x', licenseurl: PD, collection: sorted }, undefined)).toBe(false)
    expect(mayStream({ identifier: 'x', collection: sorted }, 1940)).toBe(false)
  })
  test('open movies by name', () => {
    expect(mayStream({ identifier: 'Sintel', licenseurl: 'http://creativecommons.org/licenses/by/3.0/' }, 2010)).toBe(true)
  })
})

describe('Internet Archive details', () => {
  test('lengths come as seconds or as a clock', () => {
    expect(parseLength('5504.57')).toBe(5504.57)
    expect(parseLength('91:44')).toBe(5504)
    expect(parseLength('1:31:44')).toBe(5504)
    expect(parseLength(undefined)).toBeNull()
    expect(parseLength('unknown')).toBeNull()
  })
  test('titles lose their uploader’s decoration', () => {
    expect(cleanTitle('Charlie Chaplin\'s " The Pawnshop"')).toBe('The Pawnshop')
    expect(cleanTitle('Big Buck Bunny - FULL HD 60 FPS')).toBe('Big Buck Bunny')
    expect(cleanTitle('His Girl Friday')).toBe('His Girl Friday')
  })
  test('descriptions are words, not markup', () => {
    expect(plainText('A <b>great</b> film<br />with &amp; without')).toBe('A great film\nwith & without')
    expect(plainText('<script>x</script>')).toBe('x')
  })
  test('the best picture goes first, Ogg last, extras are left out', async () => {
    const { streams, durationS } = playableFiles('film', [
      { name: 'film.ogv', size: '390213679', length: '5504.08', height: '304' },
      { name: 'film_512kb.mp4', size: '401207987', length: '5504.52', height: '240' },
      { name: 'film.mp4', size: '575274912', length: '5504.57', height: '480' },
      { name: 'trailer.mp4', size: '9000000', length: '120', height: '1080' },
      { name: 'film.mpeg', size: '3292094468', length: '5504.14', height: '480' },
      { name: 'film.mp3', size: '66117714', length: '91:44' },
    ])
    expect(streams.map((s) => s.id)).toEqual(['film.mp4', 'film_512kb.mp4', 'film.ogv'])
    expect(streams[0].kbps).toBe(836)
    expect(durationS).toBe(5504.57)
    expect(await streams[0].open()).toBe('https://archive.org/download/film/film.mp4')
  })
  test('a poster only from the same film', () => {
    expect(sameFilm({ title: 'The Stranger', year: 1946 }, { id: 1, title: 'The Stranger', release_date: '1946-07-02' } as never)).toBe(true)
    expect(sameFilm({ title: 'The Stranger', year: 1946 }, { id: 2, title: 'The Stranger', release_date: '2022-10-06' } as never)).toBe(false)
    expect(sameFilm({ title: 'Detour', year: undefined }, { id: 3, title: 'Detour', release_date: '1945-11-30' } as never)).toBe(false)
  })
})

describe('server addresses', () => {
  test('are tidied, and only ever http(s)', () => {
    expect(normalizeServerUrl(' 192.168.1.20:8096/ ')).toBe('http://192.168.1.20:8096')
    expect(normalizeServerUrl('https://media.example.com/jellyfin/')).toBe('https://media.example.com/jellyfin')
    expect(normalizeServerUrl('file:///etc/passwd')).toBeNull()
    expect(normalizeServerUrl('http://user:pass@host')).toBeNull()
    expect(normalizeServerUrl('')).toBeNull()
  })
  test('without a port, the usual one is tried', () => {
    expect(serverUrlCandidates('192.168.1.20', 8096)).toEqual(['http://192.168.1.20:8096', 'https://192.168.1.20', 'http://192.168.1.20'])
    expect(serverUrlCandidates('192.168.1.20:9000', 8096)).toEqual(['http://192.168.1.20:9000'])
    expect(serverUrlCandidates('https://media.example.com', 8096)).toEqual(['https://media.example.com'])
  })
  test('Plex: home first, its relay last', () => {
    expect(orderConnections([{ uri: 'r', relay: true }, { uri: 'away' }, { uri: 'home', local: true }])).toEqual(['home', 'away', 'r'])
  })
})

describe('which stream plays', () => {
  const stream = (id: string, kbps: number | null): LibraryStream => ({ id, label: id, kind: 'file', kbps, open: async () => id })
  const streams = [stream('original', 20_000), stream('1080p', 8000), stream('720p', 4000), stream('480p', 1500)]

  test('the original, unless the connection is known to be slow', () => {
    expect(startingStream(streams, null)?.id).toBe('original')
    expect(startingStream(streams, 6000)?.id).toBe('720p')
    expect(startingStream(streams, 500)?.id).toBe('480p')
    expect(startingStream([], null)).toBeNull()
  })
  test('the browser’s capped estimate never counts as slow', () => {
    expect(knownSlowKbps(10)).toBeNull()
    expect(knownSlowKbps(undefined)).toBeNull()
    expect(knownSlowKbps(3.5)).toBe(3500)
  })
  test('a server at home isn’t judged by the internet connection', () => {
    for (const url of ['http://192.168.1.20:8096', 'http://10.0.0.4', 'http://172.20.1.1', 'http://127.0.0.1:8096', 'http://nas:8096', 'http://media.local', 'https://192-168-1-20.abc123.plex.direct:32400']) expect(isHomeAddress(url)).toBe(true)
    for (const url of ['https://media.example.com', 'http://172.40.1.1', 'http://8.8.8.8', 'https://81-2-69-142.abc123.plex.direct:32400', 'https://10.example.com', 'nonsense']) expect(isHomeAddress(url)).toBe(false)
  })
  test('one that stalls gives way to the next lighter, down to the last', () => {
    expect(lighterStream(streams, streams[0])?.id).toBe('1080p')
    expect(lighterStream(streams, streams[1])?.id).toBe('720p')
    expect(lighterStream(streams, streams[3])).toBeNull()
    // 836 and 583 kbit/s: lighter, clearly; 836 and 800 would stall the same way
    expect(lighterStream([stream('a', 836), stream('b', 800)], stream('a', 836))).toBeNull()
  })
  test('one that won’t play gives way to one not tried', () => {
    expect(nextStream(streams, new Set(['original']))?.id).toBe('1080p')
    expect(nextStream(streams, new Set(streams.map((s) => s.id)))).toBeNull()
  })
})

describe('what a home server is asked for', () => {
  test('conversions no larger than the file, and always one', () => {
    expect(conversionsFor(20_000, 1080).map((c) => c.id)).toEqual(['1080p', '720p', '480p'])
    expect(conversionsFor(5000, 1080).map((c) => c.id)).toEqual(['720p', '480p'])
    expect(conversionsFor(900, 480).map((c) => c.id)).toEqual(['480p'])
  })
  test('Jellyfin: the file as it is, or converted down', () => {
    expect((deviceProfile(['h264']).DirectPlayProfiles as unknown[]).length).toBe(2)
    const down = deviceProfile(['h264'], conversionsFor(20_000, 1080)[1])
    expect(down.DirectPlayProfiles).toEqual([])
    expect(down.MaxStreamingBitrate).toBe(4_000_000)
  })
  test('Plex: Dolby sound or a picture this device lacks is converted', () => {
    expect(playsDirectly({ container: 'mkv', videoCodec: 'h264', audioCodec: 'aac' }, ['h264'])).toBe(true)
    expect(playsDirectly({ container: 'mkv', videoCodec: 'h264', audioCodec: 'eac3' }, ['h264'])).toBe(false)
    expect(playsDirectly({ container: 'mkv', videoCodec: 'hevc', audioCodec: 'aac' }, ['h264'])).toBe(false)
    expect(playsDirectly({ container: 'avi', videoCodec: 'h264', audioCodec: 'mp3' }, ['h264'])).toBe(false)
  })
  test('wide films are named by their standard', () => {
    expect([2160, 1600, 1080, 800, 720, 480].map(standardHeight)).toEqual(['4K', '4K', '1080p', '1080p', '720p', '480p'])
  })
})
