import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openVariety } from './aircraft.ts'
import { type Tablet, until, useBrowser } from './harness.ts'

useBrowser()

const lit = (tablet: Tablet, id: string) => tablet.control(id).locator('.light[data-lit]').allInnerTexts()
const word = (tablet: Tablet, id: string) => tablet.control(id).locator('.word').innerText()
const toasts = (tablet: Tablet) => tablet.page.locator('.toasts button').allInnerTexts()
/** What a control says and shows, without the marks for a touch. */
const look = (tablet: Tablet, id: string) =>
  tablet.control(id).evaluate((el) => `${el.getAttribute('aria-label')} ${el.innerHTML}`)
const last = (tablet: Tablet) => {
  const command = tablet.sent.findLast((message) => message.type === 'cmd')
  assert(command, 'no command was sent')
  return command
}

test('a korry shows the reported state in its lights, in words and in its name', async () => {
  const tablet = await openVariety('Korry', {
    'korry.two': { value: 'OFF', lit: ['FAULT', 'OFF'] },
    'korry.one': { value: 'ON', lit: [] },
    'korry.plain': 'AUTO',
    'korry.lights': { value: null, lit: ['MASTER WARN'] },
    'korry.press': { value: null, lit: [] },
  })
  const name = (id: string) => tablet.control(id).getAttribute('aria-label')
  assert.deepEqual(await lit(tablet, 'korry.two'), ['FAULT', 'OFF'])
  assert.equal(await word(tablet, 'korry.two'), 'OFF')
  assert(await tablet.page.getByRole('button', { name: 'GEN 1, OFF, lit: FAULT, OFF', exact: true }).isVisible())
  assert.deepEqual(await lit(tablet, 'korry.one'), [])
  assert.equal(await word(tablet, 'korry.one'), 'ON', 'a dark korry still says its state')
  assert.deepEqual(await lit(tablet, 'korry.plain'), ['AUTO'], 'without lights the states are the legends')
  assert.equal(await name('korry.plain'), 'BLOWER, AUTO')
  assert.equal(await word(tablet, 'korry.lights'), 'MASTER WARN')
  assert.equal(await word(tablet, 'korry.press'), 'NO LIGHT')

  const colour = (id: string, legend: string) =>
    tablet.control(id).locator('.light', { hasText: legend }).getAttribute('data-colour')
  assert.equal(await colour('korry.two', 'FAULT'), 'amber')
  assert.equal(await colour('korry.two', 'OFF'), 'white')
  assert.equal(await colour('korry.one', 'AVAIL'), 'green')
  assert.equal(await colour('korry.long', 'SMOKE'), 'red')
  await tablet.close()
})

test('a light that the simulator has not reported is no dark light', async () => {
  const tablet = await openVariety('Korry', { 'korry.lights': { value: null } })
  assert.equal(await word(tablet, 'korry.lights'), 'NO DATA')
  await tablet.close()
})

test('a tap on a korry asks for the other state, and the picture waits for the simulator', async () => {
  const tablet = await openVariety('Korry', { 'korry.two': { value: 'OFF', lit: ['OFF'] } })
  const before = await look(tablet, 'korry.two')
  await tablet.tap('[data-id="korry.two"] .cap')
  await until(() => tablet.commands().length)
  assert.deepEqual(tablet.commands(), [{ id: 'korry.two', op: 'set', value: 'ON' }])
  assert.equal(await look(tablet, 'korry.two'), before, 'no change before the answer')
  tablet.answer(last(tablet).n, 'korry.two')
  tablet.state({ 'korry.one': { value: 'ON', lit: ['AVAIL'] } })
  await tablet.control('korry.one').locator('.light[data-lit]').waitFor()
  assert.equal(await look(tablet, 'korry.two'), before, 'an answer alone is no new state')
  tablet.state({ 'korry.two': { value: 'ON', lit: [] } })
  await tablet.control('korry.two').locator('.word', { hasText: 'ON' }).waitFor()
  assert.deepEqual(await lit(tablet, 'korry.two'), [])

  await tablet.tap('[data-id="korry.two"] .label')
  await tablet.tap('[data-id="korry.press"]')
  await until(() => tablet.commands().length === 3)
  assert.deepEqual(tablet.commands().slice(1), [
    { id: 'korry.two', op: 'set', value: 'OFF' },
    { id: 'korry.press', op: 'press' },
  ])
  await tablet.close()
})

