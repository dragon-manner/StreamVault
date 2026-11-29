/**
 * Premium plays through the app's own server, not straight from Real-Debrid
 * (src/lib/localStream.ts says why): the Electron shell on Linux
 * (electron/rdStream.cjs), SvNative's RdStreamServer on Android. Registered
 * once at startup; the website never registers, so it plays as before.
 */

import { setLocalStreamProvider, type LocalStreamMedia, type LocalStreamProvider, type LocalStreamRequest } from '@/lib/localStream'
import { SvNative, desktop, isAndroid, type OpenedStream } from './platform'

interface Shell {
  caps(): Promise<{ canConvert: boolean }>
  open(request: LocalStreamRequest): Promise<OpenedStream>
  play(token: string): Promise<void>
  /** Only where the shell can be told a file's tracks after opening it (Linux): then a start needn't wait for Real-Debrid's media info. */
  configure?(token: string, media: LocalStreamMedia): Promise<void>
  close(token: string): Promise<void>
}

function shell(): Shell | null {
  const bridge = desktop
  if (bridge?.rdCaps && bridge.rdOpen && bridge.rdClose) {
    const { rdCaps, rdOpen, rdPlay, rdConfigure, rdClose } = bridge
    return {
      caps: () => rdCaps(),
      open: (request) => rdOpen(request),
      play: (token) => rdPlay?.(token) ?? Promise.resolve(),
      ...(rdConfigure ? { configure: (token: string, media: LocalStreamMedia) => rdConfigure(token, media) } : {}),
      close: (token) => rdClose(token),
    }
  }
  if (isAndroid) {
    return {
      caps: () => SvNative.rdCaps(),
      open: (request) => SvNative.rdOpen(request),
      play: (token) => SvNative.rdPlay?.({ token }) ?? Promise.resolve(),
      configure: (token: string, media: LocalStreamMedia) => SvNative.rdConfigure?.({ token, ...media }) ?? Promise.resolve(),
      close: (token) => SvNative.rdClose({ token }),
    }
  }
  return null
}

export function registerPremiumStreams(): void {
  const native = shell()
  if (!native) return
  let canConvert = false
  const configure = native.configure
  const provider: LocalStreamProvider = {
    get canConvert() {
      return canConvert
    },
    canConfigure: !!configure,
    async open(request) {
      const opened = await native.open(request)
      return {
        fileUrl: opened.fileUrl,
        convertUrl: opened.convertUrl,
        play: () => void native.play(opened.token).catch(() => {}),
        ...(configure ? { configure: (media: LocalStreamMedia) => void configure(opened.token, media).catch(() => {}) } : {}),
        close: () => void native.close(opened.token).catch(() => {}),
      }
    },
  }
  setLocalStreamProvider(provider)
  native
    .caps()
    .then((caps) => {
      canConvert = !!caps.canConvert
    })
    .catch(() => {
      // An older shell: the file still plays, from Real-Debrid
      setLocalStreamProvider(null)
    })
}
