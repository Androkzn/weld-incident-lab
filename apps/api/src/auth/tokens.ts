import { Role } from '@weld/contracts'
import {
  CompactSign,
  SignJWT,
  calculateJwkThumbprint,
  createLocalJWKSet,
  createRemoteJWKSet,
  errors,
  exportJWK,
  generateKeyPair,
  importJWK,
  jwtVerify,
  type CryptoKey,
  type JWK,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose'
import { z } from 'zod'
import type { Config } from '../config.ts'
import { unauthenticated } from '../errors.ts'

const PersonClaims = z.object({
  sub: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
  role: Role,
  tenant: z.string().min(1).max(64),
})
export type Principal = z.infer<typeof PersonClaims>

/** AC7.3: a cell is not a person. It has no role, and its tokens have their own audience. */
const CellClaims = z.object({
  sub: z.string().min(1).max(200),
  tenant: z.string().min(1).max(64),
  cell: z.string().min(1).max(64),
})
export type CellPrincipal = z.infer<typeof CellClaims>

export const cellAudience = (audience: string) => `${audience}/ingest`

export type IssuedToken = { accessToken: string; expiresAt: string }

export type Tokens = {
  verify(token: string): Promise<Principal>
  verifyCell(token: string): Promise<CellPrincipal>
  issue(principal: Principal): Promise<IssuedToken>
  issueCell(cell: CellPrincipal): Promise<IssuedToken>
  /** A compact JWS over `payload` with the server's own key (spec AC5.3). */
  signDocument(payload: string): Promise<string>
  publicKeys: JWK[]
}

type ServerKey = { privateKey: CryptoKey | Uint8Array; publicJwk: JWK; kid: string }

async function serverKey(config: Config, warn: (message: string) => void): Promise<ServerKey> {
  let privateJwk: JWK | undefined = config.jwt.privateJwk
  if (!privateJwk) {
    warn('JWT_PRIVATE_JWK is not set: using an ephemeral key, tokens and signatures end with the process')
    const pair = await generateKeyPair('ES256', { extractable: true })
    privateJwk = await exportJWK(pair.privateKey)
  }
  const { kty, crv, x, y } = privateJwk
  const kid = privateJwk.kid ?? (await calculateJwkThumbprint({ kty, crv, x, y }))
  // Built from the public members only, so the private scalar can never be published.
  const publicJwk: JWK = { kty, crv, x, y, kid, alg: 'ES256', use: 'sig' }
  return { privateKey: await importJWK(privateJwk, 'ES256'), publicJwk, kid }
}

/** One verification path for the built-in issuer and an external identity provider: only the key set differs. */
export async function createTokens(config: Config, warn: (message: string) => void): Promise<Tokens> {
  const { issuer, audience, jwksUrl, ttlMinutes } = config.jwt
  const own = await serverKey(config, warn)
  const keySet: JWTVerifyGetKey = jwksUrl
    ? createRemoteJWKSet(new URL(jwksUrl))
    : createLocalJWKSet({ keys: [own.publicJwk] })
  // Asymmetric algorithms only; RS256 because many identity providers sign with it.
  const algorithms = jwksUrl ? ['ES256', 'RS256'] : ['ES256']

  async function claimsOf<T>(token: string, expectedAudience: string, schema: z.ZodType<T>): Promise<T> {
    try {
      const { payload } = await jwtVerify(token, keySet, {
        algorithms,
        issuer,
        audience: expectedAudience,
        requiredClaims: ['exp', 'sub'],
      })
      return schema.parse(payload)
    } catch (error) {
      // An unreachable key set is our fault, not the caller's.
      if (error instanceof errors.JWKSTimeout) throw error
      if (error instanceof errors.JOSEError || error instanceof z.ZodError) throw unauthenticated()
      throw error
    }
  }

  async function sign(subject: string, forAudience: string, claims: JWTPayload): Promise<IssuedToken> {
    const expiresAt = Math.floor(Date.now() / 1000) + ttlMinutes * 60
    const accessToken = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'ES256', kid: own.kid, typ: 'JWT' })
      .setSubject(subject)
      .setIssuer(issuer)
      .setAudience(forAudience)
      .setIssuedAt()
      .setExpirationTime(expiresAt)
      .sign(own.privateKey)
    return { accessToken, expiresAt: new Date(expiresAt * 1000).toISOString() }
  }

  return {
    publicKeys: [own.publicJwk],
    verify: (token) => claimsOf(token, audience, PersonClaims),
    verifyCell: (token) => claimsOf(token, cellAudience(audience), CellClaims),
    issue: ({ sub, ...claims }) => sign(sub, audience, claims),
    issueCell: ({ sub, ...claims }) => sign(sub, cellAudience(audience), claims),
    signDocument: (payload) =>
      new CompactSign(new TextEncoder().encode(payload))
        // Its own type, and no iss, aud or exp: it can never pass as an access token.
        .setProtectedHeader({ alg: 'ES256', kid: own.kid, typ: 'weld-evidence+json' })
        .sign(own.privateKey),
  }
}
