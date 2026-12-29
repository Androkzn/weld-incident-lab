import type { DemoDataset } from '@weld/contracts'
import type { Database } from '../database.ts'

const RECORDS = `
  SELECT (SELECT count(*)::int FROM cell) AS cells,
         count(*)::int AS welds,
         count(*) FILTER (WHERE urgency > 0)::int AS flagged
    FROM weld
   WHERE closed_at IS NOT NULL`

const SAMPLES = `
  SELECT coalesce(sum(greatest(part.reltuples, 0)), 0)::float8 AS samples
    FROM pg_inherits JOIN pg_class AS part ON part.oid = inhrelid
   WHERE inhparent = 'weld_sample'::regclass`

/** Counts tenant by tenant, because no login of this service can read across tenants. */
export async function demoDataset(database: Database): Promise<DemoDataset> {
  const dataset: DemoDataset = { tenants: [], samples: 0 }
  for (const { slug } of await database.listTenants()) {
    await database.withTenant(slug, 'read', async (client) => {
      const records = await client.query<{ cells: number; welds: number; flagged: number }>(RECORDS)
      const row = records.rows[0]
      if (row) dataset.tenants.push({ slug, ...row })
      // The statistics cover the whole table, so this is the same number for every tenant.
      const samples = await client.query<{ samples: number }>(SAMPLES)
      dataset.samples = Math.round(samples.rows[0]?.samples ?? 0)
    })
  }
  return dataset
}
