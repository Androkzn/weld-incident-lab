import type pg from 'pg'

/**
 * Switches the guard of append-only tables off or on again. Only the schema owner can. Use it inside one
 * short transaction with a lock_timeout: its table locks keep every other writer out until the commit.
 * `tables` are identifiers written in this code base, never input.
 */
export async function setAppendOnly(
  client: pg.ClientBase,
  action: 'ENABLE' | 'DISABLE',
  tables: readonly string[],
): Promise<void> {
  for (const table of tables) {
    await client.query(`ALTER TABLE ${table} ${action} TRIGGER append_only`)
  }
}