test('a korry without data says so, never OFF, and a tap explains instead of guessing', async () => {
  const tablet = await openVariety('Korry', { 'korry.two': null, 'korry.read': null })
  assert.equal(await word(tablet, 'korry.two'), 'NO DATA')
  assert.equal(await tablet.control('korry.two').getAttribute('aria-label'), 'GEN 1, NO DATA')
  assert.deepEqual(await lit(tablet, 'korry.two'), [])
  assert(await tablet.control('korry.two').getByText('---').isVisible())
  await tablet.tap('[data-id="korry.two"]')
  await tablet.page.getByText('GEN 1: the simulator has not reported its position yet.').waitFor()

  await tablet.tap('[data-id="korry.read"]')
  await tablet.page.getByText('ENG 1 FIRE is only shown.').waitFor()
  assert.equal(await tablet.control('korry.read').getAttribute('aria-disabled'), 'true')
  assert.equal(await word(tablet, 'korry.dead'), 'UNSUPPORTED')
  await tablet.tap('[data-id="korry.dead"]')
  await tablet.page.getByText('TouchDeck cannot operate this control on this aircraft yet.').waitFor()
  assert.deepEqual(tablet.commands(), [])
  await tablet.close()
})

test('a korry that never reports its state offers both states by name', async () => {
  const tablet = await openVariety('Korry')
  const door = tablet.control('korry.blind')
  assert.equal(await word(tablet, 'korry.blind'), 'NO FEEDBACK')
  assert.equal(await door.locator('[aria-checked="true"]').count(), 0)
  await door.getByRole('radio', { name: 'ON', exact: true }).tap()
  await door.getByRole('radio', { name: 'OFF', exact: true }).tap()
  await until(() => tablet.commands().length === 2)
  assert.deepEqual(
    tablet.commands().map(({ op, value }) => [op, value]),
    [
      ['set', 'ON'],
      ['set', 'OFF'],
    ],
  )
  assert.equal(await door.locator('[aria-checked="true"]').count(), 0, 'nobody knows whether it worked')
  await tablet.close()
})

test('a late answer is marked after 150 ms, and an error is told in words', async () => {
  const tablet = await openVariety('Korry', { 'korry.two': 'OFF', 'korry.one': 'OFF' })
  const waiting = () => tablet.page.locator('[data-waiting]').evaluateAll((all) => all.map((el) => el.dataset.id))
  await tablet.freeze()
  await tablet.tap('[data-id="korry.two"]')
  await until(() => tablet.commands().length === 1)
  await tablet.pass(140)
  assert.deepEqual(await waiting(), [])
  await tablet.pass(20)
  assert.deepEqual(await waiting(), ['korry.two'])
  const error = { error: 'NO_RESPONSE', message: 'The simulator did not answer within 2 seconds. Try again.' } as const
  tablet.answer(last(tablet).n, 'korry.two', error)
  await tablet.page.locator('.toasts button').waitFor()
  assert.deepEqual(await waiting(), [])
  assert.deepEqual(await toasts(tablet), [`GEN 1: ${error.message}`])

  await tablet.tap('[data-id="korry.two"]')
  await until(() => tablet.commands().length === 2)
  tablet.answer(last(tablet).n, 'korry.two', error)
  await tablet.tap('[data-id="korry.one"]')
  await until(() => tablet.commands().length === 3)
  tablet.answer(last(tablet).n, 'korry.one', { error: 'SIMULATOR_ERROR', message: 'EXT PWR was refused.' })
  await tablet.page.getByText('EXT PWR was refused.').waitFor()
  assert.deepEqual(await toasts(tablet), [`GEN 1: ${error.message}`, 'EXT PWR was refused.'], 'nothing is said twice')
  await tablet.page.getByText('EXT PWR was refused.').tap()
  assert.equal((await toasts(tablet)).length, 1)
  await tablet.pass(6_000)
  assert.deepEqual(await toasts(tablet), [])
  await tablet.close()
})

test('a message that comes again stays its full time again, and only the message itself takes taps', async () => {
  const tablet = await openVariety('Korry', { 'korry.two': 'OFF' })
  const refuse = async () => {
    const before = tablet.commands().length
    await tablet.tap('[data-id="korry.two"]')
    await until(() => tablet.commands().length > before)
    tablet.answer(last(tablet).n, 'korry.two', { error: 'SIMULATOR_ERROR', message: 'It was refused.' })
    await until(async () => (await tablet.page.locator('[data-waiting]').count()) === 0)
  }
  await tablet.freeze()
  await refuse()
  await tablet.page.locator('.toasts button').waitFor()
  await tablet.pass(4_000)
  await refuse()
  await tablet.pass(4_000)
  assert.equal((await toasts(tablet)).length, 1)
  const besides = await tablet.page.locator('.toasts button').evaluate((toast) => {
    const { left, top } = toast.getBoundingClientRect()
    return document.elementFromPoint(left - 8, top + 8)?.closest('.toasts') === null
  })
  assert(besides, 'a tap beside a message reaches the page')
  await tablet.pass(2_000)
  assert.deepEqual(await toasts(tablet), [])
  await tablet.close()
})

