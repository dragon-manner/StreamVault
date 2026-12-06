/**
 * Real-Debrid files, played through the app instead of straight from
 * Real-Debrid — the reason the app plays Premium better than the website.
 *
 * Two things a web page can't do (Real-Debrid's download servers send no
 * CORS headers, so a page can't read a file's bytes, only hand its address
 * to a <video>):
 *
 *   1. Relay (`/_rd/<token>/file`): the file, served to the window with
 *      range requests from memory, loaded minutes ahead by up to four
 *      connections at once. A <video> on Real-Debrid's own link keeps ~10 s
 *      loaded and stalls whenever a Real-Debrid server goes quiet (a slow
 *      answer on a new connection, a connection that sits for 15-25 s);
 *      here a connection that goes quiet is dropped and its stretch asked
 *      for again, while the film plays from what's already loaded.
 *
 *   2. Convert (`/_rd/<token>/convert?t=<seconds>`): the file with its
 *      Dolby/DTS audio turned into AAC by ffmpeg and the video copied as it
 *      is — no browser decodes Dolby audio, and Real-Debrid's own
 *      conversion re-encodes the whole film, live, in Amsterdam (slow, and
 *      it stutters). Audio costs next to nothing to convert; a jump far
 *      away starts ffmpeg again from there (`t`), reading from the relay.
 *
 * Only Real-Debrid download links are relayed (allowUrl), each behind a
 * random token, and only while the player holds it open.
 *
 * Used by main.cjs; plain Node (fetch, http, child_process) so it can be
 * tested without Electron.
 */

'use strict'

const http = require('node:http')
const crypto = require('node:crypto')
const { spawn, spawnSync } = require('node:child_process')

const MB = 1024 * 1024
/** The unit the file is loaded, kept and handed to readers in — small, so the player sees bytes arrive steadily. */
const CHUNK = 1 * MB
/** One connection loads at most this many chunks in a row before handing over. */
const RUN_CHUNKS = 16
/**
 * Until the film has this much loaded ahead, a single connection: at the
 * start every extra one shares the line with the first frame, and the
 * browser holds autoplay back while the bytes it gets arrive slower than
 * the film plays.
 */
const SOLO_UNTIL = 16 * MB
/** Connections loading at once. */
const WORKERS = 4
/** Memory the loaded file may take, all files together. */
const BUDGET = 512 * MB
/** Kept behind the playhead, for a jump back. */
const BEHIND = 48 * MB
/** Loaded ahead of the playhead: this many seconds of the film, within these bounds. */
const AHEAD_S = 300
const AHEAD_MIN = 64 * MB
const AHEAD_MAX = BUDGET - BEHIND - 32 * MB
/**
 * A file opened ahead of Play (src/lib/premiumPreroll.ts — the viewer is on
 * the title's page) loads only its start: enough for Play to begin from
 * memory, not minutes of a film that may never be watched. Play lifts it
 * (`play`).
 */
const PREROLL_AHEAD_S = 30
const PREROLL_AHEAD_MIN = 12 * MB
const PREROLL_AHEAD_MAX = 48 * MB
/**
 * The end of the file, loaded as soon as it's opened, alongside the start: a
 * Matroska file's index (Cues, Tags) and many an MP4's `moov` are there, and
 * whatever opens the file — the <video>, or ffmpeg jumping to a resume point —
 * reads it before the first frame. Asked for only then, it's one more wait
 * for Real-Debrid's first byte (~1 s from India, measured 2026-11-28).
 */
const TAIL_BYTES = 2 * MB
/**
 * The file's start (its header, and what ffmpeg reads to learn the tracks)
 * and its end (TAIL_BYTES: the index) are kept for as long as the file is
 * open, wherever the film is. Every restart of the conversion (a jump) reads
 * both again before the spot jumped to: let go as the film moved on, they
 * were two more waits on Real-Debrid per jump (measured 2026-12-07: 2.3 s of
 * a 3.5 s restart). ffmpeg reads up to 5 MB from just after the header to
 * learn the tracks (its default probe size) before it jumps.
 */
