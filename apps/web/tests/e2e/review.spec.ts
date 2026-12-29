import { webcrypto } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { DemoDataset, Role, ROUTES, SignedEvidencePackage } from '@weld/contracts'
import { SKIPPED_KEY } from '../../src/tour/skipped.ts'
import { WIRE } from './wire-batch.ts'

/** The first showcase record: a current excursion with a clip. */
const SHOWCASE = 'W-990001'
const DEFAULT_VIEW = '/queue?status=out_of_window%2Cnot_verifiable&review=unreviewed'

async function signIn(page: Page, role: 'Quality engineer' | 'Production manager' | 'Auditor') {
  await page.goto('/')
  await page.getByRole('button', { name: `Sign in as ${role}` }).click()
  await expect(accountMenu(page)).toContainText(role)
}

const accountMenu = (page: Page) => page.getByRole('button', { name: /^Viewing as/ })

const weldLink = (page: Page, weldNo: string) => page.getByRole('link', { name: weldNo, exact: true })

async function openWeld(page: Page, weldNo: string) {
  await page.goto(`/queue?find=${weldNo}`)
  await weldLink(page, weldNo).click()
  await expect(page.getByRole('heading', { level: 1, name: `Weld ${weldNo}` })).toBeVisible()
}

/** Moves focus with Tab only, as someone without a pointer would. */
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let presses = 0; presses < 120; presses += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('The element cannot be reached with the Tab key')
}

// The guided tours have tests of their own (tour.spec.ts). Here the page moves only when the test does.
test.beforeEach(async ({ page }) => {
  const seen: [string, string] = [SKIPPED_KEY, Role.options.join(',')]
  await page.addInitScript(([key, roles]) => sessionStorage.setItem(key, roles), seen)
})

test('AC4.1 qa opens the queue, seeks from the chart and records a decision', async ({ page }) => {
  await signIn(page, 'Quality engineer')
  await expect(page).toHaveURL(DEFAULT_VIEW)
  await weldLink(page, SHOWCASE).click()

  const cursor = page.getByRole('slider', { name: 'Current over time' })
  await expect(cursor).toHaveAttribute('aria-valuenow', '0')
  await page
    .getByRole('button', { name: /^Go to current excursion/ })
    .first()
    .click()
  await expect(cursor).not.toHaveAttribute('aria-valuenow', '0')

  await page.getByRole('radio', { name: 'Accept record' }).check()
  await page.getByRole('textbox', { name: 'Note' }).fill('Checked in the end-to-end run.')
  await page.getByRole('button', { name: 'Record decision' }).click()
  await expect(page.getByText('Decision recorded.')).toBeVisible()
  const history = page.getByRole('list', { name: 'Decision history' })
  await expect(history).toContainText('Accept record')
  await expect(history).toContainText('Checked in the end-to-end run.')

  await page.getByRole('link', { name: 'Back to the review queue' }).click()
  await expect(page).toHaveURL(DEFAULT_VIEW)
  await expect(page.getByRole('table', { name: 'Welds in review order' })).toBeVisible()
  await expect(weldLink(page, SHOWCASE)).toHaveCount(0)
})

test('AC6.3 a manager cannot decide or export', async ({ page }) => {
  await signIn(page, 'Production manager')
  await expect(page).toHaveURL('/overview')
  await openWeld(page, SHOWCASE)
  await expect(page.getByRole('heading', { name: 'Decision' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Record decision' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Export evidence package' })).toHaveCount(0)
})