test('an answer that can no longer come leaves no mark behind', async () => {
  const tablet = await openVariety('Korry', { 'korry.two': 'OFF' })
  await tablet.tap('[data-id="korry.two"]')
  await tablet.page.locator('[data-waiting]').waitFor()
  await tablet.cut()
  await until(async () => (await tablet.page.locator('[data-waiting]').count()) === 0)
  assert.deepEqual(await toasts(tablet), [])
  await tablet.close()
})

test('a button sends one press and shows its lights', async () => {
  const tablet = await openVariety('Button', { 'button.lit': { value: null, lit: ['VOR'] } })
  assert.deepEqual(await lit(tablet, 'button.lit'), ['VOR'])
  assert.equal(await tablet.control('button.lit').getAttribute('aria-label'), 'BRG 1, VOR, lit: VOR')
  tablet.state({ 'button.lit': { value: 1, lit: ['ADF'] }, 'button.number': 0 })
  await until(async () => (await word(tablet, 'button.lit')) === 'ADF')
  assert.equal(await tablet.control('button.lit').getAttribute('aria-label'), 'BRG 1, ADF, lit: ADF', 'no bare number')
  assert.equal(await word(tablet, 'button.number'), '0', 'nothing else is known about this one')
  await tablet.tap('[data-id="button.key"]')
  await tablet.tap('[data-id="button.lit"]')
  await tablet.tap('[data-id="button.dead"]')
  await tablet.page.getByText('CVR ERASE: TouchDeck cannot operate').waitFor()
  assert.deepEqual(tablet.commands(), [
    { id: 'button.key', op: 'press' },
    { id: 'button.lit', op: 'press' },
  ])
  await tablet.close()
})

test('a button that has to be held is pressed on touch and let go on lift, on cancel and without a link', async () => {
  const tablet = await openVariety('Button')
  const ops = () => tablet.commands().map(({ op }) => op)
  const at = await tablet.at('[data-id="button.hold"] .cap')
  await tablet.point('touchStart', at)
  await until(() => tablet.commands().length)
  assert(await tablet.control('button.hold').evaluate((el) => el.matches('[data-held], :has([data-held])')))
  // Another finger on the same button changes nothing.
  await tablet.point('touchStart', { x: at.x + 20, y: at.y }, 1)
  await tablet.point('touchEnd', { x: at.x + 20, y: at.y }, 1)
  await tablet.page.waitForTimeout(100)
  assert.deepEqual(tablet.commands(), [{ id: 'button.hold', op: 'press' }], 'held as long as the finger is down')
  await tablet.point('touchEnd')
  await until(() => tablet.commands().length === 2)
  assert.deepEqual(ops(), ['press', 'release'])

  await tablet.control('button.hold').focus()
  await tablet.point('touchStart', at)
  await until(() => tablet.commands().length === 3)
  const key = await tablet.at('[data-id="button.key"] .cap')
  await tablet.point('touchStart', key, 1)
  await tablet.point('touchEnd', key, 1)
  await until(() => tablet.commands().length === 4)
  await tablet.page.waitForTimeout(100)
  assert.deepEqual(ops().slice(2), ['press', 'press'], 'still held while the other hand taps a key')
  await tablet.point('touchCancel')
  await until(() => tablet.commands().length === 5)
  assert.deepEqual(ops().slice(2), ['press', 'press', 'release'])

  await tablet.point('touchStart', at)
  await until(() => tablet.commands().length === 6)
  tablet.status('RECONNECTING', 'The link to the simulator broke.')
  await tablet.page.getByText('The link to the simulator broke.').waitFor()
  await tablet.point('touchEnd')
  await until(() => tablet.commands().length === 7)
  assert.deepEqual(ops().slice(5), ['press', 'release'], 'a button never stays pressed')
  assert.equal(await tablet.page.locator('[data-held]').count(), 0)
  await tablet.close()
})

