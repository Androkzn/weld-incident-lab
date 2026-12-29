import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  expiredRaw,
  notVerifiable,
  outOfWindow,
  partialScope,
  revised,
  shareOutside,
  type Fixture,
} from '../../src/features/weld-detail/fixtures.ts'
import { WeldDetailView, type WeldDetailViewProps } from '../../src/features/weld-detail/index.tsx'

function show(fixture: Fixture, over: Partial<WeldDetailViewProps> = {}) {
  const props: WeldDetailViewProps = {
    detail: fixture.detail,
    signals: fixture.signals,
    zoom: null,
    onZoomChange: vi.fn(),
    canReview: true,
    canExport: true,
    onSubmitReview: vi.fn(() => Promise.resolve()),
    reviewPending: false,
    onExport: vi.fn(),
    ...over,
  }
  const view = render(<WeldDetailView {...props} />)
  return { ...view, props }
}

const chart = (name: string) => screen.getByRole('slider', { name: `${name} over time` })

const withOffset = (offsetMs: number | null): Fixture => ({
  ...outOfWindow,
  detail: { ...outOfWindow.detail, video: { url: '/media/showcase-pool.mp4', offsetMs } },
})

describe('header', () => {
  it('says why the weld is listed', () => {
    show(outOfWindow)
    expect(screen.getByRole('heading', { level: 1, name: 'Weld W-000101' })).toBeInTheDocument()
    expect(
      screen.getByText('Current was below its window for 1.5 s while steady: lowest 181 A, limit 205 A.'),
    ).toBeInTheDocument()
  })

  it('says why a parameter could not be verified', () => {
    show(notVerifiable)
    expect(
      screen.getByText('Voltage could not be verified from 0:03.0 to 0:03.5: samples are missing.'),
    ).toBeInTheDocument()
  })

  it('AC16.9 shows the wire batch of the weld', () => {
    show(outOfWindow)
    expect(screen.getByText('Wire batch').nextElementSibling).toHaveTextContent('WB-7702')
  })

  it('AC16.9 says that the wire batch was not recorded', () => {
    show({ ...outOfWindow, detail: { ...outOfWindow.detail, wireBatch: null } })
    expect(screen.getByText('Wire batch').nextElementSibling).toHaveTextContent('Not recorded')
  })

  it('AC3.6 lists every evaluation of a revised result', () => {
    show(revised)
    const list = within(screen.getByRole('region', { name: 'Evaluations' }))
    const items = list.getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('Evaluation 1, rule 2026.1Not verifiable2026-12-28 14:06')
    expect(items[1]).toHaveTextContent('Evaluation 2, rule 2026.1In window2026-12-28 15:00Current')
  })
})

describe('player', () => {
  it('AC3.5 warns about an offset of 180 ms with the measured value', () => {
    show(withOffset(180))
    expect(screen.getByText(/Measured camera offset is 180 ms/)).toBeInTheDocument()
  })

  it('AC3.5 states that an unknown offset was not measured', () => {
    show(withOffset(null))
    expect(screen.getByText(/offset was not measured.*may be misaligned/)).toBeInTheDocument()
  })

  it('AC3.5 does not warn for 40 ms', () => {
    show(withOffset(40))
    expect(screen.queryByText(/Measured camera offset is|offset was not measured/)).not.toBeInTheDocument()
  })

  it('says plainly that there is no clip', () => {
    show(notVerifiable)
    expect(screen.getByText(/No weld-pool clip/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Play' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Infrared view' })).not.toBeInTheDocument()
  })

  it('AC3.9 shows the clip in false colours on request, and says that they measure nothing', async () => {
    show(outOfWindow)
    const clip = screen.getByLabelText('Weld-pool clip')
    const toggle = screen.getByRole('button', { name: 'Infrared view' })
    expect(screen.queryByText(/not a measured temperature/)).not.toBeInTheDocument()
    await userEvent.click(toggle)
    // The button names the view it leads to, so the way back is as plain as the way in.
    expect(toggle).toHaveAccessibleName('Normal view')
    expect(clip.style.filter).toContain('#infrared')
    expect(screen.getByText('False colours by brightness, not a measured temperature.')).toBeInTheDocument()
    await userEvent.click(toggle)
    expect(toggle).toHaveAccessibleName('Infrared view')
    expect(clip.style.filter).toBe('')
    expect(screen.queryByText(/not a measured temperature/)).not.toBeInTheDocument()
  })
})

