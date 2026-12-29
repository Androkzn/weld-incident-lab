import { render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FACTS } from '../../src/features/welcome/facts.ts'
import { Technology } from '../../src/features/welcome/Technology.tsx'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../../../..', path), 'utf8')

describe('the details, part by part', () => {
  it('names each part, its role and the three strongest points', () => {
    render(<Technology />)
    const section = within(screen.getByRole('region', { name: 'The details, part by part' }))
    const parts = section.getAllByRole('heading', { level: 3 })
    expect(parts.map((heading) => heading.textContent)).toEqual([
      'AWS',
      'Node.js and Fastify',
      'PostgreSQL 17',
      'React and TypeScript',
      'Tests and delivery',
      'Working method',
    ])
    for (const card of section
      .getAllByRole('listitem')
      .filter((item) => within(item).queryByRole('heading'))) {
      expect(within(card).getAllByRole('listitem')).toHaveLength(3)
    }
    expect(section.getByText(new RegExp(`^${FACTS.tests.replace('+', '\\+')} automated tests`))).toBeVisible()
    expect(section.getByText(new RegExp(`replays ${FACTS.faults} shop-floor faults`))).toBeVisible()
    // Development helpers here would read as if the system were not the real thing.
    expect(section.queryByText(/mock|docker|demo/i)).toBeNull()
  })

  it('AC12.1 leaves the logos out for a screen reader', () => {
    render(<Technology />)
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('AC13.5 claims only what the repository holds', () => {
    const packages = ['package.json', 'apps/web/package.json', 'apps/api/package.json'].map(read).join()
    for (const name of [
      'react',
      'typescript',
      'fastify',
      'vite',
      '@reduxjs/toolkit',
      'zod',
      'vitest',
      '@playwright/test',
    ]) {
      expect(packages).toContain(`"${name}":`)
    }

    const criteria = read('docs/spec.md').match(/^- \*\*AC\d+\.\d+\*\*/gm)
    expect(criteria?.length).toBeGreaterThan(50)
    const performance = read('docs/performance.md')
    expect(performance).toContain('The slowest queue page was 34 ms at p95')
    expect(performance).toMatch(/\| weld \| 210,000 \|/)
  })
})
