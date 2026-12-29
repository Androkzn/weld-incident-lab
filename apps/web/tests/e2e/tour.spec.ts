import { expect, test, type Locator, type Page } from '@playwright/test'
import type { Role } from '@weld/contracts'
import { TOURS } from '../../src/tour/scripts.ts'
import { ROLE_LABEL } from '../../src/ui/vocabulary.ts'
import { WIRE } from './wire-batch.ts'

/*
 * The guided tours against the running system. A stop is known by what is said there, taken from the
 * script itself, so that new words or another order need no change here.
 */

const SHOWCASE = 'W-990001'

/** The control bar and, at the end, the last card: on screen for as long as there is a tour. */
const controls = (page: Page) => page.getByRole('region', { name: /tour/i })
const next = (page: Page) => controls(page).getByRole('button', { name: /next/i })
const skip = (page: Page) => controls(page).getByRole('button', { name: /skip/i })
const yourTurn = (page: Page) => page.getByRole('heading', { name: 'Your turn' })

/** The one tab marked as current. A second one would fail the test. */
const currentTab = (page: Page) =>
  page.getByRole('navigation', { name: 'Main' }).locator('[aria-current="page"]')
const firstWeld = (page: Page) =>
  page.getByRole('table', { name: 'Welds in review order' }).getByRole('link').first()
const weldHeading = (page: Page, weldNo: string) =>
  page.getByRole('heading', { level: 1, name: `Weld ${weldNo}` })

/** Chooses a role on the first page, which is also where the address of a weld leads without a session. */
async function chooseRole(page: Page, role: Role, address = '/') {
  await page.goto(address)
  await page.getByRole('button', { name: `Sign in as ${ROLE_LABEL[role]}` }).click()
}

/**
 * Goes on with "Next", from the stop the tour is at to the one with this mark, or to the visitor's turn.
 * A stop whose words are not on the page is behind, or the record does not have what it is about.
 * Returns the words of the stop reached. They are on the page before the pointer arrives (see canBeRead).
 */
async function goOn(page: Page, role: Role, until?: string): Promise<Locator> {
  const words = TOURS[role].map(({ text }) => page.getByText(text))
  const someWords = words.reduce((any, one) => any.or(one), yourTurn(page))
  for (const { mark, text } of TOURS[role]) {
    await expect(someWords).toBeVisible()
    if (!(await page.getByText(text).isVisible())) continue
    if (mark === until) return page.getByText(text)
    await next(page).click()
  }
  if (until) throw new Error(`The tour has passed over the stop "${until}"`)
  await expect(yourTurn(page)).toBeVisible()
  return yourTurn(page)
}

/** The pointer and the light have arrived, and the words appear. Words at opacity 0 count as visible. */
const canBeRead = (words: Locator) => expect(words).toHaveCSS('opacity', '1')

/** A press on whatever is on top there. click() would scroll the element out from under a cover first. */
async function pressAt(page: Page, element: Locator) {
  const box = await element.boundingBox()
  if (!box) throw new Error('There is nothing to press')
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

/** AC15.4: what a tour leaves to the visitor. Holds every decision that is sent and every file asked for. */
function visitorsOwn(page: Page): string[] {
  const seen: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (/\/(reviews|evidence-package)$/.test(pathname)) seen.push(`${request.method()} ${pathname}`)
  })
  page.on('download', (download) => seen.push(`download of ${download.suggestedFilename()}`))
  return seen
}

test("AC15.1 a role's tour starts by itself until it is skipped, again from the header, and not before a chosen weld", async ({
  page,
}) => {
  // They asked for this weld, so they get it at once, although they have had no tour yet.
  await chooseRole(page, 'qa', `/find/${SHOWCASE}`)
  await expect(weldHeading(page, SHOWCASE)).toBeVisible()
  await expect(controls(page)).toHaveCount(0)

  await chooseRole(page, 'qa')
  await expect(controls(page)).toHaveAccessibleName(new RegExp(ROLE_LABEL.qa, 'i'))
  await skip(page).click()

  await chooseRole(page, 'qa')
  await expect(firstWeld(page)).toBeVisible()
  await expect(controls(page)).toHaveCount(0)

  await page.getByRole('button', { name: 'Take the tour' }).click()
  await goOn(page, 'qa', 'patterns')
})

