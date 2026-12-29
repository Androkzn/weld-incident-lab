import { randomUUID } from 'node:crypto'
import { EarlyWarnings, ROUTES, type Parameter } from '@weld/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dropDatabase } from './database.ts'
import { buildFixture, type Fixture, type FixtureCell } from './fixture.ts'
import { startApp, type Harness } from './harness.ts'

let fixture: Fixture
let harness: Harness
let qa: string

/** 05:30 UTC is still the evening of the 9th where the shop is. */
const NEWEST = '2026-12-10T05:30:00.123Z'
const NEWEST_DAY = '2026-12-09'
const WELDS_A_DAY = 12
const TOO_FEW = 3

type Margins = Partial<Record<Parameter, { above: number; below: number }>>

/**
 * Welds in window of one local day, a minute apart, the last one at the time of NEWEST. Weld i has i points
 * more margin than the first. Each was evaluated twice, and the first evaluation had a margin of 90 points.
 */
async function weldDay(cell: FixtureCell, day: number, count: number, margins: Margins): Promise<void> {
  const added = await fixture.owner.query<{ id: string; tenant_id: number; i: number }>(
    `WITH added AS (
       INSERT INTO weld (tenant_id, cell_id, wps_id, weld_no, job, part, joint, pass, software_version, started_at,
                         duration_ms, closed_at, sample_interval_ms, check_status, check_scope,
                         longest_excursion_ms, severity, evaluation_no)
       SELECT c.tenant_id, c.id, $2, 'D' || c.id || '-' || $3::int || '-' || i, 'J', 'P', 'J1', 1, '1.0.0',
              $5::timestamptz + $3::int * interval '1 day' - ($4::int - 1 - i) * interval '1 minute',
              10000, now(), 50, 'in_window', 'partial', 0, 0, 2
         FROM cell c, generate_series(0, $4::int - 1) i WHERE c.id = $1::int
       RETURNING id, tenant_id, weld_no)
     SELECT id, tenant_id, split_part(weld_no, '-', -1)::int AS i FROM added`,
    [cell.id, fixture.wps.a, day, count, NEWEST],
  )
  const welds = JSON.stringify(added.rows)
  await fixture.owner.query(
    `INSERT INTO weld_evaluation (tenant_id, weld_id, evaluation_no, rule_version, thresholds, windows,
                                  check_status, check_scope, longest_excursion_ms, samples_sha256)
     SELECT tenant_id, id, no, 'r', '{}', '[]', 'in_window', 'partial', 0, 'x'
       FROM jsonb_to_recordset($1::jsonb) AS w(id bigint, tenant_id int), generate_series(1, 2) no`,
    [welds],
  )
  for (const [parameter, { above, below }] of Object.entries(margins)) {
    await fixture.owner.query(
      `INSERT INTO weld_margin (tenant_id, weld_id, evaluation_no, parameter, above_pct, below_pct)
       SELECT tenant_id, id, 1, $2, 90, 90 FROM jsonb_to_recordset($1::jsonb) AS w(id bigint, tenant_id int)
       UNION ALL
       SELECT tenant_id, id, 2, $2, $3::real + i, $4::real + i
         FROM jsonb_to_recordset($1::jsonb) AS w(id bigint, tenant_id int, i int)`,
      [welds, parameter, above, below],
    )
  }
  await fixture.owner.query('SELECT refresh_margin_days($1::bigint[])', [added.rows.map(({ id }) => id)])
}

/** Level at 40 points, then 1.5 points less a day over the last 14 days: 20.5 on the newest. */
const sinking = (day: number) => 40 - 1.5 * Math.max(0, day + 13)
/** The 10th percentile of twelve welds that are one point apart lies 1.1 points above the lowest. */
const nineInTen = (lowest: number) => lowest + 1.1

beforeAll(async () => {
  fixture = await buildFixture()
  harness = await startApp()
  qa = await harness.token('qa')
  const level = { above: 30, below: 30 }
  for (let day = -34; day <= 0; day += 1) {
    const count = day === -5 ? TOO_FEW : WELDS_A_DAY
    const { robot, sensor, cobot } = fixture.cells
    await weldDay(robot, day, count, { current: { above: 30, below: sinking(day) }, voltage: level })
    await weldDay(sensor, day, count, { voltage: level })
    // Four days are too few to judge, however fast the margin shrinks.
    if (day > -4) await weldDay(cobot, day, count, { current: { above: 30, below: 20 + 5 * -day } })
  }
})
afterAll(async () => {
  await harness.app.close()
  await fixture.close()
  await dropDatabase()
})

