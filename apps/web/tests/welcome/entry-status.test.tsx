import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { EntryPanel } from '../../src/features/welcome/EntryPanel.tsx'

it('keeps the example checks decorative and independent of live results', () => {
  render(<EntryPanel tenants={[]} tenant="" onTenantChange={vi.fn()} />)
  expect(screen.getByText('Running Now')).toBeVisible()
  expect(screen.getByText('Test it yourself')).toBeVisible()
  expect(screen.getByText(/preview of what your browser will test/)).toBeVisible()
  expect(screen.queryByRole('status')).toBeNull()
  for (const name of ['Speed', 'Shop-floor faults', 'Signed evidence', 'Access rights']) {
    const item = screen.getByText(name)
    expect(item).toBeVisible()
    expect(item).not.toHaveAttribute('data-state')
    expect(within(item).queryByRole('img')).toBeNull()
    expect(item.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  }
})

it('AC12.1 links to the live test controls so the visitor can choose the load before starting', async () => {
  const user = userEvent.setup()
  render(<EntryPanel tenants={[]} tenant="" onTenantChange={vi.fn()} />)
  const link = screen.getByRole('link', { name: 'Go to live test' })
  expect(link).toHaveAttribute('href', '#live-test')
  await user.tab({ shift: true })
  expect(link).toHaveFocus()
  expect(screen.queryByRole('button')).toBeNull()
})
