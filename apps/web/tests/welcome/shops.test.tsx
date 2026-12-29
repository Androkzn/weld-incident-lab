import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { buildReferenceData } from '../../../../tools/synth/src/reference.ts'
import { Shops } from '../../src/features/welcome/Shops.tsx'
import { shopProfile } from '../../src/ui/shops.ts'

const TENANTS = [
  { slug: 'harbour', name: 'Harbour Pipe Works' },
  { slug: 'northline', name: 'Northline Fabrication' },
]

const DATASET = {
  tenants: [
    { slug: 'harbour', cells: 4, welds: 77_000, flagged: 4_600 },
    { slug: 'northline', cells: 7, welds: 133_000, flagged: 12_100 },
  ],
  samples: 22_976_668,
}

function renderShops(props: Partial<Parameters<typeof Shops>[0]> = {}) {
  const onEnter = vi.fn()
  render(<Shops tenants={TENANTS} dataset={DATASET} busy={false} onEnter={onEnter} {...props} />)
  const card = (name: string) => {
    const item = screen.getByRole('heading', { name }).closest('li')
    if (!item) throw new Error(`No card for ${name}`)
    return within(item)
  }
  return { onEnter, card }
}

/** The hour of an instant on the clock of a shop. */
const hourIn = (timeZone: string, instant: number): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(instant)

describe('the shops on the first page', () => {
  it('gives the reasons for two shops, each with a line per shop', () => {
    renderShops()
    const reason = (title: string) => {
      const item = screen.getByRole('heading', { name: title }).closest('li')
      return [...(item?.querySelectorAll('dl > div') ?? [])].map((line) => line.textContent)
    }
    expect(reason('Their limits differ')).toEqual(['Harbour160 to 200 A', 'Northline230 to 270 A'])
    expect(reason('Their records must never mix')).toEqual(['Harbournot found', 'Northlinefinds W-990001'])
    expect(reason('Their days differ')).toEqual(['HarbourHalifax time', 'NorthlineVancouver time'])
  })

  it('names the industry of each shop and its own figures', () => {
    const { card } = renderShops()
    const ships = card('Harbour Pipe Works')
    expect(ships.getByText('Shipbuilding')).toBeInTheDocument()
    expect(ships.getByText('77,000')).toBeInTheDocument()

    const cooling = card('Northline Fabrication')
    expect(cooling.getByText('Data-centre cooling')).toBeInTheDocument()
    expect(cooling.getByText('133,000')).toBeInTheDocument()
  })

  it('opens the shop whose button was pressed', async () => {
    const { onEnter, card } = renderShops()
    await userEvent.click(card('Harbour Pipe Works').getByRole('button', { name: 'Look into this shop' }))
    expect(onEnter).toHaveBeenCalledExactlyOnceWith('manager', { shop: 'harbour' })
  })

  it('works without figures and with a shop it has no description for', () => {
    const { card } = renderShops({
      dataset: undefined,
      tenants: [{ slug: 'beta', name: 'Beta Fabrication' }],
    })
    const unknown = card('Beta Fabrication')
    expect(unknown.queryByText('weld records')).not.toBeInTheDocument()
    expect(unknown.getByRole('button', { name: 'Look into this shop' })).toBeEnabled()
  })

  it('says about each shop only what the generated data holds', () => {
    const { tenants, procedures } = buildReferenceData()
    for (const { slug, timeZone } of tenants) {
      const profile = shopProfile(slug)
      if (!profile) throw new Error(`No description for ${slug}`)
      const { procedure: code, weld, min, max } = profile.current
      const procedure = procedures.find((candidate) => candidate.tenant === slug && candidate.code === code)
      expect(procedure?.description.toLowerCase()).toContain(weld.toLowerCase())
      expect(procedure?.windows).toContainEqual({ state: 'steady', parameter: 'current', min, max })
      expect(profile.timeZone).toBe(timeZone)
      expect(hourIn(timeZone, Date.UTC(2026, 6, 1, profile.midnight))).toBe('00')
    }
  })

  it('has an example current that only one of the two shops allows', () => {
    renderShops()
    expect(screen.getByText(/^A current of 250 A is inside the limits/)).toBeInTheDocument()
    const allows = (slug: string) => {
      const { min, max } = shopProfile(slug)?.current ?? { min: 0, max: 0 }
      return min <= 250 && 250 <= max
    }
    expect([allows('northline'), allows('harbour')]).toEqual([true, false])
  })
})
