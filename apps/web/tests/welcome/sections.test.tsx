import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { HowItWorks } from '../../src/features/welcome/HowItWorks.tsx'
import { Problems } from '../../src/features/welcome/Problems.tsx'

describe('sections of the first page', () => {
  it('names each problem, what makes it real, and what is done about it', () => {
    render(<Problems />)
    const problems = within(screen.getByRole('region', { name: 'Six real problems it solves' }))
    const cards = problems.getAllByRole('listitem')
    expect(cards).toHaveLength(6)
    for (const card of cards) {
      expect(within(card).getByRole('heading', { level: 3 })).toHaveTextContent(/\S/)
      const [fact, answer, ...rest] = within(card).getAllByRole('paragraph')
      expect(fact).toHaveTextContent(/\S/)
      expect(answer).toHaveTextContent(/\S/)
      expect(rest).toEqual([])
    }
  })

  it('AC13.5 links every figure to its public source', () => {
    render(<Problems />)
    const facts = screen
      .getAllByRole('listitem')
      .map((card) => within(card).getAllByRole('paragraph')[0])
      .filter((fact) => fact && /\d/.test(fact.textContent))
    expect(facts).toHaveLength(5)
    for (const fact of facts) {
      if (!fact) throw new Error('A card without a fact')
      const source = within(fact).getByRole('link')
      expect(source).toHaveAttribute('href', expect.stringMatching(/^https:\/\//))
      expect(source).toHaveAttribute('target', '_blank')
    }
  })

  it('shows the path of a record as ordered steps, from the cell to a person', () => {
    render(<HowItWorks />)
    const steps = within(screen.getByRole('region', { name: 'From the arc to a decision' })).getByRole('list')
    expect(steps.tagName).toBe('OL')
    expect(
      within(steps)
        .getAllByRole('heading')
        .map((heading) => heading.textContent),
    ).toEqual([
      'A robot cell records',
      'The API takes it in',
      'Rules check it',
      'The queue sorts it',
      'A person decides',
    ])
  })

  it('D11 gives no verdict on a weld', () => {
    const { container } = render(
      <>
        <Problems />
        <HowItWorks />
      </>,
    )
    const words = container.textContent.toLowerCase().split(/\W+/)
    for (const verdict of ['good', 'bad', 'pass', 'passed', 'fail', 'failed', 'ok']) {
      expect(words).not.toContain(verdict)
    }
  })
})
