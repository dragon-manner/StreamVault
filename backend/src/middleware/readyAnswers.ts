import zlib from 'node:zlib'
import { promisify } from 'node:util'
import { LRUCache } from 'lru-cache'
import type { NextFunction, Request, RequestHandler, Response } from 'express'

/**
 * Public answers, kept ready to send.
 *
 * A title's details are ~140 KB of JSON, the same for everybody, and each
 * viewer had them written out and compressed anew, on the one core there is.
 * Here an answer is made once, compressed once, and sent from memory to everyone else
 * for as long as its own Cache-Control lets a browser keep it (MAX_AGE_S at
 * most). Whoever asks while it's being made waits for that one.
 *
 * Only for routes that answer everybody alike: nothing about who is asking may
 * change what they say. An answer that isn't `public` with an age is never kept,
 * so errors and "no-store" ones are made afresh each time.
 */

const brotli = promisify(zlib.brotliCompress)
const unbrotli = promisify(zlib.brotliDecompress)

/** Lists and details behind these are themselves kept for up to two hours: this adds little to that. */
const MAX_AGE_S = 30 * 60
const MAX_BYTES = Number(process.env.READY_ANSWERS_MB || 32) * 1024 * 1024
/** Someone else's making of the answer isn't waited for longer than this. */
const WAIT_MS = 10_000

interface Ready {
  body: Buffer
  type: string
  cacheControl: string
  etag: string
}

const ready = new LRUCache<string, Ready>({ maxSize: MAX_BYTES, sizeCalculation: (r, key) => r.body.length + key.length + 300 })
const making = new Map<string, Promise<void>>()

/** An empty list is as likely TMDB or an indexer not answering as there being nothing: not everybody's answer for long. */
const EMPTY_AGE_S = 20
const isEmptyList = (body: string): boolean => body.length < 200 && /^\[\]$|"(results|data|rows|items)":\[\]/.test(body)

/** How long an answer may be kept, by its own Cache-Control, in seconds; 0 when it may not. */
export function keptFor(cacheControl: unknown, body = ''): number {
  if (typeof cacheControl !== 'string' || !/\bpublic\b/.test(cacheControl) || /\bno-(store|cache)\b/.test(cacheControl)) return 0
  const age = Number(/\bmax-age=(\d+)/.exec(cacheControl)?.[1] ?? 0)
  return Math.min(age, isEmptyList(body) ? EMPTY_AGE_S : MAX_AGE_S)
}

async function send(req: Request, res: Response, { body, type, cacheControl, etag }: Ready): Promise<void> {
  res.set({ 'Content-Type': type, 'Cache-Control': cacheControl, ETag: etag })
  res.vary('Accept-Encoding')
  if (req.fresh) {
    res.status(304).end()
    return
  }
  if (req.acceptsEncodings('br')) {
    res.set({ 'Content-Encoding': 'br', 'Content-Length': String(body.length) })
    res.end(body)
    return
  }
  // Hardly anyone: the compression middleware does what this client can take
  res.end(await unbrotli(body))
}

export const readyAnswers: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  if (req.method !== 'GET') return next()
  const key = req.originalUrl
  void answer().catch(next)

  async function answer(): Promise<void> {
    const kept = ready.get(key)
    if (kept) return send(req, res, kept)

    const already = making.get(key)
    if (already) {
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([already, new Promise<void>((resolve) => (timer = setTimeout(resolve, WAIT_MS)))])
      clearTimeout(timer)
      const made = ready.get(key)
      if (made) return send(req, res, made)
      return next()
    }

    let done = () => {}
    making.set(key, new Promise<void>((resolve) => (done = resolve)))
    const finish = () => {
      making.delete(key)
      done()
    }
    // Whatever way it ends (an error, a viewer who left), nobody is left waiting for it
    res.once('close', finish)

    const plain = res.send.bind(res)
    res.send = (body?: unknown) => {
      const cacheControl = res.getHeader('Cache-Control')
      const ttl = res.statusCode === 200 && typeof body === 'string' ? keptFor(cacheControl, body) * 1000 : 0
      if (!ttl) return plain(body)
      const text = body as string
      brotli(text, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: text.length } })
        .then((compressed) => {
          const answered: Ready = {
            body: compressed,
            type: String(res.getHeader('Content-Type') ?? 'application/json; charset=utf-8'),
            cacheControl: String(cacheControl),
            etag: `W/"${Bun.hash(text).toString(36)}"`,
          }
          ready.set(key, answered, { ttl })
          finish()
          return send(req, res, answered)
        })
        .catch(() => {
          finish()
          if (!res.headersSent) plain(text)
        })
      return res
    }
    next()
  }
}

/** Tests only. */
export function forgetReadyAnswers(): void {
  ready.clear()
  making.clear()
}