test('AC5.3 an auditor exports a package that verifies with the published keys', async ({ page }) => {
  await signIn(page, 'Auditor')
  await openWeld(page, SHOWCASE)
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export evidence package' }).click()
  const download = await downloading
  const text = await readFile(await download.path(), 'utf8')
  const signed = SignedEvidencePackage.parse(JSON.parse(text))
  expect(signed.document.weld.weldNo).toBe(SHOWCASE)

  const [header = '', payload = '', signature = ''] = signed.jws.split('.')
  const published: unknown = await (await page.request.get('/.well-known/jwks.json')).json()
  const { keys } = published as { keys: webcrypto.JsonWebKey[] }
  const [key] = keys
  if (!key) throw new Error('No published key')
  const algorithm = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' }
  const verified = await webcrypto.subtle.verify(
    algorithm,
    await webcrypto.subtle.importKey('jwk', key, algorithm, false, ['verify']),
    Buffer.from(signature, 'base64url'),
    Buffer.from(`${header}.${payload}`),
  )
  expect(verified).toBe(true)
  const signedContent: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  expect(SignedEvidencePackage.shape.document.parse(signedContent)).toEqual(signed.document)
})

test('AC1.2 a link with filters survives a reload', async ({ page }) => {
  await signIn(page, 'Quality engineer')
  const address = '/queue?status=not_verifiable&review=unreviewed&hasVideo=false'
  await page.goto(address)
  const status = page.getByRole('checkbox', { name: 'Not verifiable' })
  await expect(status).toBeChecked()
  await page.reload()
  await expect(page).toHaveURL(address)
  await expect(status).toBeChecked()
  await expect(page.getByRole('checkbox', { name: 'Out of window' })).not.toBeChecked()
})

test('AC16.3 AC16.8 the card of a wire batch opens exactly the welds it counts', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('radio', { name: 'Harbour Pipe Works' }).check()
  await page.getByRole('button', { name: 'Sign in as Quality engineer' }).click()

  // No cell is named: the welds of the batch are spread over all of them.
  const patterns = page.getByRole('region', { name: 'What the flagged welds have in common' })
  await expect(patterns.getByRole('article')).toHaveCount(1)
  const card = patterns.getByRole('article', { name: `Wire batch ${WIRE.batch}` })
  await expect(card).toContainText('cells, one wire batch')
  await expect(card).toContainText(`in ${WIRE.flagged} of ${WIRE.welds} welds`)
  await card.getByRole('link', { name: `Open these ${WIRE.flagged} welds` }).click()

  await expect(page).toHaveURL((url) => {
    const { searchParams } = url
    return (
      searchParams.get('wire') === WIRE.batch &&
      searchParams.get('finding') === 'current' &&
      searchParams.get('status') === 'out_of_window'
    )
  })
  const table = page.getByRole('table', { name: 'Welds in review order' })
  await expect(table.getByRole('link', { name: /^W-/ })).toHaveCount(WIRE.flagged)
  await expect(table.getByRole('link', { name: /^W-97\d+$/ })).toHaveCount(WIRE.flagged)
})

test('AC13.1 the first page gives the scale of the data and opens its example', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Which robot welds need a person?')
  const { tenants } = DemoDataset.parse(await (await page.request.get(ROUTES.demoDataset)).json())
  const welds = tenants.reduce((sum, tenant) => sum + tenant.welds, 0)
  await expect(page.getByLabel('The data in figures')).toContainText(welds.toLocaleString('en-US'))

  await page.getByRole('button', { name: 'Open this weld' }).click()
  await expect(page.getByRole('heading', { level: 1, name: `Weld ${SHOWCASE}` })).toBeVisible()
})

test('AC13.2 the moving example can be stopped and does not start where motion is unwanted', async ({
  page,
}) => {
  const paused = () => page.locator('video').evaluate((video: HTMLVideoElement) => video.paused)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Play the example' })).toBeVisible()
  expect(await paused()).toBe(true)

  const decoder = await page.evaluate(() => document.createElement('video').canPlayType('video/mp4'))
  test.skip(decoder === '', 'This browser cannot play the clip')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.reload()
  await page.getByRole('button', { name: 'Pause the example' }).click()
  await expect(page.getByRole('button', { name: 'Play the example' })).toBeVisible()
  expect(await paused()).toBe(true)
})

