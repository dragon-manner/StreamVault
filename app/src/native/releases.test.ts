import { describe, expect, it } from 'bun:test'
import { compareVersions, newestRelease, type GithubRelease } from './releases'

const release = (tag: string, over: Partial<GithubRelease> = {}): GithubRelease => {
  const version = tag.replace(/^\D+/, '')
  const files = tag.startsWith('tv-v') ? [`StreamVault-${version}.apk`] : [`StreamVault-${version}.apk`, `StreamVault-${version}.AppImage`, `StreamVault-Setup-${version}.exe`]
  return {
    tag_name: tag,
    body: null,
    draft: false,
    prerelease: tag.startsWith('tv-v'),
    published_at: '2026-12-27T21:14:44Z',
    html_url: `https://github.test/${tag}`,
    assets: files.map((name) => ({ name, browser_download_url: `https://github.test/${tag}/${name}`, size: 1, digest: `sha256:${'a'.repeat(64)}` })),
    ...over,
  }
}

const phone = { tv: false, file: '.apk' }
const tv = { tv: true, file: '.apk' }

describe('compareVersions', () => {
  it('goes by number, not by letter', () => {
    expect(compareVersions('1.0.10', '1.0.9')).toBeGreaterThan(0)
    expect(compareVersions('4.0.127', '4.0.131')).toBeLessThan(0)
    expect(compareVersions('4.0', '4.0.0')).toBe(0)
  })
})

describe('newestRelease', () => {
  it("offers the newest version, in this device's file, with its checksum", () => {
    const releases = [release('app-v4.0.99'), release('app-v4.0.131'), release('app-v3.0.200')]
    expect(newestRelease(releases, phone)).toMatchObject({
      version: '4.0.131',
      assetUrl: 'https://github.test/app-v4.0.131/StreamVault-4.0.131.apk',
      assetSha256: 'a'.repeat(64),
    })
    expect(newestRelease(releases, { tv: false, file: '.exe' })?.assetUrl).toEndWith('/StreamVault-Setup-4.0.131.exe')
    expect(newestRelease(releases, { tv: false, file: '.AppImage' })?.assetUrl).toEndWith('.AppImage')
  })

  it('offers a TV-only build to TVs alone', () => {
    const releases = [release('tv-v4.0.140'), release('app-v4.0.131')]
    expect(newestRelease(releases, tv)?.version).toBe('4.0.140')
    expect(newestRelease(releases, phone)?.version).toBe('4.0.131')
  })

  it('gives a TV the full release once that is newer', () => {
    expect(newestRelease([release('tv-v2.0.92'), release('app-v4.0.131')], tv)?.version).toBe('4.0.131')
  })

  it('leaves drafts, pre-releases and other tags alone', () => {
    const releases = [release('app-v9.0.0', { draft: true }), release('app-v8.0.0', { prerelease: true }), release('v7.0.0'), release('tv-v6.0.0', { draft: true })]
    expect(newestRelease(releases, tv)).toBeNull()
  })

  it('still names the version when the file is missing or unhashed', () => {
    expect(newestRelease([release('app-v4.0.131', { assets: [] })], phone)).toMatchObject({ version: '4.0.131', assetUrl: null, assetSize: null })
    const unhashed = release('app-v4.0.131')
    unhashed.assets[0].digest = null
    expect(newestRelease([unhashed], phone)?.assetSha256).toBeUndefined()
  })
})
