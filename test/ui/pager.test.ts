import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { dense } from './aircraft.ts'
import { aircraftOf, control, demo, openTablet, positionsOf, SIZES, type Tablet, until, useBrowser } from './harness.ts'

const view = await demo()

useBrowser()

const open = async (aircraft = view) => {
  const tablet = await openTablet()
  await tablet.ready(aircraft, positionsOf(aircraft))
  return tablet
}
const section = (tablet: Tablet) => tablet.page.locator('.rail [aria-current]').innerText()
const title = (tablet: Tablet) => tablet.page.locator('.tabs [aria-current], .tabs h1').innerText()
/** The page that fills the pager once it stands still, or nothing while it moves. */
const onScreen = (tablet: Tablet) =>
  tablet.page.locator('.pager').evaluate((pager) => {
    const index = pager.scrollLeft / pager.clientWidth
    return Number.isInteger(index) ? pager.children[index]?.getAttribute('aria-label') : null
  })
/**
 * The finger goes more than half a page and rests before it lifts, so that the distance decides and not the speed.
 * After a sudden stop at full speed Chrome turns back once in a hundred times on a busy computer.
 */
const swipe = async (tablet: Tablet, from: { x: number; y: number }, by: 600 | -600) => {
  await tablet.point('touchStart', from)
  for (let i = 1; i <= 10; i++) await tablet.point('touchMove', { x: from.x + (by * i) / 10, y: from.y })
  await setTimeout(100)
  await tablet.point('touchEnd')
}
const arrives = async (tablet: Tablet, name: string) => {
  await until(async () => (await onScreen(tablet)) === name, `the page ${name}`)
  assert.equal(await title(tablet), name)
}

test('the rail goes to the first page of a section, and tabs stand for its pages', async () => {
  const tablet = await open()
  const rail = tablet.page.locator('.rail button')
  assert.deepEqual(await tablet.page.locator('.rail button:enabled').allInnerTexts(), ['OVHD', 'FCU', 'PED', 'MCDU'])
  assert.equal(await section(tablet), 'OVHD')
  assert.deepEqual(await tablet.page.locator('.tabs button').allInnerTexts(), ['Elec', 'Lights'])

  await tablet.page.getByRole('button', { name: 'Lights', exact: true }).tap()
  await arrives(tablet, 'Lights')
  await rail.filter({ hasText: 'PED' }).tap()
  await arrives(tablet, 'Pedestal')
  assert.equal(await section(tablet), 'PED')
  assert.equal(await tablet.page.locator('.tabs button').count(), 0, 'a single page needs no tabs')
  await rail.filter({ hasText: 'OVHD' }).tap()
  await arrives(tablet, 'Elec')
  assert.deepEqual(tablet.sent, [])
  await tablet.close()
})

test('in a row of tabs that is too long, the open tab shows its neighbours', async () => {
  const titles = Array.from({ length: 12 }, (_, i) => `SYSTEMS ${i + 1}`)
  const tablet = await openTablet()
  const view = aircraftOf(
    titles.map((panel, i) => control(`c${i}`, { panel })),
    titles.map((title) => ({ section: 'overhead', title, panels: [title] })),
  )
  await tablet.ready(view, positionsOf(view))
  for (const title of titles) {
    await tablet.page.getByRole('button', { name: title, exact: true }).tap()
    await tablet.page.locator('.tabs [aria-current]').getByText(title, { exact: true }).waitFor()
    const hidden = await tablet.page.evaluate(() => {
      const row = document.querySelector('.tabs')?.getBoundingClientRect() ?? new DOMRect()
      const open = document.querySelector('.tabs [aria-current]')
      return [open?.previousElementSibling, open, open?.nextElementSibling].flatMap((tab) => {
        const { left, right } = tab?.getBoundingClientRect() ?? row
        // The last 32 pixels of the row fade out.
        return tab && (left < row.left - 1 || right > row.right - 31) ? [tab.textContent] : []
      })
    })
    assert.deepEqual(hidden, [], `${title} is open`)
  }
  await tablet.close()
})

test('a swipe that starts on a pushbutton turns the page and operates nothing', async () => {
  const next = control('next', { section: 'pedestal' })
  const tablet = await open(aircraftOf([...dense().controls, next]))
  await swipe(tablet, await tablet.at('[data-id="p3.k5"] .cap'), -600)
  await arrives(tablet, 'pedestal')
  assert.deepEqual(tablet.commands(), [])
  await tablet.close()
})

