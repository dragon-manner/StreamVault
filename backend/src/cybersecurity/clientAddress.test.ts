import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import type { Server } from 'http'
import type { AddressInfo } from 'net'
import express from 'express'
import rateLimit from 'express-rate-limit'
import { clientAddress, realClientAddress } from './clientAddress'

describe('clientAddress', () => {
  it('takes the viewer Cloudflare names, on Render', () => {
    expect(clientAddress('203.0.113.9', true)).toBe('203.0.113.9')
    expect(clientAddress('2001:db8::1', true)).toBe('2001:db8::1')
  })

  it('ignores the header anywhere else, where the caller could have written it', () => {
    expect(clientAddress('203.0.113.9', false)).toBeNull()
  })

  it('ignores what is not one address', () => {
    expect(clientAddress(undefined, true)).toBeNull()
    expect(clientAddress('', true)).toBeNull()
    expect(clientAddress('203.0.113.9, 10.0.0.1', true)).toBeNull()
    expect(clientAddress(['203.0.113.9'], true)).toBeNull()
  })
})

describe('the rate limiters behind it', () => {
  const before = process.env.RENDER
  let server: Server
  let base = ''

  beforeAll(async () => {
    const app = express()
    app.set('trust proxy', 1)
    app.use(realClientAddress)
    app.use(rateLimit({ windowMs: 60_000, max: 2, validate: { trustProxy: false } }))
    app.get('/', (req, res) => void res.send(req.ip))
    server = app.listen(0)
    await new Promise<void>((resolve) => server.once('listening', () => resolve()))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(() => {
    server?.close()
  })

  afterEach(() => {
    if (before === undefined) delete process.env.RENDER
    else process.env.RENDER = before
  })

  /** As Render hands it on: the last hop of X-Forwarded-For is a proxy's address, whoever asks. */
  const ask = (viewer: string, proxy: string) => fetch(base, { headers: { 'CF-Connecting-IP': viewer, 'X-Forwarded-For': `${viewer}, ${proxy}` } })

  it('one viewer using up theirs leaves another alone, though both come through one proxy', async () => {
    process.env.RENDER = 'true'
    expect(await (await ask('203.0.113.1', '10.0.0.1')).text()).toBe('203.0.113.1')
    expect((await ask('203.0.113.1', '10.0.0.1')).status).toBe(200)
    expect((await ask('203.0.113.1', '10.0.0.1')).status).toBe(429)
    expect((await ask('203.0.113.2', '10.0.0.1')).status).toBe(200)
  })

  it('counts one viewer once, whichever proxy they come through', async () => {
    process.env.RENDER = 'true'
    expect((await ask('203.0.113.3', '10.0.0.2')).status).toBe(200)
    expect((await ask('203.0.113.3', '10.0.0.3')).status).toBe(200)
    expect((await ask('203.0.113.3', '10.0.0.4')).status).toBe(429)
  })

  it("doesn't take the header's word off Render", async () => {
    delete process.env.RENDER
    expect(await (await ask('203.0.113.4', '10.0.0.5')).text()).toBe('10.0.0.5')
  })
})