test('a button that is held is let go when the page goes into the background', async () => {
  const tablet = await openVariety('Button')
  await tablet.point('touchStart', await tablet.at('[data-id="button.hold"] .cap'))
  await until(() => tablet.commands().length)
  await tablet.page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await until(() => tablet.commands().length === 2, 'the release')
  await tablet.point('touchEnd')
  await tablet.page.waitForTimeout(100)
  assert.deepEqual(
    tablet.commands().map(({ op }) => op),
    ['press', 'release'],
  )
  await tablet.close()
})

test('a long press counts when the finger lifts, but not when it has left the button', async () => {
  const tablet = await openVariety('Korry', { 'korry.two': 'OFF' })
  // Where there is no button, Chrome tells the page on every system that this is a long press. No menu may open.
  await tablet.page.evaluate(() =>
    document.addEventListener('contextmenu', ({ defaultPrevented }) =>
      document.documentElement.setAttribute('data-long', defaultPrevented ? 'no menu' : 'menu'),
    ),
  )
  await tablet.longPress(await tablet.at('.pager', 0.5, 0.95))
  await tablet.page.locator('html[data-long="no menu"]').waitFor({ state: 'attached' })
  // On a busy tablet Chrome takes the finger that leaves the button away so late that it is the next finger that hears it.
  await tablet.page.evaluate(() => {
    const work = () => {
      for (const end = Date.now() + 60; Date.now() < end; );
    }
    addEventListener('touchmove', work, { passive: true, once: true })
  })
  const left = await tablet.at('[data-id="korry.one"] .cap')
  const cap = await tablet.at('[data-id="korry.two"] .cap')
  await tablet.longPress(left, { x: left.x, y: left.y + 300 })
  await tablet.longPress(cap)
  await until(() => tablet.commands().length)
  assert.deepEqual(tablet.commands(), [{ id: 'korry.two', op: 'set', value: 'ON' }])
  await tablet.close()
})

test('a finger just beside a key presses it, once', async () => {
  const tablet = await openVariety('Korry', { 'korry.two': 'OFF' })
  const press = { id: 'korry.two', op: 'set', value: 'ON' }
  const beside = await tablet.at('[data-id="korry.two"]', 0.5, 1)
  beside.y += 4
  const onButton = ({ x, y }: typeof beside) => Boolean(document.elementFromPoint(x, y)?.closest('button'))
  assert.equal(await tablet.page.evaluate(onButton, beside), false)
  await tablet.page.touchscreen.tap(beside.x, beside.y)
  await until(() => tablet.commands().length)
  await tablet.page.waitForTimeout(100)
  assert.deepEqual(tablet.commands(), [press])

  // Chrome moves only the first finger on the glass to the key. Here the other hand rests on the edge.
  const edge = await tablet.at('.page[aria-label="Korry"]', 0.98, 0.98)
  await tablet.point('touchStart', edge, 0)
  await tablet.point('touchStart', beside, 1)
  await tablet.point('touchEnd', beside, 1)
  await until(() => tablet.commands().length > 1, 'the tap of the second finger')
  await tablet.point('touchEnd', edge, 0)

  // While a page still turns, the browser adds its own click and lets nobody prevent it.
  await tablet.page.evaluate(() =>
    addEventListener(
      'touchend',
      (event) => {
        event.preventDefault = () => {}
      },
      { capture: true },
    ),
  )
  await tablet.page.touchscreen.tap(beside.x, beside.y)
  await until(() => tablet.commands().length > 2)

  // The end of a long page can hide the middle of a key.
  const cap = tablet.page.locator('[data-id="korry.two"] .cap')
  await cap.evaluate((el) => (el as HTMLElement).style.setProperty('height', '3000px'))
  const corner = await tablet.at('[data-id="korry.two"]', 1, 0)
  await tablet.page.touchscreen.tap(corner.x + 3, corner.y + 100)
  await until(() => tablet.commands().length > 3, 'the tap beside a key that is cut off')
  await tablet.page.waitForTimeout(100)
  assert.deepEqual(tablet.commands(), [press, press, press, press])
  await tablet.close()
})

