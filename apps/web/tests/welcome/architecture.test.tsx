import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Architecture } from '../../src/features/welcome/Architecture.tsx'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../../../..', path), 'utf8')

const RUNNING = ['CloudFront', 'S3', 'API Gateway', 'Lambda', 'RDS', 'EventBridge']
const ADDED = [
  'company account',
  'gateway at each robot cell',
  'SQS',
  'standby',
  'CloudWatch',
  'web firewall',
]

describe('how I architected it', () => {
  it('AC12.1 switches the map with the keyboard, and what a screen reader says about it', async () => {
    const user = userEvent.setup()
    render(<Architecture />)
    // Icons have no image role, so the map is the only picture.
    const map = screen.getByRole('img')
    const today = screen.getByRole('radio', { name: 'Today' })
    const company = screen.getByRole('radio', { name: 'At a company' })
    expect(today).toBeChecked()
    for (const part of RUNNING) expect(map).toHaveAccessibleName(new RegExp(part))
    for (const part of ADDED) expect(map).not.toHaveAccessibleName(new RegExp(part))

    await user.tab()
    expect(today).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(company).toBeChecked()
    expect(screen.getByText('What is blue is new.')).toBeVisible()
    for (const part of ADDED) expect(map).toHaveAccessibleName(new RegExp(part))

    await user.click(today)
    expect(company).not.toBeChecked()
    expect(screen.getByText('This is what runs now.')).toBeVisible()
    expect(map).not.toHaveAccessibleName(/SQS/)
  })

  it('AC12.1 says for each limit what is today and what is at a company, in five words at most', () => {
    render(<Architecture />)
    const lines = screen.getAllByRole('listitem').map((line) => line.textContent)
    expect(lines).toHaveLength(6)
    for (const line of lines) {
      const cells = /^(.+)Today: (.+)At a company: (.+)$/.exec(line)?.slice(1) ?? []
      expect(cells).toHaveLength(3)
      for (const cell of cells) expect(cell.split(/\s/).length).toBeLessThanOrEqual(5)
    }
  })

  it('AC13.5 takes the figures of the limits from the measurements', () => {
    render(<Architecture />)
    const scaling = read('docs/scaling.md')
    const days = /^\| Disk \| 20 GB \| (\d+) days of readings from eleven robots/m.exec(scaling)?.[1]
    expect(screen.getByText(`Full after ${days} days`)).toBeVisible()

    // One reader, 95th percentile, ten times the welds: every weld counted, then the daily totals.
    const overview = /^\| Overview, all time \| [\d /]+ \| \d+ \/ (\d+) \| \d+ \/ (\d+) /m.exec(scaling)
    const [counted, daily] = (overview?.slice(1) ?? []).map((ms) =>
      Number((Number(ms) / 1000).toPrecision(1)),
    )
    expect(screen.getByText(`Overview takes ${counted} s`)).toBeVisible()
    expect(screen.getByText(`${daily} s with daily totals`)).toBeVisible()
  })

  it('says that thresholds are shared today, and that an engineer approves what is suggested', () => {
    render(<Architecture />)
    expect(screen.getByText(/the same for all shops today, and set per company later/)).toBeVisible()
    expect(screen.getByText(/playbook drafts .+ approved by an engineer/)).toBeVisible()
  })

  it('AC13.5 shows as running what the template holds, and as new what it does not', () => {
    const template = read('infra/template.yaml')
    for (const type of [
      'CloudFront::Distribution',
      'S3::Bucket',
      'ApiGatewayV2::Api',
      'Serverless::Function',
      'RDS::DBInstance',
      'Events::Rule',
    ]) {
      expect(template).toContain(`Type: AWS::${type}`)
    }
    expect(template).toContain("AllocatedStorage: '20'")
    expect(template).toContain('PubliclyAccessible: false')
    expect(template).toContain('MultiAZ: false')
    expect(template).not.toMatch(/Type: AWS::(SQS|WAFv2|CloudWatch::Alarm|Cognito)/)
  })

  it('AC13.5 leads to the chapter that explains the limits', () => {
    render(<Architecture />)
    const link = screen.getByRole<HTMLAnchorElement>('link', { name: /^All limits and what they mean/ })
    const { pathname, hash } = new URL(link.href)
    expect(pathname).toMatch(/\/infra\/README\.md$/)
    const chapters = [...read('infra/README.md').matchAll(/^## (.+)$/gm)].map(([, title = '']) => title)
    expect(chapters.map((title) => `#${title.toLowerCase().replaceAll(' ', '-')}`)).toContain(hash)
  })
})