test("AC15.2 the quality engineer's tour opens the first weld, plays its clip and leaves the decision to the visitor", async ({
  page,
}) => {
  const own = visitorsOwn(page)
  await chooseRole(page, 'qa')
  await expect(currentTab(page)).toHaveText('Review queue')
  const weldNo = await firstWeld(page).innerText()

  await goOn(page, 'qa', 'weld-summary')
  await expect(weldHeading(page, weldNo)).toBeVisible()
  // A person is not as fast as this test: for them the signals are there before they are looked at.
  await expect(page.getByRole('slider', { name: 'Current over time' })).toBeVisible()
  await goOn(page, 'qa', 'infrared')
  await expect(page.getByRole('button', { name: 'Whole weld' })).toBeEnabled()
  await goOn(page, 'qa')

  // What the presses did is still there at the end, so none of them was made twice.
  await expect(page.getByRole('button', { name: 'Normal view' })).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Inspect' })).toBeChecked()
  const clip = page.locator('video')
  // Zooming moves the position too. Only playing leaves a played range, where the browser has the codec.
  if (await clip.evaluate((video: HTMLVideoElement) => video.canPlayType('video/mp4') !== '')) {
    await expect
      .poll(() => clip.evaluate((video: HTMLVideoElement) => video.played.length))
      .toBeGreaterThan(0)
  }

  await page.getByRole('button', { name: 'Explore on my own' }).click()
  await expect(yourTurn(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Record decision' })).toBeEnabled()
  expect(own).toEqual([])
  await page.reload()
  await expect(page.getByText('No decision recorded yet.')).toBeVisible()
})

test("AC15.2 AC16.8 the quality engineer's tour stops at the card of the wire batch", async ({ page }) => {
  await page.goto('/')
  await page.getByRole('radio', { name: 'Harbour Pipe Works' }).check()
  await page.getByRole('button', { name: `Sign in as ${ROLE_LABEL.qa}` }).click()
  await canBeRead(await goOn(page, 'qa', 'pattern-wire'))
  await expect(page.getByRole('heading', { name: `Wire batch ${WIRE.batch}` })).toBeInViewport()
  await goOn(page, 'qa', 'pattern-close')
})

test("AC15.2 the production manager's tour goes from the headline to the welds behind a number", async ({
  page,
}) => {
  await chooseRole(page, 'manager')
  await expect(currentTab(page)).toHaveText('Overview')
  const longerPeriod = page.waitForURL('**/overview?period=90d')
  await goOn(page, 'manager')
  await longerPeriod
  await expect(page).toHaveURL(/\/queue\?status=out_of_window&cellId=\d+&from=/)
  await expect(firstWeld(page)).toBeVisible()
})

test("AC15.2 the auditor's tour goes from a decision to the evidence behind it", async ({ page }) => {
  const own = visitorsOwn(page)
  await chooseRole(page, 'auditor')
  await expect(currentTab(page)).toHaveText('Decided welds')
  const weldNo = await firstWeld(page).innerText()
  await goOn(page, 'auditor')
  await expect(weldHeading(page, weldNo)).toBeVisible()
  await expect(page.getByRole('list', { name: 'Decision history' })).toBeVisible()
  // Zoomed in, unless the telemetry of this record has expired and there is nothing to zoom.
  const enabled = (name: string) => page.getByRole('button', { name }).isEnabled()
  expect(await enabled('Whole weld')).toBe(await enabled('Zoom to excursion'))
  expect(own).toEqual([])
})

test('AC15.2 the tour goes on by itself', async ({ page }) => {
  await chooseRole(page, 'manager')
  // The second stop is a press, and here nobody but the tour can have made it.
  await expect(page.getByRole('radio', { name: '90 days' })).toBeChecked({ timeout: 15_000 })
  await expect(controls(page)).toBeVisible()
})

test('AC15.3 a press on the page ends the tour and does its work', async ({ page }) => {
  await chooseRole(page, 'qa')
  await goOn(page, 'qa', 'weld-link')
  // Not uncheck(): the address holds the filters, so the box changes a moment after the click.
  await page.getByRole('checkbox', { name: 'Not verifiable' }).click()
  await expect(page).toHaveURL('/queue?status=out_of_window&review=unreviewed')
  await expect(controls(page)).toHaveCount(0)

  // And in the light: what the tour points at is what a visitor is most likely to press.
  await page.getByRole('button', { name: 'Take the tour' }).click()
  await canBeRead(await goOn(page, 'qa', 'weld-link'))
  const weldNo = await firstWeld(page).innerText()
  await pressAt(page, firstWeld(page))
  await expect(weldHeading(page, weldNo)).toBeVisible()
  await expect(controls(page)).toHaveCount(0)
})

test('AC15.3 "Skip tour" and Escape leave the visitor on the same page, with everything usable', async ({
  page,
}) => {
  await chooseRole(page, 'qa')
  await goOn(page, 'qa', 'weld-summary')
  const address = page.url()
  await skip(page).click()
  await expect(controls(page)).toHaveCount(0)
  await page.getByRole('radio', { name: 'Accept record' }).check()
  await expect(page.getByRole('button', { name: 'Record decision' })).toBeEnabled()
  await expect(page).toHaveURL(address)

  await page.getByRole('button', { name: 'Take the tour' }).click()
  await goOn(page, 'qa', 'weld-link')
  await page.keyboard.press('Escape')
  await expect(controls(page)).toHaveCount(0)
  await expect(firstWeld(page)).toBeVisible()
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('AC15.3 every stop fits the window and can be skipped', async ({ page }) => {
    // Without motion no stop passes while it is looked at.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await chooseRole(page, 'qa')
    // The first shop has too few welds for a pattern in this suite, so nothing has these two marks.
    const absent = ['pattern-wire', 'pattern-close']
    for (const { mark } of TOURS.qa.filter((stop) => !absent.includes(stop.mark))) {
      const words = await goOn(page, 'qa', mark)
      await canBeRead(words)
      const bubble = words.locator('..')
      await expect(bubble).toBeInViewport({ ratio: 1 })
      await expect(controls(page)).toBeInViewport({ ratio: 1 })
      await skip(page).tap({ trial: true })
    }
    await goOn(page, 'qa')
    await expect(controls(page)).toBeInViewport({ ratio: 1 })
  })
})

test('AC15.5 with reduced motion the tour waits for "Next"', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install()
  await chooseRole(page, 'manager')
  await goOn(page, 'manager', 'period-90d')
  // Twice the time of a whole tour.
  await page.clock.runFor('01:00')
  const ninetyDays = page.getByRole('radio', { name: '90 days' })
  await expect(ninetyDays).not.toBeChecked()
  await next(page).click()
  await expect(ninetyDays).toBeChecked()
})
