// npm test (from app/)
const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { createHomeServers, parseServer } = require('./homeServer.cjs')

const listen = (handler) =>
  new Promise((resolve) => {
    const server = http.createServer(handler)
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }))
  })

/** The home server, and the app's server relaying to it. */
async function harness(answer, path = '') {
  const seen = []
  const home = await listen((req, res) => {
    seen.push({ url: req.url, method: req.method, headers: req.headers })
    answer(req, res)
  })
  const relay = createHomeServers({ siteOrigin: '' })
  const app = await listen((req, res) => relay.handle(req, res) || res.writeHead(418).end())
  const base = app.url + relay.open(home.url + path).url
  return { seen, home, app, relay, base, close: () => (home.server.closeAllConnections(), home.server.close(), app.server.closeAllConnections(), app.server.close()) }
}

test('only plain http(s) addresses are servers', () => {
  assert.equal(parseServer('file:///c:/secrets'), null)
  assert.equal(parseServer('http://user:pass@host'), null)
  assert.equal(parseServer('nonsense'), null)
  assert.deepEqual(parseServer('http://192.168.1.20:8096/jellyfin/'), { origin: 'http://192.168.1.20:8096', path: '/jellyfin' })
})

test('a range request reaches the server and comes back as it was', async () => {
  const h = await harness((_req, res) => res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Range': 'bytes 2-4/10', 'Set-Cookie': 'a=b' }).end('cde'))
  const res = await fetch(`${h.base}/Videos/1/stream?static=true`, { headers: { Range: 'bytes=2-4', Authorization: 'MediaBrowser Token="t"', Cookie: 'secret=1', Origin: 'https://stream-vault.site' } })
  assert.equal(res.status, 206)
  assert.equal(res.headers.get('content-range'), 'bytes 2-4/10')
  assert.equal(res.headers.get('set-cookie'), null)
  assert.equal(await res.text(), 'cde')
  assert.equal(h.seen[0].url, '/Videos/1/stream?static=true')
  assert.equal(h.seen[0].headers.range, 'bytes=2-4')
  assert.equal(h.seen[0].headers.authorization, 'MediaBrowser Token="t"')
  assert.equal(h.seen[0].headers.cookie, undefined)
  assert.equal(h.seen[0].headers.origin, undefined)
  h.close()
})

test('a body is passed on', async () => {
  const h = await harness((req, res) => req.pipe(res))
  const res = await fetch(`${h.base}/Users/AuthenticateByName`, { method: 'POST', body: '{"Username":"a"}', headers: { 'Content-Type': 'application/json' } })
  assert.equal(await res.text(), '{"Username":"a"}')
  h.close()
})

test('an unknown token, or a path out of the server’s own, goes nowhere', async () => {
  const h = await harness((_req, res) => res.end('ok'), '/jellyfin')
  assert.equal((await fetch(`${h.app.url}/_home/${'0'.repeat(32)}/x`)).status, 404)
  assert.equal((await fetch(`${h.app.url}/elsewhere`)).status, 418)
  // fetch() tidies "..", a socket doesn't
  const { port } = h.app.server.address()
  const status = await new Promise((resolve) => http.get({ port, host: '127.0.0.1', path: `${new URL(h.base).pathname}/../admin` }, (res) => (res.resume(), resolve(res.statusCode))))
  assert.equal(status, 400)
  assert.equal(h.seen.length, 0)
  assert.equal(await (await fetch(`${h.base}/x`)).text(), 'ok')
  assert.equal(h.seen[0].url, '/jellyfin/x')
  h.close()
})

test('a server that’s off is a 502, not a hang', async () => {
  const h = await harness((_req, res) => res.end())
  const gone = await listen(() => {})
  await new Promise((resolve) => gone.server.close(resolve))
  const { url } = h.relay.open(gone.url)
  assert.equal((await fetch(`${h.app.url}${url}/System/Info/Public`)).status, 502)
  h.close()
})

test('the same server keeps its address', () => {
  const relay = createHomeServers({ siteOrigin: '' })
  assert.equal(relay.open('http://a:1').url, relay.open('http://a:1/').url)
  assert.notEqual(relay.open('http://a:1').url, relay.open('http://a:2').url)
})