test('several fingers operate several controls, and a finger that only rests disturbs nobody', async () => {
  const tablet = await openVariety('Korry', { 'korry.two': 'OFF', 'korry.one': 'OFF', 'korry.plain': 'ON' })
  const ids = () => tablet.commands().map(({ id }) => id)
  const two = await tablet.at('[data-id="korry.two"] .cap')
  const one = await tablet.at('[data-id="korry.one"] .cap')
  await tablet.point('touchStart', two, 0)
  await tablet.point('touchStart', one, 1)
  await tablet.point('touchEnd', one, 1)
  await tablet.point('touchEnd', two, 0)
  await until(() => tablet.commands().length === 2)
  assert.deepEqual(ids(), ['korry.one', 'korry.two'])

  // A thumb rests on the edge while the other hand slips off a key and then taps it.
  const edge = await tablet.at('.page[aria-label="Korry"]', 0.98, 0.98)
  await tablet.point('touchStart', edge, 0)
  await tablet.point('touchStart', one, 1)
  await tablet.point('touchMove', { x: one.x, y: one.y + 200 }, 1)
  await tablet.point('touchEnd', one, 1)
  await tablet.point('touchStart', one, 1)
  await tablet.point('touchEnd', one, 1)
  await until(() => tablet.commands().length === 3)
  await tablet.point('touchEnd', edge, 0)
  await tablet.page.touchscreen.tap(two.x, two.y)
  await until(() => tablet.commands().length === 4)
  await tablet.page.waitForTimeout(100)
  assert.deepEqual(ids().slice(2), ['korry.one', 'korry.two'], 'one command for each tap, none for the slip')

  await tablet.point('touchStart', one, 0)
  await tablet.point('touchStart', { x: one.x, y: one.y + 20 }, 1)
  await tablet.point('touchEnd', one, 0)
  await tablet.point('touchEnd', one, 1)
  await until(() => tablet.commands().length > 4)
  await tablet.page.waitForTimeout(100)
  assert.deepEqual(ids().slice(4), ['korry.one'], 'two fingers on one key press it once')
  await tablet.close()
})

test('a guard needs a tap of its own and closes four seconds after the last touch', async () => {
  const tablet = await openVariety('Korry', { 'korry.cover': 'ON' })
  // However slowly the cover moves, it is open or closed at once.
  await tablet.page.evaluate(() => document.documentElement.style.setProperty('--move', '60s'))
  const cover = tablet.page.locator('.guard:has([data-id="korry.cover"])')
  const open = () => cover.evaluate((el) => el.hasAttribute('data-open'))
  const middle = await tablet.at('.guard:has([data-id="korry.cover"]) .cover')
  const tap = () => tablet.page.touchscreen.tap(middle.x, middle.y)
  await tablet.freeze()

  await tap()
  await until(open, 'an open guard')
  await tablet.pass(200)
  await tap()
  assert.deepEqual(tablet.commands(), [], 'the first tap only opens, and so does a double tap')
  await tablet.pass(3_900)
  await tap()
  await until(() => tablet.commands().length)
  assert.deepEqual(tablet.commands(), [{ id: 'korry.cover', op: 'set', value: 'OFF' }])
  await tablet.pass(3_900)
  assert(await open(), 'every touch starts the four seconds anew')
  await tablet.pass(200)
  assert.equal(await open(), false)
  await tap()
  await until(open, 'an open guard')
  assert.equal(tablet.commands().length, 1, 'closed again, so the tap only opens')

  await tablet.point('touchStart', middle)
  await tablet.pass(5_000)
  assert(await open(), 'a guard does not fall on a finger')
  await tablet.point('touchEnd')

  await tablet.page.mouse.move(middle.x, middle.y)
  await tablet.page.mouse.down()
  await tablet.page.mouse.move(5, 5)
  await tablet.page.mouse.up()
  await tablet.pass(4_100)
  assert.equal(await open(), false, 'nor does it stay open when a mouse lets go somewhere else')
  await tablet.close()
})

test('buttons and guards work from a keyboard', async () => {
  const tablet = await openVariety('Korry', { 'korry.two': 'OFF', 'korry.cover': 'ON' })
  const { page } = tablet
  await tablet.control('korry.two').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Space')
  await until(() => tablet.commands().length === 2)
  await page.getByRole('button', { name: 'Open the guard of IDG 1' }).focus()
  await page.keyboard.press('Enter')
  await until(() => page.evaluate(() => document.activeElement?.getAttribute('data-id') === 'korry.cover'))
  assert.equal(tablet.commands().length, 2)
  await page.keyboard.press('Enter')
  await until(() => tablet.commands().length === 3)
  assert.deepEqual(tablet.commands()[2], { id: 'korry.cover', op: 'set', value: 'OFF' })

  await page.getByRole('button', { name: 'Button', exact: true }).tap()
  await tablet.control('button.hold').focus()
  await page.keyboard.down('Space')
  await until(() => tablet.commands().length === 4)
  await page.keyboard.up('Space')
  await until(() => tablet.commands().length === 5)
  assert.deepEqual(
    tablet
      .commands()
      .slice(3)
      .map(({ op }) => op),
    ['press', 'release'],
  )
  await tablet.close()
})