test('AC13.3 the account menu changes the role and the shop without signing out', async ({ page }) => {
  await signIn(page, 'Production manager')
  await page.goto(`/find/${SHOWCASE}`)
  const weld = page.getByRole('heading', { level: 1, name: `Weld ${SHOWCASE}` })
  await expect(weld).toBeVisible()
  await expect(page.getByRole('button', { name: 'Record decision' })).toHaveCount(0)

  await accountMenu(page).click()
  await page.getByRole('group', { name: 'View as' }).getByRole('button', { name: 'Quality engineer' }).click()
  await expect(page).toHaveURL(DEFAULT_VIEW)
  await expect(accountMenu(page)).toContainText('Quality engineer')
  await page.goto(`/find/${SHOWCASE}`)
  await expect(weld).toBeVisible()
  await expect(page.getByRole('button', { name: 'Record decision' })).toBeVisible()

  await accountMenu(page).click()
  await page.getByRole('group', { name: 'Shop' }).getByRole('button', { name: 'Harbour Pipe Works' }).click()
  await expect(page).toHaveURL(DEFAULT_VIEW)
  await expect(accountMenu(page)).toContainText('Harbour Pipe Works')
  // The other shop does not have this weld, so its address leads to an empty search.
  await page.goto(`/find/${SHOWCASE}`)
  await expect(page).toHaveURL(`/queue?find=${SHOWCASE}`)

  await accountMenu(page).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL('/')
  await expect(accountMenu(page)).toHaveCount(0)
})

test('AC14.5 the live test on the first page passes against the running system', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Go to live test' }).click()
  const liveTest = page.getByRole('region', { name: 'Live test' })
  await liveTest.getByRole('button', { name: 'Run the live test' }).click()
  await expect(liveTest.getByRole('button', { name: 'Run again' })).toBeVisible({ timeout: 20_000 })
  await liveTest.getByText('Technical checks', { exact: true }).click()
  // Before the summary: the sentence of a failed row says what went wrong.
  const checks = liveTest.getByRole('listitem')
  expect(await checks.filter({ hasText: 'Failed' }).allInnerTexts()).toEqual([])
  await expect(liveTest.getByRole('status')).toContainText('14 of 14 checks passed')
})

test('AC13.1 the shop is chosen before the role', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('radio', { name: 'Harbour Pipe Works' }).check()
  await page.getByRole('button', { name: 'Sign in as Production manager' }).click()
  await expect(page).toHaveURL('/overview')
  await expect(accountMenu(page)).toContainText('Harbour Pipe Works')
})

test('AC12.1 the keyboard alone gets from the first page to a weld', async ({ page }) => {
  await page.goto('/')
  await tabTo(page, page.getByRole('button', { name: 'Sign in as Quality engineer' }))
  await page.keyboard.press('Enter')
  const first = page.getByRole('table', { name: 'Welds in review order' }).getByRole('link').first()
  await tabTo(page, first)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: /^Weld / })).toBeVisible()
})

async function expectNoSidewaysScroll(page: Page, address: string) {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.waitForLoadState('networkidle')
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect.soft(overflow, `${address} scrolls sideways`).toBeLessThanOrEqual(0)
}

for (const width of [390, 1280]) {
  test(`AC12.1 no page scrolls sideways at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/')
    await expectNoSidewaysScroll(page, '/')
    await signIn(page, 'Quality engineer')
    await expectNoSidewaysScroll(page, '/queue')
    await accountMenu(page).click()
    await expectNoSidewaysScroll(page, 'the open account menu')

    for (const address of ['/', '/overview', '/queue?view=all', '/nothing-here']) {
      await page.goto(address)
      await expectNoSidewaysScroll(page, address)
    }
    await openWeld(page, SHOWCASE)
    await expectNoSidewaysScroll(page, 'weld detail')
  })
}
