import { createHash } from 'node:crypto'

/**
 * The public id of a seeded weld. Derived instead of random so that a link to a weld still works
 * after the database is reseeded with the same seed.
 */
export function weldUid(seed: number, tenant: string, weldNo: string): string {
  const hash = createHash('sha256')
    .update(JSON.stringify([seed, tenant, weldNo]))
    .digest()
  const bytes = hash.subarray(0, 16)
  // Version 8 (application defined) and the RFC 9562 variant, so strict UUID validators accept it.
  bytes[6] = (bytes.readUInt8(6) & 0x0f) | 0x80
  bytes[8] = (bytes.readUInt8(8) & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join(
    '-',
  )
}