describe('signals', () => {
  it('AC3.2 a one-bucket spike reaches the drawn envelope', () => {
    show(outOfWindow)
    const plot = chart('Voltage')
    const points = [...plot.querySelectorAll('[data-kind="envelope"]')]
      .flatMap((polygon) => (polygon.getAttribute('points') ?? '').split(' '))
      .map((pair) => pair.split(',').map(Number))
    const highest = Math.min(...points.map(([, y = 0]) => y))
    const atSpike = points.filter(([, y]) => y === highest).map(([x]) => x)
    // The spike bucket runs from 2000 to 2100 ms on a 12 s weld, in a 1000 unit wide drawing.
    expect(atSpike).toEqual([(2000 / 12_000) * 1000, (2100 / 12_000) * 1000])
    const others = points.filter(([, y]) => y !== highest).map(([, y = 0]) => y)
    expect(Math.min(...others) - highest).toBeGreaterThan(20)
  })

  it('AC3.3 the window band follows the state timeline', () => {
    show(outOfWindow)
    const bands = [...chart('Current').querySelectorAll('[data-kind="window"]')].map(
      (band) => `${band.getAttribute('data-state')} ${band.getAttribute('data-min')}`,
    )
    expect(bands).toEqual(['steady 205', 'tack 225', 'steady 205', 'gap 185', 'steady 205'])
  })

  it('AC3.3 a marker seeks to its excursion and the readout follows', async () => {
    show(outOfWindow)
    await userEvent.click(screen.getByRole('button', { name: /Go to current excursion at 0:06\.0/ }))
    expect(chart('Current')).toHaveAttribute('aria-valuenow', '6000')
    expect(screen.getByTestId('readout-current')).toHaveTextContent('190 A · window 205–235 A')
  })

  it('breaks the envelope where samples are missing', () => {
    show(notVerifiable)
    expect(chart('Voltage').querySelectorAll('[data-kind="envelope"]')).toHaveLength(2)
    expect(chart('Voltage').querySelectorAll('[data-kind="missing"]')).toHaveLength(1)
    expect(chart('Current').querySelectorAll('[data-kind="envelope"]')).toHaveLength(1)
  })

  it('names unmeasured parameters and a missing state timeline without empty charts', () => {
    show(partialScope)
    expect(screen.getByText('Partial check')).toBeInTheDocument()
    expect(screen.getByText('Travel speed: not measured by this source.')).toBeInTheDocument()
    expect(screen.queryByRole('slider', { name: 'Travel speed over time' })).not.toBeInTheDocument()
    expect(screen.getByText('This source reports no state timeline.')).toBeInTheDocument()
  })

  it('says that raw telemetry has expired', () => {
    show(expiredRaw)
    expect(screen.getByText(/Raw telemetry has expired.*computed while it was available/)).toBeInTheDocument()
  })

  it('offers no zoom to an excursion whose telemetry has expired', () => {
    const { excursions } = outOfWindow.detail
    show({ ...expiredRaw, detail: { ...expiredRaw.detail, excursions } })
    expect(excursions).not.toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Zoom to excursion' })).toBeDisabled()
  })

  it('shows a loading state while signals are undefined', () => {
    show({ ...outOfWindow }, { signals: undefined })
    expect(screen.getByRole('status')).toHaveTextContent('Loading signals')
  })

  it('AC12.1 the chart works as a slider from the keyboard', () => {
    show(notVerifiable)
    const slider = chart('Current')
    const press = (key: string, shiftKey = false) => {
      act(() => {
        fireEvent.keyDown(slider, { key, shiftKey })
      })
      return slider.getAttribute('aria-valuenow')
    }
    expect(press('ArrowRight')).toBe('100')
    expect(press('ArrowRight', true)).toBe('1100')
    expect(press('ArrowLeft')).toBe('1000')
    expect(press('ArrowLeft', true)).toBe('0')
    expect(press('End')).toBe('12000')
    expect(press('Home')).toBe('0')
  })
})

describe('evidence', () => {
  it('AC3.4 lists each item with a word, its own icon and the reason', () => {
    show(outOfWindow)
    const items = within(screen.getByRole('region', { name: 'Evidence checklist' })).getAllByRole('listitem')
    expect(items).toHaveLength(outOfWindow.detail.evidence.length)
    const operator = items.find((item) => item.textContent?.startsWith('Operator'))
    expect(operator).toHaveTextContent('AbsentNo operator was recorded.')
    expect(operator?.querySelector('[data-icon="absent"]')).not.toBeNull()
    expect(screen.getByText('Estimated')).toBeInTheDocument()
  })
})

