/**
 * 🚦 RATE LIMITING MIDDLEWARE
 *
 * Protects the API from abuse by limiting the number of requests
 * a single IP address can make within a time window.
 *
 * Protection against:
 * - DDoS attacks (Distributed Denial of Service)
 * - Brute force attacks (password guessing)
 * - API scraping/abuse
 * - Resource exhaustion
 *
 * An address is not a viewer. This service is reached over IPv4 only, and
 * India's mobile networks put hundreds of customers behind one IPv4 address:
 * what one of them uses up is gone for all the others. So the everyday limits
 * are sized for a crowd behind one address, over short windows, so that a
 * script is held back and nobody waits a quarter of an hour for a neighbour.
 * (300 requests per 15 minutes, as it was, is a handful of people opening the
 * app: with 50 viewers an address, about 60% of 2,000 simulated viewers'
 * title pages were refused, 2026-12-30.) What has to stay scarce, signing in
 * and guessing codes, keeps its own strict limits.
 *
 * Configuration:
 * - windowMs: Time window in milliseconds
 * - max: Maximum requests per IP per window
 * - standardHeaders: Return rate limit info in headers
 * - skip: Routes to skip rate limiting (health checks)
 *
 * @see https://www.npmjs.com/package/express-rate-limit
 */

import rateLimit from 'express-rate-limit'
import { isReleaseOpen } from '../lib/debrid'

/**
 * General API rate limiter
 * 1,500 requests a minute per IP: opening the app is ~10, a title ~5, most of
 * them answered from memory (middleware/readyAnswers)
 */
export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 1500,

  // Return rate limit info in RateLimit-* headers
  standardHeaders: true,

  // Disable legacy X-RateLimit-* headers
  legacyHeaders: false,

  // Error message when limit is exceeded
  message: {
    error: 'Too many requests, please try again later.',
    retryAfter: '1 minute'
  },

  // Skip rate limiting for liveness/readiness probes only.
  //
  // This deliberately does NOT exempt static-asset extensions: this service
  // returns JSON exclusively (static files are served by the CDN), so those
  // rules matched nothing legitimate while letting any caller opt out of
  // throttling just by suffixing a path with `.png`. /cache-stats is likewise
  // no longer exempt — it is admin-authenticated, which is precisely the kind
  // of endpoint that needs a brute-force ceiling.
  skip: (req: import('express').Request) => {
    const path = req.path
    return path === '/' || path === '/health' || path === '/ping'
  },

  // Disable validation warnings (we handle trust proxy correctly)
  validate: { trustProxy: false },
})

/**
 * Stricter rate limiter for sensitive endpoints (auth, payment)
 * 20 requests per 15 minutes per IP
 */
export const strictRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many attempts. Please wait before trying again.',
    retryAfter: '15 minutes'
  },
  validate: { trustProxy: false },
})

/**
 * Limiter for POST /me/session and /me/session/restore: a device asks about
 * once a day, and has to show a valid sign-in for it.
 */
export const sessionRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests', retryAfter: '15 minutes' },
  validate: { trustProxy: false },
})

/**
 * Very strict limiter for login/signup endpoints
 * 5 requests per 15 minutes per IP (brute force protection)
 */
export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many login attempts. Please wait 15 minutes.',
    retryAfter: '15 minutes'
  },
  validate: { trustProxy: false },
})

/** The release a Premium request is about is open already: it costs Real-Debrid a link at most, so it isn't counted. */
const isAboutOpenRelease = (req: import('express').Request): boolean => {
  const hash = (req.body as { hash?: unknown } | undefined)?.hash
  return typeof hash === 'string' && isReleaseOpen(hash)
}

/**
 * Limiter for POST /debrid/play: 100 films in 5 minutes per IP, not counting
 * those somebody has started already, so a crowd can watch the same one. What
 * the account can take in all is lib/debridPace's business.
 */
export const downloadRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many download requests',
    message: 'Please wait before downloading more files',
    retryAfter: '5 minutes',
  },
  skip: isAboutOpenRelease,
  validate: { trustProxy: false },
})

/**
 * Limiter for POST /debrid/warm — a release got ready while a viewer looks at
 * a title, so Play starts at once. One per title opened (after a moment on
 * the page): kept apart from downloadRateLimiter so browsing never uses up
 * the plays. Most are turned away before they cost anything when it's busy.
 */
export const warmRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests', retryAfter: '5 minutes' },
  skip: isAboutOpenRelease,
  validate: { trustProxy: false },
})

/**
 * Limiter for GET /tmdb/rows, on top of the general one: each request is up
 * to 8 lists (lib/catalogRows). Opening the app is 3 or 4 of them, a long
 * evening of browsing 30 or 40; those answered from memory don't get here.
 */
export const rowsRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests', retryAfter: '1 minute' },
  validate: { trustProxy: false },
})

export default apiRateLimiter