const HEAD_BYTES = 6 * MB
/** A chunk still loading is passed on to waiting readers every this many new bytes (ffmpeg and the <video> start on the first ones). */
const PASS_ON = 32 * 1024
/** A connection with no first byte by now, or no byte for this long once going, is dropped and asked again. */
const FIRST_BYTE_MS = 8000
const QUIET_MS = 4000
/**
 * A reader waiting this long on a chunk whose connection hasn't sent a byte
 * yet: that connection is replaced. Real-Debrid's servers now and then sit on
 * a new connection for 10-25 s while the next one answers at once.
 */
const REPLACE_MS = 2500
/** A link failing this many times in a row gives way to the next one (the link as Real-Debrid gave it). */
const MAX_URL_FAILURES = 3
/**
 * Refusals in a row (403, 404, ... — the link is dead), across links, before
 * readers are told the file can't be loaded. A connection that fails
 * (offline, a dropped connection) is only ever asked again, after a wait:
 * the player decides when to give up on a file that isn't arriving.
 */
const MAX_REFUSALS = 6
/**
 * Nobody has read from the relay for this long (the player moved on to
 * Real-Debrid's own link, or closed): it stops loading ahead. A paused film
 * keeps its request open, so pausing doesn't count.
 */
const IDLE_STOP_MS = 30_000
/** The wait before asking again after failures in a row: 0.25 s, doubling, up to 4 s. */
const retryDelay = (failures) => Math.min(4000, 250 * 2 ** Math.min(Math.max(failures - 1, 0), 4))

/** Whether `url` may be relayed: a Real-Debrid download link. */
function isRealDebridDownload(url) {
  try {
    const { protocol, hostname, pathname } = new URL(url)
    return protocol === 'https:' && hostname.endsWith('.download.real-debrid.com') && pathname.startsWith('/d/')
  } catch {
    return false
  }
}

/** The first ffmpeg of `candidates` that runs, or null. */
function findFfmpeg(candidates) {
  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      const probe = spawnSync(candidate, ['-hide_banner', '-version'], { timeout: 4000, stdio: 'ignore' })
      if (probe.status === 0) return candidate
    } catch {
      // not there, or not runnable
    }
  }
  return null
}

/** The converted stream is read by the page with fetch; on Android the page and the server are different origins. */
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'X-Start-Time' }

/** One file being relayed. */
class RelayFile {
  constructor({ urls, size, duration, fetchImpl, log, pool, debug, preroll = false }) {
    this.debug = debug || (() => {})
    /** Opened ahead of Play: only the start is loaded until `play` (see PREROLL_AHEAD_S). */
    this.prerolling = !!preroll
    this.urls = urls
    this.urlIndex = 0
    this.urlFailures = 0
    this.failures = 0
    this.refusals = 0
    /** No new connection before this (Date.now()) after failures. */
    this.retryAt = 0
    this.size = size > 0 ? size : 0
    this.duration = duration > 0 ? duration : 0
    this.fetchImpl = fetchImpl
    this.log = log
    this.pool = pool
    /** index -> Buffer, complete chunks only */
    this.chunks = new Map()
    /** index -> the connection loading it */
    this.claimed = new Map()
    /** index -> [{ resolve, reject, since }] */
    this.waiters = new Map()
    /** Open range requests: { pos, end, delivered, lastReadAt } */
    this.readers = new Set()
    this.runs = new Set()
    this.closed = false
    this.broken = null
    this.lastPrimaryPos = 0
    this.lastReaderAt = Date.now()
    this.replaceTimer = setInterval(() => this.replaceSlow(), 500)
  }

  get chunkCount() {
    return Math.ceil(this.size / CHUNK)
  }

  /** Bytes per second the film plays at, when that can be told. */
  get bytesPerSecond() {
    return this.size && this.duration ? this.size / this.duration : 0
  }

  get aheadBytes() {
    const bps = this.bytesPerSecond
    if (this.prerolling) return Math.min(PREROLL_AHEAD_MAX, Math.max(PREROLL_AHEAD_MIN, bps ? bps * PREROLL_AHEAD_S : PREROLL_AHEAD_MIN))
    return Math.min(AHEAD_MAX, Math.max(AHEAD_MIN, bps ? bps * AHEAD_S : AHEAD_MIN))
  }