const warnings = async (token = qa) =>
  EarlyWarnings.parse((await harness.get(ROUTES.earlyWarnings, token)).json())

async function close(cell: FixtureCell, note: string, status = 'out_of_window'): Promise<void> {
  const response = await harness.app.inject({
    method: 'POST',
    url: ROUTES.patternClosings,
    headers: { authorization: `Bearer ${qa}` },
    payload: {
      status,
      factor: { dimension: 'cell', value: cell.id },
      seenUntil: '2026-12-01T00:00:00Z',
      note,
      idempotencyKey: randomUUID(),
    },
  })
  expect(response.statusCode).toBe(201)
}

describe('early warnings', () => {
  it('AC18.1 names the one signal that shrinks, from the current evaluations', async () => {
    const report = await warnings()
    expect(report.newest).toBe(NEWEST)
    // Current and voltage of one cell, voltage of another. Two limits of a signal count once.
    expect(report.signals).toBe(3)
    // 13 full days and a short one on two cells, and four days on the third. A weld with two signals counts once.
    expect(report.welds).toBe(2 * (13 * WELDS_A_DAY + TOO_FEW) + 4 * WELDS_A_DAY)

    expect(report.warnings).toHaveLength(1)
    const [warning] = report.warnings
    expect(warning).toMatchObject({
      cell: { id: fixture.cells.robot.id, name: 'Cell 1' },
      parameter: 'current',
      limit: 'lower',
      // 21.6 points at 1.5 points a day.
      daysLeft: { from: 14, to: 15 },
      welds: 13 * WELDS_A_DAY,
      fixedBefore: [],
    })
    expect(warning?.marginBeforePct).toBeCloseTo(nineInTen(40), 3)
    expect(warning?.marginPct).toBeCloseTo(nineInTen(20.5), 3)
  })

  it('AC18.1 shows 28 calendar days of the shop, without the day that has too few welds', async () => {
    const days = (await warnings()).warnings[0]?.days ?? []
    expect(days).toHaveLength(27)
    expect(days[0]).toMatchObject({ date: '2026-11-12', welds: WELDS_A_DAY })
    expect(days[0]?.marginPct).toBeCloseTo(nineInTen(40), 3)
    expect(days.at(-1)).toMatchObject({ date: NEWEST_DAY, welds: WELDS_A_DAY })
    expect(days.at(-1)?.marginPct).toBeCloseTo(nineInTen(20.5), 3)
    expect(days.map(({ date }) => date)).not.toContain('2026-12-04')
  })

  it('AC18.3 flags no weld and changes no status', async () => {
    const everyWeld = async (): Promise<unknown[]> =>
      (
        await fixture.owner.query<{ digest: string }>(
          "SELECT md5(string_agg(w::text, ',' ORDER BY id)) AS digest FROM weld w",
        )
      ).rows
    const before = await everyWeld()
    expect((await warnings()).warnings).toHaveLength(1)
    expect(await everyWeld()).toEqual(before)
  })

  it('AC6.2 shows nothing of another shop', async () => {
    const beta = await warnings(await harness.token('qa', 'beta'))
    expect(beta).toMatchObject({ signals: 0, welds: 0, warnings: [] })
    expect(beta.newest).toBe('2026-10-04T08:00:00.000Z')
  })

  it('AC19.4 shows what was done before, this cell first and two at most, to this visitor alone', async () => {
    const { robot, sensor, cobot } = fixture.cells
    await close(robot, 'Contact tip of this cell')
    await close(sensor, 'Older fix elsewhere')
    await close(cobot, 'Newer fix elsewhere')
    await close(robot, 'About lost readings', 'not_verifiable')
    const [warning] = (await warnings()).warnings
    expect(warning?.fixedBefore).toMatchObject([
      { factor: { dimension: 'cell', cell: { id: robot.id } }, note: 'Contact tip of this cell' },
      { factor: { dimension: 'cell', cell: { id: cobot.id } }, note: 'Newer fix elsewhere' },
    ])
    const [forOthers] = (await warnings(await harness.token('manager'))).warnings
    expect(forOthers?.fixedBefore).toEqual([])
  })
})
