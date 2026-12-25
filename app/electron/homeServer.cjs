/**
 * The way to the viewer's own Jellyfin or Plex server.
 *
 * The app's page is served over https, so the browser underneath won't let it
 * read from a server on plain http at a home address — which is how most of
 * them answer. The page hands a server's address over here (IPC, the app's own
 * page only) and gets one of ours: /_home/<token>/…, relayed to that server
 * and nowhere else. The token is random, so an embedded page can't guess its
 * way to the home network.
 */

const http = require('node:http')
const https = require('node:https')
const crypto = require('node:crypto')

const PREFIX = '/_home/'
const METHODS = new Set(['GET', 'HEAD', 'POST', 'DELETE'])
/** What the server is told about the request — not the page it came from, nor any cookie. */
const REQUEST_HEADERS = ['accept', 'authorization', 'content-type', 'content-length', 'range', 'if-range', 'if-none-match', 'if-modified-since']
/** What the page is told about the answer. */
const RESPONSE_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control', 'etag', 'last-modified', 'content-encoding']
const CONNECT_TIMEOUT_MS = 10_000
/** Once connected, how long an answer may take: a server starting to convert a film needs a while for its first piece. */
const ANSWER_TIMEOUT_MS = 60_000

/** A server's address, tidied — or null for anything that isn't plain http(s) to a host. */
function parseServer(input) {
  try {
    const url = new URL(String(input))
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (!url.hostname || url.username || url.password) return null
    return { origin: url.origin, path: url.pathname.replace(/\/+$/, '') }
  } catch {
    return null
  }
}

function pick(headers, names) {
  const out = {}
  for (const name of names) if (headers[name] !== undefined) out[name] = headers[name]
  return out
}

function createHomeServers({ siteOrigin, log = () => {} }) {
  /** token → server */
  const servers = new Map()

  function open(input) {
    const server = parseServer(input)
    if (!server) throw new Error('Not a server address.')
    for (const [token, known] of servers) if (known.origin === server.origin && known.path === server.path) return { url: `${siteOrigin}${PREFIX}${token}` }
    const token = crypto.randomBytes(16).toString('hex')
    servers.set(token, server)
    return { url: `${siteOrigin}${PREFIX}${token}` }
  }

  /** Answers a /_home/ request; false when it isn't one. */
  function handle(req, res) {
    const raw = req.url || ''
    if (!raw.startsWith(PREFIX)) return false
    const rest = raw.slice(PREFIX.length)
    const slash = rest.indexOf('/')
    const server = slash > 0 ? servers.get(rest.slice(0, slash)) : undefined
    if (!server) return res.writeHead(404).end(), true
    if (!METHODS.has(req.method)) return res.writeHead(405).end(), true

    let target
    try {
      target = new URL(server.origin + server.path + rest.slice(slash))
    } catch {
      return res.writeHead(400).end(), true
    }
    // "/../" must not climb out of the server's own path, nor "//host" change the host
    if (target.origin !== server.origin || (server.path && !target.pathname.startsWith(`${server.path}/`))) return res.writeHead(400).end(), true

    const client = target.protocol === 'https:' ? https : http
    const upstream = client.request(target, { method: req.method, headers: pick(req.headers, REQUEST_HEADERS) }, (answer) => {
      clearTimeout(timer)
      res.writeHead(answer.statusCode || 502, pick(answer.headers, RESPONSE_HEADERS))
      answer.pipe(res)
      answer.on('error', () => res.destroy())
    })
    let timer = setTimeout(() => upstream.destroy(new Error("couldn't connect")), CONNECT_TIMEOUT_MS)
    upstream.once('socket', (socket) => {
      const connected = () => {
        clearTimeout(timer)
        timer = setTimeout(() => upstream.destroy(new Error('no answer')), ANSWER_TIMEOUT_MS)
      }
      if (socket.connecting) socket.once('connect', connected)
      else connected()
    })
    upstream.on('error', (err) => {
      clearTimeout(timer)
      if (res.destroyed) return
      log(`StreamVault: home server: ${err && err.message}`)
      if (res.headersSent) res.destroy()
      else res.writeHead(502).end()
    })
    // The page moved on (a seek, another film): stop asking the server too
    res.on('close', () => upstream.destroy())
    req.pipe(upstream)
    return true
  }

  return { open, handle }
}

module.exports = { createHomeServers, parseServer }
