import { beforeAll, describe, expect, it, setSystemTime } from 'bun:test'
import jwt from 'jsonwebtoken'
import { isAccountSession, issueAccountSession, readAccountSession } from './accountSession'

process.env.ADMIN_TOTP_SECRET ||= 'test-totp-secret'
process.env.ADMIN_JWT_SECRET ||= 'test-jwt-secret'

let admin: typeof import('../admin/auth')
beforeAll(async () => {
  admin = await import('../admin/auth')
})

const SAM = 'google-oauth2|sam'

describe('a token of ours', () => {
  it('names the account it was given to', () => {
    const { token, expiresAt } = issueAccountSession(SAM)
    expect(readAccountSession(token)).toBe(SAM)
    expect(isAccountSession(token)).toBe(true)
    expect((Date.parse(expiresAt) - Date.now()) / 86_400_000).toBeCloseTo(365, 1)
  })

  it('is no good after a year, or changed, or signed by anyone else', () => {
    const { token } = issueAccountSession(SAM)
    const [header, , signature] = token.split('.')
    const { exp, iss, aud } = jwt.decode(token) as jwt.JwtPayload
    const other = Buffer.from(JSON.stringify({ exp, iss, aud, sub: 'google-oauth2|someone-else' })).toString('base64url')
    expect(readAccountSession(`${header}.${other}.${signature}`)).toBeNull()
    expect(readAccountSession(jwt.sign({ exp, iss, aud, sub: SAM }, 'another-secret'))).toBeNull()
    expect(readAccountSession(`${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${token.split('.')[1]}.`)).toBeNull()
    try {
      setSystemTime(new Date(Date.now() + 366 * 86_400_000))
      expect(readAccountSession(token)).toBeNull()
      // Still ours: it isn't an admin's that ran out
      expect(isAccountSession(token)).toBe(true)
    } finally {
      setSystemTime()
    }
  })

  it("isn't the admin's, nor the admin's ours", () => {
    expect(admin.verifyAdminToken(issueAccountSession(SAM).token)).toBeNull()
    const theirs = admin.generateAdminToken()
    expect(readAccountSession(theirs)).toBeNull()
    expect(isAccountSession(theirs)).toBe(false)
    // Signed with the admin's secret itself, whatever it says of itself
    expect(readAccountSession(jwt.sign({}, process.env.ADMIN_JWT_SECRET!, { subject: SAM, issuer: 'streamvault', audience: 'streamvault-account' }))).toBeNull()
    for (const junk of ['', 'x', 'a.b.c', 'mock-access-token']) {
      expect(readAccountSession(junk)).toBeNull()
      expect(isAccountSession(junk)).toBe(false)
    }
  })
})
