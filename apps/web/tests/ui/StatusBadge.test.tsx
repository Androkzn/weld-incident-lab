import { ParameterStatus } from '@weld/contracts'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { StatusBadge } from '../../src/ui/StatusBadge.tsx'
import { StatusLegend } from '../../src/ui/StatusLegend.tsx'
import { DECISION_LABEL, STATUS_LABEL, STATUS_MEANING, WINDOW_MEANING } from '../../src/ui/vocabulary.ts'

describe('StatusBadge', () => {
  it('AC1.4 names the status in words, not by colour alone', () => {
    render(<StatusBadge status="not_verifiable" />)
    expect(screen.getByText('Not verifiable')).toBeInTheDocument()
  })

  it('AC1.4 gives every status a shape of its own', () => {
    const shapes = ParameterStatus.options.map((status) => {
      const { container } = render(<StatusBadge status={status} />)
      return container.querySelector('svg path')?.getAttribute('d')
    })
    expect(new Set(shapes).size).toBe(ParameterStatus.options.length)
  })

  it('D11 no status or decision label reads as a quality verdict', () => {
    const words = [STATUS_LABEL, STATUS_MEANING, DECISION_LABEL]
      .flatMap((texts) => Object.values(texts))
      .join(' ')
      .toLowerCase()
    for (const verdict of ['good', 'bad', 'pass', 'fail', 'ok']) {
      expect(words.split(/\W+/)).not.toContain(verdict)
    }
    expect(STATUS_MEANING.in_window).toMatch(/not a quality verdict/i)
  })
})

describe('StatusLegend', () => {
  it('AC12.2 says in words what a window is and what each status means', () => {
    render(<StatusLegend />)
    const legend = within(screen.getByRole('list', { name: 'What the statuses mean' }))
    expect(legend.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      `Window${WINDOW_MEANING}`,
      `Out of window${STATUS_MEANING.out_of_window}`,
      `Not verifiable${STATUS_MEANING.not_verifiable}`,
      `In window${STATUS_MEANING.in_window}`,
    ])
  })
})
