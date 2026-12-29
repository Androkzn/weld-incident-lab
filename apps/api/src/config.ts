import { z } from 'zod'

const PrivateJwk = z
  .string()
  .transform((text, context) => {
    try {
      return JSON.parse(text) as unknown
    } catch {
      context.addIssue({ code: 'custom', message: 'must be a JSON Web Key' })
      return z.NEVER
    }
  })
  .pipe(
    z.looseObject({
      kty: z.literal('EC'),
      crv: z.literal('P-256'),
      x: z.string(),
      y: z.string(),
      d: z.string(),
      kid: z.string().optional(),
    }),
  )

const CorsOrigins = z
  .string()
  .transform((list) =>
    list
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin !== ''),
  )
  .pipe(z.array(z.url().refine((origin) => !origin.includes('*'), 'wildcards are not allowed')))

const Environment = z.object({
  NODE_ENV: z.string().default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  APP_DATABASE_URL: z.string().min(1),
  INGEST_DATABASE_URL: z.string().min(1),
  // A number is how many proxies are in front; `true` means one.
  TRUST_PROXY: z
    .union([
      z.enum(['true', 'false']).transform((flag) => (flag === 'true' ? 1 : 0)),
      z.coerce.number().int().min(0).max(5),
    ])
    .default(0),
  ORIGIN_SECRET: z.string().min(16).optional(),
  JWT_ISSUER: z.string().min(1).default('weld-review-demo'),
  JWT_AUDIENCE: z.string().min(1).default('weld-review-api'),
  JWT_PRIVATE_JWK: PrivateJwk.optional(),
  JWT_JWKS_URL: z.url().optional(),
  TOKEN_TTL_MINUTES: z.coerce.number().int().min(1).max(1440).default(480),
  DEMO_SIGN_IN: z.stringbool().default(true),
  /** Lets anyone open a demo cell session and send records. Off in production unless asked for. */
  DEMO_INGEST: z.stringbool().optional(),
  CORS_ORIGINS: CorsOrigins.default([]),
  MEDIA_BASE_URL: z.string().min(1).default('/media'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
})

export type Config = {
  production: boolean
  host: string
  port: number
  databaseUrl: string
  ingestDatabaseUrl: string
  /** How many proxies in front of the API may be believed about the client address. 0: none. */
  trustedProxyHops: number
  originSecret: string | undefined
  jwt: {
    issuer: string
    audience: string
    privateJwk: z.infer<typeof PrivateJwk> | undefined
    jwksUrl: string | undefined
    ttlMinutes: number
  }
  demoSignIn: boolean
  demoIngest: boolean
  corsOrigins: string[]
  mediaBaseUrl: string
  logLevel: string
  poolMax: number
  /**
   * Requests per minute and client address. Not read from the environment. `signIn` is for cells.
   * `demoSignIn` is for people, and higher: one run of the live test signs in many of them.
   */
  rateLimit: { global: number; signIn: number; demoSignIn: number; ingest: number; liveCheck: number }
}

export function loadConfig(environment: Record<string, string | undefined>): Config {
  // An empty variable means "not set", as it does in a .env file with a bare `NAME=`.
  const present = Object.fromEntries(Object.entries(environment).filter(([, value]) => value !== ''))
  const parsed = Environment.safeParse(present)
  if (!parsed.success) {
    // Names and rules only: a rejected value may be a secret.
    const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    throw new Error(`Invalid configuration. ${problems.join('; ')}`)
  }
  const env = parsed.data
  const production = env.NODE_ENV === 'production'
  // Needed even with an external identity provider: evidence packages are signed with it (AC5.3).
  if (production && !env.JWT_PRIVATE_JWK) {
    throw new Error('Invalid configuration. JWT_PRIVATE_JWK is required in production')
  }
  const demoSignIn = env.DEMO_SIGN_IN && !env.JWT_JWKS_URL
  return {
    production,
    host: env.HOST,
    port: env.PORT,
    databaseUrl: env.APP_DATABASE_URL,
    ingestDatabaseUrl: env.INGEST_DATABASE_URL,
    trustedProxyHops: env.TRUST_PROXY,
    originSecret: env.ORIGIN_SECRET,
    jwt: {
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      privateJwk: env.JWT_PRIVATE_JWK,
      jwksUrl: env.JWT_JWKS_URL,
      ttlMinutes: env.TOKEN_TTL_MINUTES,
    },
    // Tokens of the built-in issuer cannot pass verification against an external key set.
    demoSignIn,
    demoIngest: demoSignIn && (env.DEMO_INGEST ?? !production),
    corsOrigins: env.CORS_ORIGINS,
    mediaBaseUrl: env.MEDIA_BASE_URL.replace(/\/+$/, ''),
    logLevel: env.LOG_LEVEL,
    poolMax: env.DB_POOL_MAX,
    rateLimit: { global: 600, signIn: 20, demoSignIn: 60, ingest: 1200, liveCheck: 60 },
  }
}
