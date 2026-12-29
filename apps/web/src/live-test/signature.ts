import { z } from 'zod'

/** The published keys (/.well-known/jwks.json). Not part of the contract: the format is a standard. */
export const PublicKeys = z.object({
  keys: z.array(
    z.object({
      kid: z.string(),
      kty: z.literal('EC'),
      crv: z.literal('P-256'),
      x: z.string(),
      y: z.string(),
    }),
  ),
})
export type PublicKeys = z.infer<typeof PublicKeys>

const Header = z.object({ alg: z.literal('ES256'), kid: z.string() })

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' }

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

function toBase64Url(text: string): string {
  const binary = Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join('')
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

/**
 * Whether `text` is what was signed. It is checked instead of the copy inside the JWS, because it is the
 * document a reader gets. The browser does the mathematics, not the server that made the signature.
 */
export async function isSigned(text: string, jws: string, { keys }: PublicKeys): Promise<boolean> {
  const [header = '', , signature = ''] = jws.split('.')
  const { kid } = Header.parse(JSON.parse(new TextDecoder().decode(fromBase64Url(header))))
  const jwk = keys.find((key) => key.kid === kid)
  if (!jwk) return false
  const key = await crypto.subtle.importKey('jwk', jwk, ECDSA, false, ['verify'])
  const content = new TextEncoder().encode(`${header}.${toBase64Url(text)}`)
  return crypto.subtle.verify(ECDSA, key, fromBase64Url(signature), content)
}

/** The smallest forgery there is. */
export function withOneCharacterChanged(text: string, index: number): string {
  return `${text.slice(0, index)}${text[index] === 'A' ? 'B' : 'A'}${text.slice(index + 1)}`
}
