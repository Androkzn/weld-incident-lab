import { z } from 'zod'
import { invalidRequest } from '../errors.ts'

/**
 * Position of the last row of a page in the queue order (spec AC1.1).
 * startedAt travels as text because PostgreSQL keeps microseconds and a JavaScript Date does not.
 */
const Position = z.tuple([
  z.number().int().min(0).max(2),
  z.number().int().min(0).max(2_147_483_647),
  z.iso.datetime(),
  z.string().regex(/^[1-9][0-9]{0,17}$/),
])
export type Position = z.infer<typeof Position>

export function encodeCursor(position: Position): string {
  return Buffer.from(JSON.stringify(position)).toString('base64url')
}

export function decodeCursor(cursor: string): Position {
  try {
    return Position.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')))
  } catch {
    throw invalidRequest('The cursor is not valid.')
  }
}
