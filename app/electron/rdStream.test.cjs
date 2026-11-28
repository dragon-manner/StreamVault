'use strict'

// node --test electron/*.test.cjs
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { createRdStreams } = require('./rdStream.cjs')

const MB = 1024 * 1024
const SIZE = 400 * MB
/** 400 MB over 4000 s: 100 KB of film a second. */
const DURATION = 4000

/** A stand-in for a Real-Debrid download server: answers any range to the end of the file, as Real-Debrid does. */
function standIn() {
  const server = http.createServer((req, res) => {
    const m = /bytes=(\d+)-/.exec(req.headers.range || '')
    const start = m ? Number(m[1]) : 0
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${SIZE - 1}/${SIZE}`,
      'Content-Length': SIZE - start,
      Connection: 'close',
    })
    const block = Buffer.alloc(256 * 1024, 7)
    let pos = start
    const pump = () => {
      while (pos < SIZE) {
        const n = Math.min(block.length, SIZE - pos)
        pos += n
        if (!res.write(n === block.length ? block : block.subarray(0, n))) return res.once('drain', pump)
      }
      res.end()
    }
    res.on('close', () => (pos = SIZE))
    pump()
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}

/** The relay behind a server of its own, counting what it pulls from the stand-in. */
async function relay() {
  const counter = { bytes: 0 }
  const fetchImpl = async (url, init) => {
    const res = await fetch(url, init)
    const counted = res.body.pipeThrough(
      new TransformStream({
        transform(chunk, controller) {
          counter.bytes += chunk.byteLength
          controller.enqueue(chunk)
        },
      })
    )
    return new Response(counted, { status: res.status, headers: res.headers })
  }
  const streams = createRdStreams({ fetchImpl, allowUrl: () => true })
  const server = http.createServer((req, res) => {
    if (!streams.handle(req, res, new URL(req.url, 'http://relay'))) res.writeHead(404).end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { streams, server, counter, base: `http://127.0.0.1:${server.address().port}` }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** A player that reads the file's first bytes, then sits on the request (a paused element). */
async function startReading(url) {
  const ctrl = new AbortController()
  const res = await fetch(url, { headers: { Range: 'bytes=0-' }, signal: ctrl.signal })
  const reader = res.body.getReader()
  await reader.read()
  return () => ctrl.abort()
}

test('a file opened ahead of Play loads only its start, and all it would once played', async (t) => {
  const origin = await standIn()
  const { streams, server, counter, base } = await relay()
  t.after(() => {
    streams.shutdown()
    server.close()
    origin.close()
  })
  const { token } = streams.open({ urls: [`http://127.0.0.1:${origin.address().port}/d/ID/film.mkv`], size: SIZE, duration: DURATION, preroll: true })
  const stop = await startReading(`${base}/_rd/${token}/file`)
  t.after(stop)
  await sleep(1500)
  // 30 s of this film is 3 MB, so the 12 MB floor applies; a connection's run of chunks may finish past it
  assert.ok(counter.bytes <= 12 * MB + 16 * MB, `loaded ${(counter.bytes / MB).toFixed(1)} MB ahead of Play`)

  streams.play(token)
  await sleep(1500)
  // Played: at least the usual 64 MB ahead
  assert.ok(counter.bytes >= 64 * MB, `loaded ${(counter.bytes / MB).toFixed(1)} MB once played`)
})

test('a file opened to play at once loads ahead in full from the start', async (t) => {
  const origin = await standIn()
  const { streams, server, counter, base } = await relay()
  t.after(() => {
    streams.shutdown()
    server.close()
    origin.close()
  })
  const { token } = streams.open({ urls: [`http://127.0.0.1:${origin.address().port}/d/ID/film.mkv`], size: SIZE, duration: DURATION })
  const stop = await startReading(`${base}/_rd/${token}/file`)
  t.after(stop)
  await sleep(1500)
  assert.ok(counter.bytes >= 64 * MB, `loaded ${(counter.bytes / MB).toFixed(1)} MB`)
})