describe('decision', () => {
  it('AC4.1 offers three decisions and a note of up to 500 characters', async () => {
    show(outOfWindow)
    for (const name of ['Inspect', 'Accept record', 'Needs data']) {
      expect(screen.getByRole('radio', { name })).toBeInTheDocument()
    }
    const note = screen.getByRole('textbox', { name: 'Note' })
    expect(note).toHaveAttribute('maxlength', '500')
    await userEvent.type(note, 'abc')
    expect(screen.getByText('3 / 500')).toBeInTheDocument()
  })

  it('AC4.1 a role that cannot review is told so', () => {
    show(outOfWindow, { canReview: false, canExport: false })
    expect(screen.getByText('Your role can read decisions but not record them.')).toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Export/ })).not.toBeInTheDocument()
  })

  it('AC4.2 keeps every revision visible, newest first', () => {
    show(revised)
    const items = within(screen.getByRole('list', { name: 'Decision history' })).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('Accept recordRevision 2 on evaluation 2')
    expect(items[1]).toHaveTextContent('Needs dataRevision 1 on evaluation 1')
  })

  it('AC5.2 exports and says what the package is', async () => {
    const { props } = show(outOfWindow)
    expect(
      screen.getByText(/supporting process evidence, not a code-compliant weld record/),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Export evidence package' }))
    expect(props.onExport).toHaveBeenCalledOnce()
  })

  it('AC4.1 submits the decision and note, and confirms', async () => {
    const { props } = show(outOfWindow)
    const submit = screen.getByRole('button', { name: 'Record decision' })
    expect(submit).toBeDisabled()
    await userEvent.click(screen.getByRole('radio', { name: 'Inspect' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Note' }), 'Check the root')
    await userEvent.click(submit)
    expect(props.onSubmitReview).toHaveBeenCalledWith({ decision: 'inspect', note: 'Check the root' })
    expect(await screen.findByText('Decision recorded.')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Note' })).toHaveValue('')
  })

  it('shows that a decision is pending', () => {
    show(outOfWindow, { reviewPending: true })
    expect(screen.getByRole('button', { name: 'Recording…' })).toBeDisabled()
  })

  it('shows the rejection message and keeps what was typed', async () => {
    show(outOfWindow, { onSubmitReview: () => Promise.reject(new Error('The record changed. Reload it.')) })
    await userEvent.click(screen.getByRole('radio', { name: 'Needs data' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Note' }), 'late chunk')
    await userEvent.click(screen.getByRole('button', { name: 'Record decision' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The record changed. Reload it.')
    expect(screen.getByRole('textbox', { name: 'Note' })).toHaveValue('late chunk')
    expect(screen.getByRole('radio', { name: 'Needs data' })).toBeChecked()
  })
})

/** A chart 1200 px wide, so that 1 px is 10 ms of the 12 s weld. */
function measured(name: string) {
  const plot = chart(name)
  plot.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 1200, height: 120 })
  return plot
}

describe('share outside and unverified spans', () => {
  it('AC2.11 a parameter flagged by share alone says so in words and in the table', () => {
    show(shareOutside)
    expect(
      screen.getByText(
        'Current was outside its window 12 % of the time, in bursts too short to count one by one.',
      ),
    ).toBeInTheDocument()
    const table = within(screen.getByRole('table'))
    expect(table.getByRole('columnheader', { name: 'Share outside' })).toBeInTheDocument()
    expect(table.getByRole('row', { name: /^Current/ })).toHaveTextContent('12 %')
  })

  it('AC2.15 every unverified span is reported with its parameter, position and reason', () => {
    show(notVerifiable)
    const list = within(screen.getByRole('list', { name: 'Voltage: not verifiable' }))
    expect(list.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Not verifiable from 0:03.0 to 0:03.5: samples are missing.',
      'Not verifiable at 0:09.0: two different readings or states arrived for the same instant.',
    ])
    expect(screen.queryByRole('list', { name: 'Current: not verifiable' })).not.toBeInTheDocument()
  })

  it('AC3.8 spans are drawn on their own chart, down to one tick, and a marker seeks to each', async () => {
    show(notVerifiable)
    const drawn = [...chart('Voltage').querySelectorAll<HTMLElement>('[data-kind="unverified"]')]
    expect(drawn.map((span) => span.dataset.reason)).toEqual(['telemetry_gap', 'conflicting_samples'])
    expect(Number.parseFloat(drawn[1]?.style.width ?? '0')).toBeGreaterThan(0)
    expect(chart('Current').querySelector('[data-kind="unverified"]')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /unverified voltage span at 0:09\.0/ }))
    expect(chart('Voltage')).toHaveAttribute('aria-valuenow', '9000')
  })
})

describe('dragging and zooming', () => {
  it('AC3.1 a plain drag seeks', () => {
    const { props } = show(notVerifiable)
    const plot = measured('Current')
    fireEvent.pointerDown(plot, { clientX: 300 })
    expect(plot).toHaveAttribute('aria-valuenow', '3000')
    fireEvent.pointerMove(plot, { clientX: 450 })
    expect(plot).toHaveAttribute('aria-valuenow', '4500')
    fireEvent.pointerUp(plot, { clientX: 450 })
    fireEvent.pointerMove(plot, { clientX: 900 })
    expect(plot).toHaveAttribute('aria-valuenow', '4500')
    expect(props.onZoomChange).not.toHaveBeenCalled()
  })

  it('AC3.7 a Shift drag asks for the selected range', () => {
    const { props } = show(notVerifiable)
    const plot = measured('Current')
    fireEvent.pointerDown(plot, { clientX: 600, shiftKey: true })
    fireEvent.pointerMove(plot, { clientX: 300, shiftKey: true })
    expect(plot.querySelector('[data-kind="selection"]')).not.toBeNull()
    fireEvent.pointerUp(plot, { clientX: 300, shiftKey: true })
    expect(props.onZoomChange).toHaveBeenCalledWith({ fromMs: 3000, toMs: 6000 })
  })

  it('AC3.7 buttons zoom to the excursion and back to the whole weld', async () => {
    const { props, rerender } = show(outOfWindow)
    expect(screen.getByRole('button', { name: 'Whole weld' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Zoom to excursion' }))
    expect(props.onZoomChange).toHaveBeenLastCalledWith({ fromMs: 4500, toMs: 9000 })
    rerender(<WeldDetailView {...props} zoom={{ fromMs: 4500, toMs: 9000 }} />)
    await userEvent.click(screen.getByRole('button', { name: 'Whole weld' }))
    expect(props.onZoomChange).toHaveBeenLastCalledWith(null)
  })

  it('AC3.7 plus and minus zoom a focused chart', () => {
    const { props } = show(outOfWindow)
    fireEvent.keyDown(chart('Current'), { key: '+' })
    expect(props.onZoomChange).toHaveBeenLastCalledWith({ fromMs: 0, toMs: 6000 })
    fireEvent.keyDown(chart('Current'), { key: '-' })
    expect(props.onZoomChange).toHaveBeenLastCalledWith(null)
  })

  it('AC3.7 charts and strip share the range, and keys stay inside it', () => {
    const { props, rerender } = show(outOfWindow)
    const zoom = { fromMs: 4000, toMs: 6000 }
    rerender(<WeldDetailView {...props} zoom={zoom} />)
    for (const name of ['Current', 'Voltage']) {
      expect(chart(name)).toHaveAttribute('aria-valuemin', '4000')
      expect(chart(name)).toHaveAttribute('aria-valuemax', '6000')
      expect(chart(name).querySelector('[data-kind="envelope"]')).not.toBeNull()
    }
    const tack = document.querySelector<HTMLElement>('[data-state="tack"][style]')
    expect(tack?.style.left).toBe('0%')
    expect(tack?.style.width).toBe('50%')
    const plot = chart('Current')
    fireEvent.keyDown(plot, { key: 'ArrowRight' })
    expect(plot).toHaveAttribute('aria-valuenow', '4000')
    fireEvent.keyDown(plot, { key: 'End' })
    expect(plot).toHaveAttribute('aria-valuenow', '6000')
    fireEvent.keyDown(plot, { key: 'ArrowRight', shiftKey: true })
    expect(plot).toHaveAttribute('aria-valuenow', '6000')
  })
})

describe('outdated decision, digest and seek bar', () => {
  const outdated: Fixture = {
    ...revised,
    detail: { ...revised.detail, reviews: revised.detail.reviews.slice(0, 1) },
  }

  it('AC4.5 a decision on an earlier evaluation asks for a new one', () => {
    show(outdated)
    expect(screen.getByText(/evaluated again after the latest decision.*needs a new decision/)).toBeVisible()
  })

  it('AC4.5 a decision on the current evaluation does not', () => {
    show(revised)
    expect(screen.queryByText(/needs a new decision/)).not.toBeInTheDocument()
  })

  it('AC5.3 copies the whole digest from its short form', async () => {
    const user = userEvent.setup()
    show(outOfWindow)
    expect(screen.getByText('9f2c4e7a1b8d…')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Copy digest' }))
    expect(await navigator.clipboard.readText()).toBe(outOfWindow.detail.evaluation.samplesSha256)
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument()
  })

  it('AC12.1 the seek bar works from the keyboard', () => {
    show(notVerifiable)
    const bar = screen.getByRole('slider', { name: 'Seek' })
    const press = (key: string, shiftKey = false) => {
      fireEvent.keyDown(bar, { key, shiftKey })
      return bar.getAttribute('aria-valuetext')
    }
    expect(press('ArrowRight', true)).toBe('0:01.0 of 0:12.0')
    expect(press('ArrowRight')).toBe('0:01.1 of 0:12.0')
    expect(press('End')).toBe('0:12.0 of 0:12.0')
    expect(press('Home')).toBe('0:00.0 of 0:12.0')
  })
})