test('a swipe past the last page of a section enters the next one, and back', async () => {
  const tablet = await open()
  await tablet.page.getByRole('button', { name: 'Lights', exact: true }).tap()
  await arrives(tablet, 'Lights')
  await swipe(tablet, await tablet.at('.pager', 0.9, 0.95), -600)
  await arrives(tablet, 'FCU')
  assert.equal(await section(tablet), 'FCU')
  await swipe(tablet, await tablet.at('.pager', 0.1, 0.95), 600)
  await arrives(tablet, 'Lights')
  assert.equal(await section(tablet), 'OVHD')
  assert.deepEqual(await tablet.page.locator('.tabs button').allInnerTexts(), ['Elec', 'Lights'])
  await tablet.close()
})

test('a finger that goes sideways on a dial, a knob or a lever neither turns the page nor operates it', async () => {
  const tablet = await open()
  for (const [button, name, part] of [
    ['.tabs button >> text=Lights', 'Lights', '[data-id="adirs.ir1"] .dial'],
    ['.rail button >> text=FCU', 'FCU', '[data-id="fcu.spd"] .knob'],
    ['.rail button >> text=PED', 'Pedestal', '[data-id="ped.flaps"] .slot'],
  ] as const) {
    await tablet.page.locator(button).tap()
    await arrives(tablet, name)
    await tablet.drag(await tablet.at(part), -400, 20)
    await tablet.page.waitForTimeout(300)
    await arrives(tablet, name)
  }
  assert.deepEqual(tablet.commands(), [])
  await tablet.close()
})

test('a page that is too long scrolls under a finger on a knob or a lever, and a tap still operates them', async () => {
  const value = { min: 0, max: 100, step: 5 }
  const long = aircraftOf([
    control('flaps', { type: 'lever', states: ['0', '1', '2', 'FULL'] }),
    ...Array.from({ length: 60 }, (_, i) => control(`knob${i}`, { type: 'rotary', value })),
  ])
  const tablet = await openTablet(SIZES['Android 8"'])
  await tablet.ready(long, { ...positionsOf(long), flaps: { value: '0' } })
  const scrolled = () => tablet.page.locator('.page').evaluate((page) => page.scrollTop)
  for (const part of ['[data-id="flaps"] .slot', '[data-id="knob1"] .knob']) {
    await tablet.drag(await tablet.at(part), 0, -100)
    await until(async () => (await scrolled()) > 50, `scrolling from ${part}`)
    await tablet.page.locator('.page').evaluate((page) => page.scrollTo({ top: 0, behavior: 'instant' }))
  }
  assert.deepEqual(tablet.commands(), [], 'nothing was operated')
  await tablet.tap('[data-id="flaps"] .slot', 0.5, 0.95)
  await tablet.tap('[data-id="knob1"] .knob', 0.5, 0.1)
  await until(() => tablet.commands().length === 2)
  assert.deepEqual(
    tablet.commands().map(({ id, op, value }) => [id, op, value]),
    [
      ['flaps', 'set', 'FULL'],
      ['knob1', 'set', 55],
    ],
  )
  await tablet.close()
})

test('the tablet comes back to its page when the browser loads it again', async () => {
  const tablet = await open()
  await tablet.page.locator('.tabs button', { hasText: 'Lights' }).tap()
  await arrives(tablet, 'Lights')
  await tablet.page.reload()
  await tablet.ready(view, positionsOf(view))
  await arrives(tablet, 'Lights')
  await tablet.close()
})

test('pages can be turned while nothing can be operated, and a turned tablet stays on its page', async () => {
  const tablet = await open()
  tablet.status('RECONNECTING', 'The link to the simulator broke. Trying again…')
  await tablet.page.getByText('Trying again').waitFor()
  await tablet.page.locator('.rail button', { hasText: 'PED' }).tap()
  await arrives(tablet, 'Pedestal')
  await tablet.page.setViewportSize({ width: 1366, height: 1024 })
  await arrives(tablet, 'Pedestal')
  await tablet.page.setViewportSize({ width: 960, height: 600 })
  await arrives(tablet, 'Pedestal')
  await tablet.close()
})

test('a new aircraft opens in the section that was on screen, or on the first page', async () => {
  const tablet = await open()
  await tablet.page.locator('.rail button', { hasText: 'PED' }).tap()
  await arrives(tablet, 'Pedestal')
  const other = await demo('demo-2')
  tablet.aircraft(other, positionsOf(other))
  await tablet.page.getByText('Demo Two', { exact: true }).waitFor()
  await arrives(tablet, 'Pedestal')
  const pages = other.pages.filter((page) => page.section !== 'pedestal')
  tablet.aircraft({ ...other, name: 'Demo Three', pages }, positionsOf(other))
  await tablet.page.getByText('Demo Three', { exact: true }).waitFor()
  await arrives(tablet, 'Elec')
  assert.equal(await section(tablet), 'OVHD')
  await tablet.close()
})
