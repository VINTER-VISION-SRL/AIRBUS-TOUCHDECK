import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MCDU_KEYS, mcdus } from './aircraft.ts'
import { aircraftOf, control, openTablet, positionsOf, type Tablet, until, useBrowser } from './harness.ts'

useBrowser()

const view = mcdus()
const open = async () => {
  const tablet = await openTablet()
  await tablet.ready(view, positionsOf(view))
  return tablet
}
const ids = (tablet: Tablet) => tablet.commands().map(({ id }) => id)
/** The control that has the focus, and what frame is around it. */
const focus = (tablet: Tablet) =>
  tablet.page.evaluate(() => {
    const el = document.activeElement as HTMLElement
    return `${el.dataset.id}: ${getComputedStyle(el).outlineStyle}`
  })
const middle = async (tablet: Tablet, key: string) => {
  const box = await tablet.page.locator(`.page:not([inert]) [data-key="${key}"]`).first().boundingBox()
  assert(box, key)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test('the keys stand where they are on the real unit, whatever order they come in', async () => {
  const tablet = await openTablet()
  const keys = [...MCDU_KEYS, 'NOTEPAD'].reverse().map((label) =>
    control(`mcdu1.${label.toLowerCase()}`, {
      section: 'mcdu',
      panel: 'MCDU 1',
      label,
      type: 'button',
      capability: 'WRITE',
      ops: ['press'],
    }),
  )
  await tablet.ready(aircraftOf(keys))
  const at = (key: string) => middle(tablet, key)
  const near = (a: number, b: number) => Math.abs(a - b) < 2

  const [l1, l2, r1, a, b, z, one, two, four, up, left, down] = await Promise.all(
    ['L1', 'L2', 'R1', 'A', 'B', 'Z', '1', '2', '4', 'UP', 'LEFT', 'DOWN'].map(at),
  )
  assert(l1 && l2 && r1 && a && b && z && one && two && four && up && left && down)
  assert(near(l1.y, r1.y) && l1.x < r1.x && l1.y < l2.y && near(l1.x, l2.x), 'line keys at both sides of the screen')
  assert(near(a.y, b.y) && a.x < b.x && a.y < z.y, 'letters in rows')
  assert(near(one.y, two.y) && one.x < two.x && one.y < four.y && near(one.x, four.x), 'numbers in rows of three')
  assert(up.y < left.y || near(up.y, left.y), 'arrows')
  assert(down.y >= up.y)
  assert(one.x < a.x && l1.y < one.y, 'screen above the numbers, letters at the right')

  assert.equal(await tablet.page.locator('.mcdu [data-key]').count(), MCDU_KEYS.length)
  assert.equal(await tablet.control('mcdu1.notepad').innerText(), 'NOTEPAD', 'an unknown key is kept')
  assert.equal(await tablet.control('mcdu1.lsk1l').getAttribute('data-key'), 'L1')
  assert.match(await tablet.page.locator('.glass').innerText(), /does not share this picture/)
  await tablet.close()
})

test('a key sends one press', async () => {
  const tablet = await open()
  await tablet.tap('[data-id="mcdu1.lsk1l"]')
  await tablet.tap('[data-id="mcdu1.dir"]')
  await tablet.tap('[data-id="mcdu1.a"]')
  await until(() => tablet.commands().length === 3)
  assert.deepEqual(tablet.commands(), [
    { id: 'mcdu1.lsk1l', op: 'press' },
    { id: 'mcdu1.dir', op: 'press' },
    { id: 'mcdu1.a', op: 'press' },
  ])
  assert.equal(await focus(tablet), 'mcdu1.a: none', 'a finger needs no frame around the focus')
  await tablet.close()
})

test('a key without a known function is crossed out, and the legend says what that means', async () => {
  const tablet = await open()
  const legend = (unit: number) => tablet.page.locator('legend', { hasText: `MCDU ${unit}` }).innerText()
  assert.match(await legend(1), /no feedback$/i)
  assert.match(await legend(2), /keys: no feedback, crossed out: unsupported$/i)

  await tablet.page.getByRole('button', { name: 'MCDU 2', exact: true }).tap()
  const crossed = (id: string) =>
    tablet
      .control(id)
      .locator('.cap')
      .evaluate((cap) => getComputedStyle(cap).backgroundImage.includes('gradient'))
  assert.equal(await crossed('mcdu2.airport'), true)
  assert.equal(await crossed('mcdu2.dim'), true, 'also a button that is no key of the keyboard')
  assert.equal(await tablet.control('mcdu2.dim').innerText(), 'DIM', 'the legend has said the rest')
  assert.equal(await crossed('mcdu2.dir'), false)
  assert.match((await tablet.control('mcdu2.airport').getAttribute('aria-label')) ?? '', /unsupported/i)
  await tablet.tap('[data-id="mcdu2.airport"]')
  await tablet.page.getByText('AIRPORT: TouchDeck cannot operate this control').waitFor()
  assert.deepEqual(tablet.commands(), [])
  await tablet.close()
})

test('a physical keyboard types into the unit on screen', async () => {
  const tablet = await open()
  const { keyboard } = tablet.page
  await keyboard.type('kL7./ -')
  for (const key of ['Backspace', 'ArrowUp', 'ArrowRight']) await keyboard.press(key)
  const typed = ['k', 'l', '7', 'dot', 'slash', 'sp', 'plusminus', 'clr', 'up', 'right']
  await until(() => tablet.commands().length === typed.length)
  assert.deepEqual(
    ids(tablet),
    typed.map((key) => `mcdu1.${key}`),
  )
  await tablet.page.getByRole('button', { name: 'MCDU 2', exact: true }).tap()
  await keyboard.press('a')
  await until(() => tablet.commands().length === typed.length + 1)
  assert.equal(ids(tablet).at(-1), 'mcdu2.a', 'also while the tab that was tapped has the focus')

  await keyboard.press('Control+b')
  await keyboard.press('Alt+b')
  await tablet.page.waitForTimeout(100)
  assert.equal(tablet.commands().length, typed.length + 1, 'shortcuts of the browser are not typed')

  await tablet.page.getByRole('button', { name: 'READY' }).tap()
  await keyboard.press('b')
  const words = tablet.page.locator('.details').getByText('Aircraft', { exact: true }).first()
  await words.click()
  await keyboard.press('b')
  await tablet.page.waitForTimeout(100)
  assert.equal(tablet.commands().length, typed.length + 1, 'nor is what is typed after a click into the details')
  await tablet.tap('[data-id="mcdu2.a"]')
  await keyboard.press('Space')
  await until(() => ids(tablet).at(-1) === 'mcdu2.sp', 'what is typed after a tap on a key beside them')
  assert.equal(await focus(tablet), 'mcdu2.a: solid', 'a keyboard needs a frame around the focus')
  await words.click()
  await keyboard.press('Escape')
  await tablet.page.locator('.details').waitFor({ state: 'hidden' })
  await keyboard.press('b')
  await until(() => ids(tablet).at(-1) === 'mcdu2.b')
  await tablet.close()
})

test('typing does nothing on a page without a keyboard unit or while the aircraft is not ready', async () => {
  const tablet = await openTablet()
  const korry = control('k', { panel: 'ELEC', label: 'A', states: ['OFF', 'ON'] })
  await tablet.ready(aircraftOf([korry, ...view.controls]), { k: 'OFF' })
  await tablet.page.keyboard.type('a1')
  await tablet.page.locator('.rail button', { hasText: 'MCDU' }).tap()
  tablet.status('RECONNECTING', 'The link broke.')
  await tablet.page.getByText('The link broke.').waitFor()
  await tablet.page.keyboard.type('a1')
  await tablet.page.waitForTimeout(100)
  assert.deepEqual(tablet.commands(), [])
  await tablet.close()
})
