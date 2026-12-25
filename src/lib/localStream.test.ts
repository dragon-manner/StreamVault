import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { ConvertedFeed, ConvertedPrefetch } from './localStream'

/** A response body the test feeds chunk by chunk, counting how often it's read. */
function controlledBody() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  let pulls = 0
  const stream = new ReadableStream<Uint8Array>(
    {
      start: (c) => {
        controller = c
      },
      pull: () => {
        pulls++
      },
    },
    { highWaterMark: 0 }
  )
  return {
    stream,
    push: (...bytes: number[]) => controller.enqueue(new Uint8Array(bytes)),
    end: () => controller.close(),
    fail: (err: Error) => controller.error(err),
    get pulls() {
      return pulls
    },
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('ConvertedPrefetch', () => {
  const realFetch = globalThis.fetch
  let asked: string[]
  let signals: AbortSignal[]
  let body: ReturnType<typeof controlledBody>
  let status: number

  beforeEach(() => {
    asked = []
    signals = []
    body = controlledBody()
    status = 200
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      asked.push(String(input))
      if (init?.signal) signals.push(init.signal)
      return new Response(body.stream, { status, headers: { 'X-Start-Time': '598.417' } })
    }) as typeof fetch
  })
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('asks for the stream from the whole second it starts at, and loads only up to its limit', async () => {
    const pre = new ConvertedPrefetch('https://stream-vault.site/_rd/abc/convert', 600.9, 4)
    await tick()
    expect(asked).toEqual(['https://stream-vault.site/_rd/abc/convert?t=600'])
    expect(pre.at).toBe(600)
    body.push(1, 2)
    body.push(3, 4)
    await tick()
    expect(pre.loaded).toBe(4)
    // At its limit it stops reading: the app's ffmpeg waits with it
    const pulls = body.pulls
    body.push(5)
    await tick()
    expect(pre.loaded).toBe(4)
    expect(body.pulls).toBe(pulls)
  })

  it('hands the player what is loaded first, then the rest on the same request, with where it starts', async () => {
    const pre = new ConvertedPrefetch('https://stream-vault.site/_rd/abc/convert', 600, 2)
    body.push(1, 2)
    body.push(3)
    await tick()
    const taken = await pre.take()
    expect(taken?.startTime).toBe(598.417)
    expect(await taken?.read()).toEqual({ done: false, value: new Uint8Array([1, 2]) })
    expect(await taken?.read()).toEqual({ done: false, value: new Uint8Array([3]) })
    body.push(4)
    body.end()
    expect(await taken?.read()).toEqual({ done: false, value: new Uint8Array([4]) })
    expect((await taken?.read())?.done).toBe(true)
    // Once only
    expect(await pre.take()).toBeNull()
  })

  it('gives a read already under way to the player when it takes over mid-load', async () => {
    const pre = new ConvertedPrefetch('https://stream-vault.site/_rd/abc/convert', 0, 100)
    await tick()
    const taken = await pre.take()
    const first = taken!.read()
    body.push(9)
    expect(await first).toEqual({ done: false, value: new Uint8Array([9]) })
  })

  it('stops the app’s conversion when it’s not wanted, and has nothing to give when the app refused', async () => {
    const pre = new ConvertedPrefetch('https://stream-vault.site/_rd/abc/convert', 0, 100)
    await tick()
    pre.dispose()
    expect(signals[0].aborted).toBe(true)
    expect(await pre.take()).toBeNull()

    status = 502
    body = controlledBody()
    const refused = new ConvertedPrefetch('https://stream-vault.site/_rd/abc/convert', 0, 100)
    expect(await refused.take()).toBeNull()
  })

  it('passes a broken-off stream’s failure on after what it loaded', async () => {
    const pre = new ConvertedPrefetch('https://stream-vault.site/_rd/abc/convert', 0, 100)
    await tick()
    body.push(1)
    await tick()
    body.fail(new Error('gone'))
    await tick()
    const taken = await pre.take()
    expect(await taken?.read()).toEqual({ done: false, value: new Uint8Array([1]) })
    expect(taken!.read()).rejects.toThrow('gone')
  })
})

/**
 * Enough of a video element and MediaSource for a converted stream. As in the
 * browser, with the film's length unknown a jump made before any of it is
 * loaded goes nowhere.
 */
function fakePlayer() {
  const ranges: Array<[number, number]> = []
  let time = 0
  const video = Object.assign(new EventTarget(), {
    src: '',
    buffered: {
      get length() {
        return ranges.length
      },
      start: (i: number) => ranges[i][0],
      end: (i: number) => ranges[i][1],
    },
  }) as unknown as HTMLVideoElement
  Object.defineProperty(video, 'currentTime', {
    get: () => time,
    set: (to: number) => {
      if (ranges.length) time = to
    },
  })
  const sourceBuffer = {
    updating: false,
    timestampOffset: 0,
    abort: () => {},
    remove: () => {},
    addEventListener: () => {},
    appendBuffer: () => {
      ranges[0] = [sourceBuffer.timestampOffset, sourceBuffer.timestampOffset + 30]
    },
  }
  class FakeMediaSource {
    readyState = 'open'
    duration = NaN
    addEventListener(_type: string, listener: () => void) {
      queueMicrotask(listener)
    }
    addSourceBuffer() {
      return sourceBuffer
    }
    endOfStream() {
      this.readyState = 'ended'
    }
  }
  return { video, FakeMediaSource }
}

describe('ConvertedFeed', () => {
  const real = { fetch: globalThis.fetch, ms: globalThis.MediaSource, create: URL.createObjectURL, revoke: URL.revokeObjectURL }
  afterEach(() => {
    globalThis.fetch = real.fetch
    globalThis.MediaSource = real.ms
    URL.createObjectURL = real.create
    URL.revokeObjectURL = real.revoke
  })

  it('resumes where the viewer stopped when the film’s length is unknown', async () => {
    const { video, FakeMediaSource } = fakePlayer()
    globalThis.MediaSource = FakeMediaSource as unknown as typeof MediaSource
    URL.createObjectURL = () => 'blob:test'
    URL.revokeObjectURL = () => {}
    // The app starts at the keyframe just before what was asked for
    globalThis.fetch = (async () =>
      new Response(new Uint8Array([1, 2, 3]), { headers: { 'X-Start-Time': '1798.5' } })) as unknown as typeof fetch

    const feed = new ConvertedFeed(video, { url: 'https://stream-vault.site/sv/rd/abc', duration: 0, videoCodec: 'h264', onFatal: () => {} })
    await feed.start(1800)
    expect(video.currentTime).toBe(1800)
    feed.destroy()
  })
})