  /**
   * Load the file's end now (TAIL_BYTES), a connection per chunk, the last
   * one first: what's read first there (a Matroska file's Cues, an MP4's
   * moov) is usually in the last few hundred KB, and over one connection it
   * came last — 2-4 s after the rest (Joker, 2026-12-07).
   */
  loadTail() {
    if (this.closed || !this.size || this.chunkCount < 4) return
    const first = Math.floor(Math.max(0, this.size - TAIL_BYTES) / CHUNK)
    for (let i = this.chunkCount - 1; i >= first; i--) {
      if (this.chunks.has(i) || this.carrierOf(i)) continue
      // Urgent: the window's prefetching leaves it be, as for a chunk a reader waits on
      this.startRun(i, { urgent: true, last: i })
    }
  }

  /** Play was pressed: load ahead as far as for any film. */
  play() {
    if (!this.prerolling) return
    this.prerolling = false
    this.schedule()
  }

  url() {
    return this.urls[Math.min(this.urlIndex, this.urls.length - 1)]
  }

  /** Learn the file's size from Real-Debrid when the player didn't know it. */
  async ensureSize() {
    if (this.size) return
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), FIRST_BYTE_MS * 2)
    try {
      const res = await this.fetchImpl(this.url(), { headers: { Range: 'bytes=0-' }, signal: ctrl.signal })
      const total = /\/(\d+)\s*$/.exec(res.headers.get('content-range') || '')
      this.size = total ? Number(total[1]) : Number(res.headers.get('content-length')) || 0
    } finally {
      clearTimeout(timer)
      ctrl.abort()
    }
    if (!this.size) throw new Error('Real-Debrid did not say how big the file is')
  }

  /** The reader the prefetching follows: the one that has read the most lately (the film, or ffmpeg). */
  primary() {
    let best = null
    for (const r of this.readers) {
      if (!best || r.delivered > best.delivered || (r.delivered === best.delivered && r.lastReadAt > best.lastReadAt)) best = r
    }
    return best
  }

  /** A complete chunk, loading it first when needed. */
  get(index) {
    return this.read(index, 0, { whole: true }).then(({ buf }) => buf)
  }

  /**
   * Chunk `index` past byte `offset` of it: the whole chunk once it's in,
   * before that what its connection has brought so far — `available` bytes
   * of `buf` are good (PASS_ON at a time). Loads it first when needed.
   */
  read(index, offset, { whole = false } = {}) {
    if (this.broken) return Promise.reject(this.broken)
    const have = this.chunks.get(index)
    if (have) return Promise.resolve({ buf: have, available: have.length })
    const carrier = this.carrierOf(index)
    if (!whole && carrier && !carrier.preempted && carrier.fillIndex === index && carrier.filled > offset) {
      return Promise.resolve({ buf: carrier.fillBuf, available: carrier.filled })
    }
    return new Promise((resolve, reject) => {
      const list = this.waiters.get(index) || []
      list.push({ resolve, reject, since: Date.now(), offset: whole ? Infinity : offset })
      this.waiters.set(index, list)
      this.schedule()
    })
  }

  /** Chunk `index` has `filled` bytes in so far: readers waiting on fewer get them now. */
  passOn(index, buf, filled) {
    const list = this.waiters.get(index)
    if (!list) return
    const keep = []
    for (const w of list) {
      if (w.offset < filled) w.resolve({ buf, available: filled })
      else keep.push(w)
    }
    if (keep.length) this.waiters.set(index, keep)
    else this.waiters.delete(index)
  }

  /** Chunks kept while the file is open, wherever the film is: its start and its end (HEAD_BYTES, TAIL_BYTES). */
  isPinned(index) {
    if (!this.size) return false
    return index < Math.ceil(HEAD_BYTES / CHUNK) || index >= Math.floor(Math.max(0, this.size - TAIL_BYTES) / CHUNK)
  }

  /** Bytes loaded in a row from `pos` on. */
  contiguousAhead(pos) {
    let i = Math.floor(pos / CHUNK)
    let bytes = 0
    while (i < this.chunkCount && this.chunks.has(i)) bytes += this.chunkLength(i++)
    return Math.max(0, bytes - (pos % CHUNK))
  }

  /** The connection bringing chunk `i`, if one is. */
  carrierOf(i) {
    const owner = this.claimed.get(i)
    return owner && this.runs.has(owner) ? owner : null
  }

  /** Drop a connection on purpose (not a failure): its unloaded chunks go back to be asked for. */
  preempt(run) {
    run.preempted = true
    run.ctrl.abort()
  }

  /**
   * Decide which connections to open:
   *
   *   1. A chunk a reader is waiting on gets a connection of its own at
   *      once — the film starting, the index at the end of the file, a jump,
   *      a seek-bar preview. A prefetch that holds it but is still far from
   *      it is dropped rather than waited for.
   *   2. Ahead of the film (the reader that reads the most): one connection
   *      until there's a cushion, more as it grows — at the start every
   *      connection would share the line with the first frame.
   *   3. Prefetches the film has left behind (a jump) are dropped.
   */
  schedule() {
    if (this.closed || this.broken || !this.size) return
    if (Date.now() < this.retryAt) {
      if (!this.retryTimer) {
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null
          this.schedule()
        }, this.retryAt - Date.now())
      }
      return
    }
    const primary = this.primary()
    if (primary) this.lastPrimaryPos = primary.pos
    const pos = this.lastPrimaryPos
    const from = Math.floor(pos / CHUNK)
    const to = Math.min(this.chunkCount - 1, Math.floor((pos + this.aheadBytes) / CHUNK))

    for (const run of this.runs) {
      if (!run.urgent && !run.preempted && (run.next < from - 1 || run.next > to + RUN_CHUNKS)) this.preempt(run)
    }

    for (const i of [...this.waiters.keys()].sort((a, b) => a - b)) {
      if (this.chunks.has(i)) continue
      const carrier = this.carrierOf(i)
      if (carrier && !carrier.preempted && i - carrier.next <= 1) continue
      if (carrier && carrier.urgent && !carrier.preempted) continue
      if (carrier) this.preempt(carrier)
      if ([...this.runs].filter((r) => r.urgent && !r.preempted).length >= 3) break
      this.startRun(i, { urgent: true })
    }

    if (this.readers.size === 0 && Date.now() - this.lastReaderAt > IDLE_STOP_MS) return
    const cushion = this.contiguousAhead(pos)
    const live = [...this.runs].filter((r) => !r.preempted)
    const urgentNow = live.filter((r) => r.urgent).length
    // Short of a cushion, the one connection may as well be an urgent one already loading the film.
    const allowed = cushion < SOLO_UNTIL ? Math.max(0, 1 - urgentNow) : cushion < 64 * MB ? 2 : WORKERS
    let prefetching = live.filter((r) => !r.urgent).length
    for (let i = from; i <= to && prefetching < allowed; i++) {
      if (this.chunks.has(i) || this.carrierOf(i)) continue
      if (!this.pool.reserve(CHUNK * RUN_CHUNKS, this)) break
      // Ahead of Play, not a chunk past the window: the viewer may never press it
      this.startRun(i, { last: this.prerolling ? to : Infinity })
      prefetching++
    }
  }

  /** Load chunks from `first` on over one connection, until one that's already loaded or being loaded, RUN_CHUNKS of them, or chunk `last`. */
  startRun(first, { urgent = false, last = Infinity } = {}) {
    const indices = []
    for (let i = first; i < this.chunkCount && indices.length < RUN_CHUNKS && (i === first || i <= last); i++) {
      if (i !== first && (this.chunks.has(i) || this.carrierOf(i))) break
      indices.push(i)
    }
    const run = { indices, next: first, ctrl: new AbortController(), gotBytes: false, urgent, preempted: false, startedAt: Date.now() }
    this.debug(`run ${first}-${indices[indices.length - 1]}${urgent ? ' urgent' : ''}`)
    for (const i of indices) this.claimed.set(i, run)
    this.runs.add(run)
    this.load(run)
      .then(() => {
        this.failures = 0
        this.refusals = 0
        this.urlFailures = 0
      })
      .catch((err) => {
        if (this.closed || run.preempted) return
        this.failures++
        this.urlFailures++
        if (err && err.refused) this.refusals++
        this.retryAt = Date.now() + retryDelay(this.failures)
        this.log(`Relay: ${err && err.message ? err.message : err} (chunk ${run.next}, failure ${this.failures})`)
        if (this.urlFailures >= MAX_URL_FAILURES && this.urlIndex < this.urls.length - 1) {
          this.urlIndex++
          this.urlFailures = 0
          this.log('Relay: switching to the next link')
        }
        if (this.refusals >= MAX_REFUSALS) this.fail(new Error('Real-Debrid refuses to send this file'))
      })
      .finally(() => {
        this.runs.delete(run)
        for (const i of run.indices) if (this.claimed.get(i) === run) this.claimed.delete(i)
        this.evict()
        this.schedule()
      })
  }

  async load(run) {
    const start = run.indices[0] * CHUNK
    const last = run.indices[run.indices.length - 1]
    const end = Math.min(this.size, (last + 1) * CHUNK) // exclusive
    let timer = setTimeout(() => run.ctrl.abort(), FIRST_BYTE_MS)
    const quiet = () => {
      clearTimeout(timer)
      timer = setTimeout(() => run.ctrl.abort(), QUIET_MS)
    }
    try {
      // Real-Debrid sends to the end of the file whatever the range says; we stop reading at `end`.
      const res = await this.fetchImpl(this.url(), { headers: { Range: `bytes=${start}-${end - 1}` }, signal: run.ctrl.signal })
      if (res.status !== 206 && !(res.status === 200 && start === 0)) {
        const err = new Error(`Real-Debrid answered ${res.status}`)
        err.refused = res.status >= 400 && res.status < 500 && res.status !== 429
        throw err
      }
      const reader = res.body.getReader()
      let pos = start
      let index = run.indices[0]
      let buf = Buffer.allocUnsafe(this.chunkLength(index))
      let filled = 0
      let told = 0
      // What's in so far of the chunk being filled, for readers that can't wait for all of it (see `read`)
      run.fillIndex = index
      run.fillBuf = buf
      run.filled = 0
      quiet()
      while (pos < end) {
        const { done, value } = await reader.read()
        if (done) throw new Error('Real-Debrid closed the connection early')
        if (!run.gotBytes) this.debug(`first bytes for run ${run.indices[0]}`)
        run.gotBytes = true
        quiet()
        let offset = 0
        while (offset < value.length && pos < end) {
          const take = Math.min(value.length - offset, buf.length - filled)
          buf.set(value.subarray(offset, offset + take), filled)
          filled += take
          offset += take
          pos += take
          run.filled = filled
          if (filled === buf.length) {
            this.store(index, buf)
            index++
            run.next = index
            told = 0
            if (pos < end) {
              buf = Buffer.allocUnsafe(this.chunkLength(index))
              filled = 0
              run.fillIndex = index
              run.fillBuf = buf
              run.filled = 0
            } else {
              run.fillIndex = -1
            }
          }
        }
        if (filled - told >= PASS_ON && run.fillIndex === index) {
          told = filled
          this.passOn(index, buf, filled)
        }
        if (this.closed) break
      }
      reader.cancel().catch(() => {})
    } finally {
      run.fillIndex = -1
      clearTimeout(timer)
      run.ctrl.abort()
    }
  }

  chunkLength(index) {
    return Math.min(CHUNK, this.size - index * CHUNK)
  }

  store(index, buf) {
    if (!this.chunks.has(index)) {
      this.chunks.set(index, buf)
      this.pool.add(buf.length)
    }
    const list = this.waiters.get(index)
    if (list) {
      this.waiters.delete(index)
      const whole = this.chunks.get(index)
      for (const w of list) w.resolve({ buf: whole, available: whole.length })
    }
  }

  /** Replace the connection a waiting reader depends on when it hasn't sent a byte yet (see REPLACE_MS). */
  replaceSlow() {
    if (this.closed || this.broken) return
    const now = Date.now()
    for (const [index, list] of this.waiters) {
      if (!list.length || now - list[0].since < REPLACE_MS) continue
      const carrier = this.carrierOf(index)
      if (!carrier || carrier.gotBytes || carrier.preempted || now - carrier.startedAt < REPLACE_MS) continue
      this.debug(`replacing the silent connection for chunk ${index}`)
      this.preempt(carrier)
      this.startRun(index, { urgent: true })
    }
  }

  /**
   * Over budget: let go of what's furthest behind the film first, then what's
   * furthest ahead of what it needs, then — only well over budget — from the
   * far end of that. Never a chunk a reader is on.
   */
  evict() {
    if (!this.pool.over()) return
    const pos = this.lastPrimaryPos
    const keepFrom = Math.floor(Math.max(0, pos - BEHIND) / CHUNK)
    const keepTo = Math.floor((pos + this.aheadBytes) / CHUNK)
    const busy = new Set([...this.readers].map((r) => Math.floor(r.pos / CHUNK)))
    const rank = (i) => (i < keepFrom ? 2e9 + (keepFrom - i) : i > keepTo ? 1e9 + (i - keepTo) : i - keepFrom)
    const order = [...this.chunks.keys()].filter((i) => !busy.has(i) && !this.isPinned(i)).sort((a, b) => rank(b) - rank(a))
    for (const i of order) {
      if (!this.pool.over()) break
      if (rank(i) < 1e9 && this.pool.used() <= this.pool.budget * 1.1) break
      this.pool.remove(this.chunks.get(i).length)
      this.chunks.delete(i)
    }
  }

  fail(err) {
    this.broken = err
    for (const list of this.waiters.values()) for (const w of list) w.reject(err)
    this.waiters.clear()
  }

  /** Answer a range request from the relay. */
  async serve(req, res) {
    try {
      await this.ensureSize()
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'text/plain' }).end(String(err && err.message))
      return
    }
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '')
    let start = 0
    let end = this.size - 1
    if (m) {
      if (m[1]) start = Number(m[1])
      if (m[2]) end = Math.min(Number(m[2]), this.size - 1)
      if (!m[1] && m[2]) {
        start = Math.max(0, this.size - Number(m[2]))
        end = this.size - 1
      }
    }
    if (start >= this.size || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${this.size}` }).end()
      return
    }
    res.writeHead(m ? 206 : 200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': end - start + 1,
      ...(m ? { 'Content-Range': `bytes ${start}-${end}/${this.size}` } : {}),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      ...CORS,
    })
    if (req.method === 'HEAD') return res.end()
    const reader = { pos: start, end, delivered: 0, lastReadAt: Date.now() }
    this.debug(`request bytes=${start}-${m && m[2] ? end : ''} (chunk ${Math.floor(start / CHUNK)})`)
    let gone = false
    res.on('close', () => {
      gone = true
      this.readers.delete(reader)
      this.lastReaderAt = Date.now()
    })
    this.readers.add(reader)
    let pos = start
    try {
      while (pos <= end && !gone && !this.closed) {
        const index = Math.floor(pos / CHUNK)
        reader.pos = pos
        const { buf, available } = await this.read(index, pos - index * CHUNK)
        if (gone) break
        const slice = buf.subarray(pos - index * CHUNK, Math.min(available, end - index * CHUNK + 1))
        pos += slice.length
        reader.pos = pos
        reader.delivered += slice.length
        reader.lastReadAt = Date.now()
        this.schedule()
        if (!res.write(slice)) {
          await new Promise((resolve) => {
            const done = () => {
              res.off('drain', done)
              res.off('close', done)
              resolve()
            }
            res.on('drain', done)
            res.on('close', done)
          })
        }
      }
      if (!gone) res.end()
    } catch (err) {
      this.log(`Relay: giving up on a reader (${err && err.message ? err.message : err})`)
      res.destroy()
    } finally {
      this.readers.delete(reader)
      this.lastReaderAt = Date.now()
    }
  }

  close() {
    this.closed = true
    clearInterval(this.replaceTimer)
    clearTimeout(this.retryTimer)
    for (const run of this.runs) run.ctrl.abort()
    this.fail(new Error('closed'))
    for (const buf of this.chunks.values()) this.pool.remove(buf.length)
    this.chunks.clear()
  }
}

/** Memory shared by every relayed file. */
function createPool(budget = BUDGET) {
  let used = 0
  return {
    budget,
    add: (n) => (used += n),
    remove: (n) => (used = Math.max(0, used - n)),
    used: () => used,
    over: () => used > budget,
    /** Room for another connection's worth: evict first if needed. */
    reserve(bytes, file) {
      if (used + bytes <= budget) return true
      file.evict()
      return used + bytes <= budget * 1.1
    },
  }
}

/**
 * createRdStreams({ ffmpegCandidates, fetchImpl, allowUrl, log })
 *   open({ urls, size, duration, audioIndex, videoCodec, preroll }) -> { token, canConvert }
 *   play(token) — a `preroll` file is being played: load ahead in full
 *   configure(token, { duration, audioIndex, videoCodec }) — what a file opened before its tracks were known holds
 *   close(token)
 *   handle(req, res, url) -> true when the request was a relay/convert one (answered)
 *   shutdown()
 */
function createRdStreams({ ffmpegCandidates = [], fetchImpl = globalThis.fetch, allowUrl = isRealDebridDownload, log = () => {}, debug = null, budget = BUDGET } = {}) {
  const files = new Map()
  const pool = createPool(budget)
  let ffmpeg
  const ffmpegPath = () => (ffmpeg === undefined ? (ffmpeg = findFfmpeg(ffmpegCandidates)) : ffmpeg)

  /** ffmpeg reads the relay over plain HTTP on loopback (the window's server is HTTPS with a certificate of its own). */
  let inner = null
  const innerPort = () => {
    if (!inner) {
      inner = new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
          const token = (req.url || '').split('/')[1]
          const entry = files.get(token)
          if (!entry) return res.writeHead(404).end()
          entry.file.serve(req, res)
        })
        server.on('error', reject)
        server.listen(0, '127.0.0.1', () => resolve(server))
      })
    }
    return inner.then((server) => server.address().port)
  }

  function open({ urls, size, duration, audioIndex, videoCodec, preroll }) {
    const list = (Array.isArray(urls) ? urls : []).filter((u) => typeof u === 'string' && allowUrl(u))
    if (list.length === 0) throw new Error('Only Real-Debrid download links can be played through the app')
    const token = crypto.randomBytes(16).toString('hex')
    files.set(token, {
      file: new RelayFile({
        urls: list,
        size: Number(size) || 0,
        duration: Number(duration) || 0,
        fetchImpl,
        log,
        pool,
        debug,
        preroll: preroll === true,
      }),
      audioIndex: Number.isInteger(audioIndex) && audioIndex >= 0 ? audioIndex : 0,
      videoCodec: typeof videoCodec === 'string' ? videoCodec.toLowerCase() : '',
      converter: null,
    })
    files.get(token).file.loadTail()
    return { token, canConvert: !!ffmpegPath() }
  }

  /** A file opened ahead of Play (`preroll`) is being played: it loads ahead in full from now on. */
  function play(token) {
    const entry = files.get(token)
    if (entry) entry.file.play()
  }

  /**
   * What a file opened before its tracks were known turned out to hold (the
   * window reads them from its first bytes, src/lib/mediaHeader.ts): the
   * audio track to convert, the video codec, and the running time — which
   * sizes how far ahead it loads.
   */
  function configure(token, { duration, audioIndex, videoCodec } = {}) {
    const entry = files.get(token)
    if (!entry) return
    if (Number.isInteger(audioIndex) && audioIndex >= 0) entry.audioIndex = audioIndex
    if (typeof videoCodec === 'string' && videoCodec) entry.videoCodec = videoCodec.toLowerCase()
    if (Number(duration) > 0 && !entry.file.duration) {
      entry.file.duration = Number(duration)
      entry.file.schedule()
    }
  }

  function close(token) {
    const entry = files.get(token)
    if (!entry) return
    files.delete(token)
    if (entry.converter) entry.converter.kill('SIGKILL')
    entry.file.close()
  }

  /**
   * The file with its audio converted to AAC and the video copied, as
   * fragmented MP4, from `t` seconds in — for the player's Media Source
   * feed (src/lib/localStream.ts). A jump restarts it, at the keyframe at
   * or before `t` (both tracks there, so they stay in sync); ffmpeg numbers
   * the output from 0, so the keyframe's own time — read from a second,
   * one-packet output — goes ahead of the stream as `X-Start-Time`.
   */
  async function convert(entry, token, req, res, url) {
    const bin = ffmpegPath()
    if (!bin) return res.writeHead(501, CORS).end()
    const at = Math.max(0, Math.floor(Number(url.searchParams.get('t')) || 0))
    if (entry.converter) entry.converter.kill('SIGKILL')
    const port = await innerPort()
    const hevc = entry.videoCodec === 'hevc' || entry.videoCodec === 'h265'
    // From the very start of a Matroska file, ffmpeg needn't look at its end:
    // read as a stream, it skips the jump to the index there (Tags, Cues) —
    // the conversion's first output 0.1-0.3 s in, not 1.2-1.5 s (measured on
    // Real-Debrid files, 2026-11-28). A jump needs the index; an MP4 may keep
    // its `moov` at the end — both read the file as ever.
    const asStream = at === 0 && entry.file.urls.some((u) => /\.(mkv|webm)$/i.test(new URL(u).pathname))
    const args = [
      '-nostdin', '-hide_banner', '-loglevel', 'error',
      ...(at > 0 ? ['-ss', String(at), '-noaccurate_seek'] : []),
      ...(asStream ? ['-seekable', '0'] : []),
      '-i', `http://127.0.0.1:${port}/${token}`,
      // The stream
      '-map', '0:v:0', '-map', `0:a:${entry.audioIndex}?`,
      '-c:v', 'copy', ...(hevc ? ['-tag:v', 'hvc1'] : []),
      '-c:a', 'aac', '-b:a', '192k', '-ac', '2',
      '-sn', '-dn',
      '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '2000000',
      'pipe:1',
      // Where it starts: the first video packet's own timestamp
      '-map', '0:v:0', '-c', 'copy', '-copyts', '-frames:v', '1', '-f', 'framecrc', 'pipe:3',
    ]
    const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe', 'pipe'] })
    if (debug) debug(`convert from ${at}s: ffmpeg started`)
    entry.converter = proc
    let stderr = ''
    proc.stderr.on('data', (d) => {
      stderr = (stderr + d).slice(-2000)
    })
    proc.on('exit', (code, signal) => {
      if (entry.converter === proc) entry.converter = null
      if (code && !signal) log(`Convert: ffmpeg exited ${code}: ${stderr.trim().split('\n').slice(-3).join(' | ')}`)
    })
    proc.on('error', (err) => log(`Convert: ${err.message}`))
    res.on('close', () => proc.kill('SIGKILL'))

    // Hold the stream until its start time is known (a packet or two in).
    const startTime = await new Promise((resolve) => {
      let text = ''
      const timer = setTimeout(() => resolve(at), 30_000)
      proc.stdio[3].on('data', (d) => {
        text += d
        const tb = /#tb 0: (\d+)\/(\d+)/.exec(text)
        const pkt = /^0,\s*(-?\d+),/m.exec(text)
        if (tb && pkt) {
          clearTimeout(timer)
          resolve((Number(pkt[1]) * Number(tb[1])) / Number(tb[2]))
        }
      })
      proc.on('exit', () => {
        clearTimeout(timer)
        resolve(null)
      })
    })
    if (startTime === null) {
      if (!res.headersSent) res.writeHead(502, CORS).end(stderr.trim().split('\n').pop() || 'ffmpeg stopped')
      return
    }
    if (debug) debug(`convert from ${at}s: starts at ${startTime}s`)
    res.writeHead(200, { ...CORS, 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store', 'X-Start-Time': String(startTime) })
    proc.stdout.pipe(res)
  }

  function handle(req, res, url) {
    const m = /^\/_rd\/([a-f0-9]{32})\/(file|convert)$/.exec(url.pathname)
    if (!m) return false
    const entry = files.get(m[1])
    if (!entry) {
      res.writeHead(404).end()
      return true
    }
    if (m[2] === 'file') entry.file.serve(req, res)
    else convert(entry, m[1], req, res, url).catch((err) => {
      log(`Convert: ${err && err.message}`)
      if (!res.headersSent) res.writeHead(500).end()
    })
    return true
  }

  function shutdown() {
    for (const token of [...files.keys()]) close(token)
    if (inner) inner.then((server) => server.close()).catch(() => {})
  }

  return { open, play, configure, close, handle, shutdown, hasFfmpeg: () => !!ffmpegPath() }
}

module.exports = { createRdStreams, isRealDebridDownload, CHUNK }
