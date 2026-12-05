import { describe, it, expect } from 'bun:test'
import { apkLinkFor } from './apkLinks'

describe('apkLinkFor', () => {
  it('sends the ways a TV keyboard mistypes /tvapk to the TV build', () => {
    for (const path of ['/tvapk', '/tvapk/', '/TVAPK', '/Tvapk', '/tvapk.', '/tv-apk', '/tvapk%20', '//tvapk']) {
      expect(apkLinkFor(decodeURIComponent(path))).toEndWith('/StreamVault-TV.apk')
    }
  })

  it('sends /apk variants to the newest APK', () => {
    expect(apkLinkFor('/APK/')).toEndWith('/StreamVault.apk')
    expect(apkLinkFor('/apk.')).toEndWith('/StreamVault.apk')
  })

  it('leaves every other missing page alone', () => {
    for (const path of ['/', '/tv', '/tvapks', '/title/tv/1', '/constructor', '/__proto__', '/apk/old']) {
      expect(apkLinkFor(path)).toBeNull()
    }
  })
})
