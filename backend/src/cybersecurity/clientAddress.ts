import { isIP } from 'net'
import type { NextFunction, Request, Response } from 'express'

/**
 * Who is asking: `req.ip` as the viewer's own address.
 *
 * Render puts Cloudflare and a load balancer of its own in front of the app,
 * so with `trust proxy: 1` `req.ip` was one of *their* addresses. Every rate
 * limiter counts by `req.ip`, which made the 300 requests per 15 minutes one
 * allowance for everybody: once it ran out, title pages came up without their
 * details for whoever was next (2026-12-30: one server, one viewer, at least
 * four counters, all at 0).
 *
 * Cloudflare names the viewer in CF-Connecting-IP and refuses a request that
 * brings one of its own (403, error 1000), so it can't be made up. That holds
 * on Render only (it sets RENDER): anywhere else the header is just something
 * the caller typed, and `req.ip` stays as Express has it.
 */
export function clientAddress(header: string | string[] | undefined, onRender: boolean): string | null {
  if (!onRender || typeof header !== 'string') return null
  const address = header.trim()
  return isIP(address) ? address : null
}

/** Must run before the rate limiters. */
export function realClientAddress(req: Request, _res: Response, next: NextFunction): void {
  const address = clientAddress(req.headers['cf-connecting-ip'], !!process.env.RENDER)
  if (address) Object.defineProperty(req, 'ip', { value: address, configurable: true, enumerable: true })
  next()
}
