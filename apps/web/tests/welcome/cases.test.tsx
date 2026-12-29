import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { generateWelds, PROFILE_PLAN, SHOWCASE } from '../../../../tools/synth/src/index.ts'
import { Cases } from '../../src/features/welcome/Cases.tsx'
import { CASES, CASES_SHOP } from '../../src/features/welcome/cases.ts'
import { STATUS_LABEL } from '../../src/ui/vocabulary.ts'

const { welds: total } = PROFILE_PLAN.ci
const generated = new Map(
  [
    ...generateWelds({
      profile: 'ci',
      seed: 2026,
      now: new Date('2026-12-28T00:00:00Z'),
      range: { from: total - SHOWCASE.length, to: total },
    }),
  ].map((weld) => [weld.weldNo, weld]),
)

describe('AC13.1 the seven cases', () => {
  it('shows every prepared weld', () => {
    expect(CASES.map(({ weldNo }) => weldNo)).toEqual(SHOWCASE.map(({ weldNo }) => weldNo))
    expect(new Set(SHOWCASE.map(({ tenant }) => tenant))).toEqual(new Set([CASES_SHOP]))
  })

  it.each(CASES)('says the statuses of $weldNo as the generated data has them', ({ weldNo, statuses }) => {
    const weld = generated.get(weldNo)
    if (!weld) throw new Error(`${weldNo} is not generated`)
    expect(statuses).toEqual([...new Set([weld.expectedStatusAtClose, weld.expectedStatus])])
  })

  it('draws the camera cases as they are recorded', () => {
    const offset = (picture: string) => {
      const weldNo = CASES.find((entry) => entry.picture === picture)?.weldNo ?? ''
      return generated.get(weldNo)?.video?.offsetMs
    }
    expect(offset('camera_offset')).toBe(180)
    expect(offset('camera_unknown')).toBeNull()
    expect(offset('drop')).toBe(0)
  })

  it('opens the weld of a card and the whole queue', async () => {
    const onEnter = vi.fn()
    const user = userEvent.setup()
    render(<Cases dataset={undefined} busy={false} onEnter={onEnter} />)

    const late = screen
      .getAllByRole('listitem')
      .find((card) => within(card).queryByRole('heading', { name: 'The missing readings arrive late' }))
    if (!late) throw new Error('No card for the late data')
    expect(late).toHaveTextContent(`${STATUS_LABEL.not_verifiable}then${STATUS_LABEL.out_of_window}`)
    await user.click(within(late).getByRole('button', { name: 'Open W-990006' }))
    expect(onEnter).toHaveBeenLastCalledWith('qa', { path: '/find/W-990006', shop: CASES_SHOP })

    await user.click(screen.getByRole('button', { name: 'Open the queue' }))
    expect(onEnter).toHaveBeenLastCalledWith('qa')
  })
})
