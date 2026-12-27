import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Op } from '../../src/shared/protocol.ts'
import { openVariety } from './aircraft.ts'
import { aircraftOf, control, openTablet, type Tablet, until, useBrowser } from './harness.ts'

useBrowser()

const digits = (tablet: Tablet, id: string) => tablet.control(id).locator('.digits').innerText()
const asked = (tablet: Tablet, id: string) => tablet.control(id).locator('.asked').innerText()
const word = (tablet: Tablet, id: string) => tablet.control(id).locator('.word').innerText()
const knob = (id: string) => `[data-id="${id}"] .knob`
const slot = (id: string) => `[data-id="${id}"] .slot`
/** Waits for as many commands as given and returns operation and value or count of all of them. */
const sent = async (tablet: Tablet, count: number) => {
  await until(() => tablet.commands().length >= count, `${count} commands`)
  return tablet.commands().map(({ op, value, count }) => [op, value ?? count])
}
/** Drags a knob while the clock stands still: on a slow computer a late first move would count as holding it. */
const turn = async (tablet: Tablet, id: string, dy: number, moves?: number) => {
  await tablet.freeze()
  await tablet.drag(await tablet.at(knob(id)), 0, dy, moves)
  await tablet.page.clock.resume()
}
/** Answers every command at once, as a simulator that accepts everything. */
const accept = (tablet: Tablet) => {
  tablet.onCommand = ({ n, id }) => tablet.answer(n, id)
}

test('a knob shows the reported number, and a drag up asks for more without showing it as reached', async () => {
  const tablet = await openVariety('Rotary', { 'rotary.set': 250, 'rotary.steps': 5 })
  assert.equal(await digits(tablet, 'rotary.set'), '250')
  assert.equal(await word(tablet, 'rotary.set'), 'kt')
  assert.equal(await digits(tablet, 'rotary.steps'), '005', 'a course always has three digits')
  const slider = tablet.page.getByRole('slider', { name: 'SPD', exact: true })
  assert.equal(await slider.getAttribute('aria-valuetext'), '250 kt')
  assert.equal(await slider.getAttribute('aria-valuenow'), '250')

  await turn(tablet, 'rotary.set', -3 * 14 - 2)
  await until(() => tablet.commands().at(-1)?.value === 253)
  assert(tablet.commands().every(({ op }) => op === 'set'))
  assert.equal(await digits(tablet, 'rotary.set'), '250', 'the window shows what the simulator reports')
  assert.equal(await asked(tablet, 'rotary.set'), '253')
  tablet.state({ 'rotary.set': 253 })
  await until(async () => (await digits(tablet, 'rotary.set')) === '253')
  assert.equal(await asked(tablet, 'rotary.set'), '')

  await turn(tablet, 'rotary.set', 5 * 14 + 2)
  await until(() => tablet.commands().at(-1)?.value === 248)
  await tablet.close()
})

test('the dot of a managed value is lit only while the simulator reports it', async () => {
  const tablet = await openTablet()
  await tablet.ready(aircraftOf([control('spd', { type: 'rotary', value: { step: 1 }, lights: ['DOT'] })]))
  // Twice without any report about the light, because the dot must not change sides each time.
  for (const [value, lit] of [[1], [2], [3, ['DOT']], [4, []], [5, ['DOT']], [6]] as [number, string[]?][]) {
    tablet.state({ spd: { value, ...(lit && { lit }) } })
    await until(async () => (await digits(tablet, 'spd')) === String(value), `the number ${value}`)
    assert.equal(await tablet.control('spd').locator('.dot[data-lit]').count(), lit?.length ?? 0, `number ${value}`)
  }
  await tablet.close()
})

test('a long drag gets faster and lands on round numbers', async () => {
  const tablet = await openVariety('Rotary', { 'rotary.set': 251 })
  await turn(tablet, 'rotary.set', -14 * 14 - 2, 28)
  // Six single steps to 257, six of 5 to 285, then two of 20.
  await until(() => tablet.commands().at(-1)?.value === 320)
  await tablet.close()
})

test('a knob that takes numbers sends at most one every 50 ms, and the last one always', async () => {
  const tablet = await openVariety('Rotary', { 'rotary.set': 250 })
  await tablet.freeze()
  const from = await tablet.at(knob('rotary.set'))
  await tablet.point('touchStart', from)
  for (let i = 1; i <= 6; i++) await tablet.point('touchMove', { x: from.x, y: from.y - 14 * i })
  await until(async () => (await asked(tablet, 'rotary.set')) === '256')
  assert.deepEqual(await sent(tablet, 1), [['set', 251]])
  await tablet.pass(49)
  assert.equal(tablet.commands().length, 1)
  await tablet.pass(1)
  assert.deepEqual((await sent(tablet, 2)).slice(1), [['set', 256]])
  await tablet.point('touchEnd')
  await tablet.pass(500)
  assert.equal(tablet.commands().length, 2)
  await tablet.close()
})

test('a knob that takes steps sends them one command at a time, with a count', async () => {
  const tablet = await openVariety('Rotary', { 'rotary.steps': 358 })
  const from = await tablet.at(knob('rotary.steps'))
  await tablet.freeze()
  await tablet.point('touchStart', from)
  for (let i = 1; i <= 6; i++) await tablet.point('touchMove', { x: from.x, y: from.y - 14 * i })
  await until(async () => (await asked(tablet, 'rotary.steps')) === '004', 'a course that goes on after 359')
  assert.deepEqual(await sent(tablet, 1), [['inc', 1]], 'the rest waits for the answer')
  const first = tablet.sent.findLast((m) => m.type === 'cmd')
  assert(first)
  accept(tablet)
  tablet.answer(first.n, 'rotary.steps')
  assert.deepEqual(await sent(tablet, 2), [
    ['inc', 1],
    ['inc', 5],
  ])
  await tablet.point('touchEnd')

  await turn(tablet, 'rotary.steps', 2 * 14 + 2)
  await until(() => tablet.commands().filter(({ op }) => op === 'dec').length)
  await until(async () => {
    const down = tablet.commands().filter(({ op }) => op === 'dec')
    return down.reduce((sum, { count = 0 }) => sum + count, 0) === 2
  })
  await tablet.close()
})

test('steps that were refused are not sent again later', async () => {
  const tablet = await openVariety('Rotary', { 'rotary.steps': 100 })
  await turn(tablet, 'rotary.steps', -4 * 14 - 2)
  await sent(tablet, 1)
  const first = tablet.sent.findLast((m) => m.type === 'cmd')
  assert(first)
  tablet.answer(first.n, 'rotary.steps', { error: 'NO_RESPONSE', message: 'The simulator did not answer.' })
  await tablet.page.getByText('HDG: The simulator did not answer.').waitFor()
  await until(async () => (await asked(tablet, 'rotary.steps')) === '', 'the wanted value to be forgotten')
  assert.deepEqual(await sent(tablet, 1), [['inc', 1]])
  await tablet.close()
})

test('a tap on the upper or lower half is one step, and holding it goes on', async () => {
  const tablet = await openVariety('Rotary', { 'rotary.set': 250 })
  accept(tablet)
  await tablet.freeze()
  await tablet.tap(knob('rotary.set'), 0.5, 0.2)
  assert.deepEqual(await sent(tablet, 1), [['set', 251]])
  await tablet.pass(1_000)
  await tablet.tap(knob('rotary.set'), 0.5, 0.8)
  assert.deepEqual((await sent(tablet, 2)).slice(1), [['set', 249]], 'the first value was forgotten without a report')
  await tablet.pass(1_000)

  await tablet.point('touchStart', await tablet.at(knob('rotary.set'), 0.5, 0.2))
  await tablet.pass(390)
  assert.equal(tablet.commands().length, 2, 'not a step yet')
  await tablet.pass(20)
  await tablet.pass(300)
  assert.deepEqual((await sent(tablet, 6)).slice(2), [
    ['set', 251],
    ['set', 252],
    ['set', 253],
    ['set', 254],
  ])
  await tablet.point('touchEnd')
  await tablet.pass(1_000)
  assert.equal(tablet.commands().length, 6, 'no extra step on letting go')
  await tablet.close()
})

/** An altitude knob with a ring for the size of its clicks. The simulator does what it is told, except for the ring. */
const openAltitude = async (ring: string | null, alt: number, ops: Op[] = ['set', 'inc', 'dec']) => {
  const tablet = await openTablet()
  const stepFrom = { id: 'ring', at: { 100: 100, 1000: 1000 } }
  await tablet.ready(
    aircraftOf([
      control('ring', { type: 'toggle', states: ['100', '1000'] }),
      control('alt', {
        type: 'rotary',
        ops,
        value: { min: 100, max: 49_000, step: 100, unit: 'ft', decimals: 0, stepFrom },
      }),
    ]),
    { ring, alt },
  )
  tablet.onCommand = ({ n, id, value = null }) => {
    if (id === 'alt') tablet.state({ alt: value })
    const moved = id === 'alt' || value === ring
    tablet.answer(n, id, moved ? undefined : { error: 'NO_RESPONSE', message: 'RING did not move.' })
  }
  const says = (text: string) => until(async () => (await word(tablet, 'alt')) === text, `the words "${text}"`)
  const position = (name: string, more = {}) =>
    tablet.control('ring').getByRole('radio', { name, exact: true, ...more })
  return {
    tablet,
    says,
    shows: (feet: number) => until(async () => (await digits(tablet, 'alt')) === String(feet), `${feet} ft`),
    /** A tap on the upper half of the knob, or on the lower one. */
    async click(way: 1 | -1, feet: number) {
      await tablet.tap(knob('alt'), 0.5, 0.5 - 0.3 * way)
      await until(() => tablet.commands().at(-1)?.value === feet, `a click to ${feet} ft`)
      await until(async () => (await digits(tablet, 'alt')) === String(feet), `${feet} ft`)
    },
    ring: (name: string) => position(name).tap(),
    async ringReports(name: string) {
      tablet.state({ ring: name })
      await position(name, { checked: true }).waitFor()
    },
  }
}

test('one click is as much as the ring says, and lands on a round number', async () => {
  const { tablet, click, shows, says, ringReports } = await openAltitude('100', 12_300)
  await click(1, 12_400)
  await click(-1, 12_300)
  await ringReports('1000')
  await click(1, 13_000)
  await click(1, 14_000)
  tablet.state({ alt: 12_300 })
  await shows(12_300)
  await click(-1, 12_000)
  await click(-1, 11_000)
  await says('ft')
  await ringReports('100')
  await click(1, 11_100)
  await tablet.close()
})

test('a long drag takes the larger one of its own step and that of the ring', async () => {
  const { tablet } = await openAltitude('1000', 100)
  tablet.onCommand = () => {}
  await turn(tablet, 'alt', -14 * 14 - 2, 28)
  // Twelve notches of 1,000 ft to 12,000, then two of 5,000.
  await until(() => tablet.commands().at(-1)?.value === 20_000)
  await tablet.close()
})

test('a knob that takes only clicks gets one click for 1000 ft', async () => {
  const { tablet } = await openAltitude('1000', 12_300, ['inc', 'dec'])
  tablet.onCommand = () => {}
  await tablet.tap(knob('alt'), 0.5, 0.2)
  await until(async () => (await asked(tablet, 'alt')) === '13000')
  assert.deepEqual(await sent(tablet, 1), [['inc', 1]])
  await tablet.close()
})

test('a ring that reports nothing: the knob goes by the tap on it, and says so', async () => {
  const { tablet, click, ring, says, ringReports } = await openAltitude(null, 12_300)
  await says('ft')
  await click(1, 12_400)
  await ring('1000')
  await says('±1000 ft')
  assert.equal(await tablet.control('alt').getAttribute('aria-label'), 'ALT, 12400 ft, 1000 ft per click')
  await click(1, 13_000)
  await ring('100')
  await says('±100 ft')
  await click(1, 13_100)
  await ring('1000')
  await says('±1000 ft')
  await ringReports('100')
  await says('ft')
  await click(1, 13_200)
  await tablet.close()
})

test('a ring that does not move: the knob goes by the tap on it, until it is tapped back', async () => {
  const { tablet, click, ring, says } = await openAltitude('100', 12_300)
  await ring('1000')
  await tablet.page.getByText('RING did not move.').waitFor()
  await says('±1000 ft')
  await click(1, 13_000)
  assert.equal(await tablet.control('ring').getByRole('radio', { checked: true }).getAttribute('aria-label'), '100')
  await ring('100')
  await says('ft')
  await click(1, 13_100)
  await tablet.close()
})

test('a knob that turns something else now, as in FPA mode, has no limit and shows no number of its own', async () => {
  const tablet = await openTablet()
  const stepFrom = { id: 'mode', at: { 'V/S': 100 } }
  await tablet.ready(
    aircraftOf([
      control('mode', { type: 'toggle', states: ['V/S', 'FPA'] }),
      control('vs', { type: 'rotary', ops: ['inc', 'dec'], value: { min: -6_000, max: 6_000, step: 100, stepFrom } }),
    ]),
    { mode: 'FPA', vs: 6_000 },
  )
  accept(tablet)
  await turn(tablet, 'vs', -8 * 14 - 2)
  const turned = () => tablet.commands().reduce((sum, { op, count = 0 }) => sum + (op === 'inc' ? count : 0), 0)
  await until(() => turned() === 8, 'one step for each notch')
  assert.equal(await asked(tablet, 'vs'), '')

  tablet.onCommand = () => {}
  tablet.state({ mode: 'V/S', vs: 5_900 })
  await until(async () => (await digits(tablet, 'vs')) === '5900')
  await tablet.tap(knob('vs'), 0.5, 0.2)
  await until(async () => (await asked(tablet, 'vs')) === '6000', 'the number that was asked for')
  await tablet.close()
})

test('PUSH and PULL are keys of their own', async () => {
  const tablet = await openVariety('Rotary', { 'rotary.set': 250 })
  await tablet.page.getByRole('button', { name: 'PUSH SPD', exact: true }).tap()
  await tablet.page.getByRole('button', { name: 'PULL SPD', exact: true }).tap()
  await tablet.page.getByRole('button', { name: 'PULL ALT', exact: true }).tap()
  await until(() => tablet.commands().length === 3)
  assert.deepEqual(tablet.commands(), [
    { id: 'rotary.set', op: 'push' },
    { id: 'rotary.set', op: 'pull' },
    { id: 'rotary.keys', op: 'pull' },
  ])
  assert.equal(await tablet.control('rotary.keys').locator('.knob').count(), 0, 'nothing to turn')
  await tablet.close()
})

test('a knob without data shows no number and does not guess one', async () => {
  const tablet = await openVariety('Rotary', { 'rotary.set': null })
  assert.equal(await digits(tablet, 'rotary.set'), '---')
  assert.equal(await word(tablet, 'rotary.set'), 'NO DATA')
  const slider = tablet.page.getByRole('slider', { name: 'SPD', exact: true })
  assert.equal(await slider.getAttribute('aria-valuetext'), 'not reported')
  await tablet.tap(knob('rotary.set'), 0.5, 0.2)
  await tablet.page.getByText('SPD: the simulator has not reported its position yet.').waitFor()
  assert.deepEqual(tablet.commands(), [])

  await tablet.tap(knob('rotary.dead'), 0.5, 0.2)
  await tablet.page.getByText('VHF 3 VOL: TouchDeck cannot operate this control').waitFor()
  assert.equal(await tablet.control('rotary.read').locator('.knob').count(), 0, 'a window that can only be read')
  assert.deepEqual(tablet.commands(), [])
  await tablet.close()
})

test('a knob without feedback turns by steps, or from the lowest value on', async () => {
  const tablet = await openVariety('Rotary')
  accept(tablet)
  await tablet.tap(knob('rotary.bare'), 0.5, 0.2)
  assert.deepEqual(await sent(tablet, 1), [['inc', 1]])
  assert.equal(await word(tablet, 'rotary.bare'), 'NO FEEDBACK')
  await tablet.tap(knob('rotary.blind'), 0.5, 0.2)
  assert.deepEqual((await sent(tablet, 2)).slice(1), [['set', 5]])
  assert.equal(await digits(tablet, 'rotary.blind'), '---')
  assert.equal(await asked(tablet, 'rotary.blind'), '5', 'the last value asked for is all there is to show')
  await tablet.close()
})

test('a lever goes to the detent that is tapped', async () => {
  const tablet = await openVariety('Lever', { 'lever.flaps': '1' })
  const slider = tablet.page.getByRole('slider', { name: 'FLAPS', exact: true })
  assert.equal(await slider.getAttribute('aria-valuetext'), '1')
  assert.equal(await word(tablet, 'lever.flaps'), '1')
  const handle = tablet.control('lever.flaps').locator('.handle:not(.ghost)')
  const top = async () => (await handle.boundingBox())?.y ?? 0
  const before = await top()
  await tablet.tap('[data-id="lever.flaps"] .mark:text-is("FULL")')
  assert.deepEqual(await sent(tablet, 1), [['set', 'FULL']])
  assert.equal(await top(), before, 'the handle waits for the simulator')
  tablet.state({ 'lever.flaps': 'FULL' })
  await tablet.control('lever.flaps').locator('.word', { hasText: 'FULL' }).waitFor()
  await until(async () => (await top()) > before + 100, 'the handle at the bottom')
  await tablet.close()
})

test('a dragged lever shows where it would go and sends only the place where it is let go', async () => {
  const tablet = await openVariety('Lever', { 'lever.flaps': '0', 'lever.brake': 50 })
  const ghost = tablet.control('lever.flaps').locator('.ghost')
  assert.equal(await ghost.isVisible(), false)
  const from = await tablet.at(slot('lever.flaps'), 0.5, 0.1)
  const to = await tablet.at(slot('lever.flaps'), 0.5, 0.7)
  await tablet.point('touchStart', from)
  for (let i = 1; i <= 8; i++) await tablet.point('touchMove', { x: from.x, y: from.y + ((to.y - from.y) * i) / 8 })
  await ghost.waitFor()
  assert.deepEqual(tablet.commands(), [], 'detents on the way are not sent')
  await tablet.point('touchEnd')
  assert.deepEqual(await sent(tablet, 1), [['set', '3']])
  assert.equal(await ghost.isVisible(), false)

  await tablet.point('touchStart', from)
  await tablet.point('touchMove', to)
  await tablet.point('touchCancel')
  await until(async () => !(await ghost.isVisible()))
  assert.equal(tablet.commands().length, 1, 'a drag that was broken off sends nothing')

  assert.equal(await digits(tablet, 'lever.brake'), '50')
  await tablet.tap(slot('lever.brake'), 0.5, 0.98)
  await tablet.tap(slot('lever.brake'), 0.5, 0.02)
  await until(() => tablet.commands().at(-1)?.value === 100)
  assert.deepEqual((await sent(tablet, 3)).slice(1), [
    ['set', 0],
    ['set', 100],
  ])
  assert.equal(await digits(tablet, 'lever.brake'), '50')
  await tablet.close()
})

test('two fingers that come down in the same moment move one lever each', async () => {
  const tablet = await openVariety('Lever', { 'lever.flaps': '0', 'lever.brake': 50 })
  // A browser may tell both levers of both fingers in one event. Chrome does not, so the page gets such events by hand.
  await tablet.page.evaluate(() => {
    const fingers = ['lever.flaps', 'lever.brake'].map((id, identifier) => {
      const target = document.querySelector(`[data-id="${id}"] .slot`) as Element
      const { x, bottom } = target.getBoundingClientRect()
      return new Touch({ identifier, target, clientX: x, clientY: bottom })
    })
    const tell = (type: string, changedTouches: Touch[]) => {
      for (const { target } of changedTouches)
        target.dispatchEvent(new TouchEvent(type, { bubbles: true, changedTouches }))
    }
    tell('touchstart', fingers)
    for (const finger of fingers) tell('touchend', [finger])
  })
  assert.deepEqual(await sent(tablet, 2), [
    ['set', 'FULL'],
    ['set', 0],
  ])
  await tablet.close()
})

test('a lever goes where the finger aimed, even if the page moves meanwhile', async () => {
  const tablet = await openVariety('Lever', { 'lever.brake': null })
  await tablet.point('touchStart', await tablet.at(slot('lever.brake'), 0.5, 0.02))
  await tablet.control('lever.brake').evaluate((el) => {
    el.style.translate = '0 -6em'
  })
  await tablet.point('touchEnd')
  assert.deepEqual(await sent(tablet, 1), [['set', 100]])
  await tablet.close()
})

test('a lever without data has no handle, and a detent can still be asked for', async () => {
  const tablet = await openVariety('Lever', { 'lever.gear': null })
  assert.equal(await word(tablet, 'lever.gear'), 'NO DATA')
  assert.equal(await tablet.control('lever.gear').locator('.handle:visible').count(), 0)
  assert(await tablet.control('lever.gear').getByText('---').isVisible())
  await tablet.tap('[data-id="lever.gear"] .mark:text-is("DOWN")')
  assert.deepEqual(await sent(tablet, 1), [['set', 'DOWN']])
  await tablet.close()
})

test('arrow keys turn knobs and move levers', async () => {
  const tablet = await openVariety('Rotary', { 'rotary.set': 250, 'lever.flaps': '2', 'lever.brake': 50 })
  accept(tablet)
  const { page } = tablet
  await page.getByRole('slider', { name: 'SPD', exact: true }).focus()
  await page.keyboard.press('ArrowUp')
  assert.deepEqual(await sent(tablet, 1), [['set', 251]])
  await page.keyboard.press('ArrowDown')
  assert.deepEqual((await sent(tablet, 2)).slice(1), [['set', 250]])

  await page.getByRole('button', { name: 'Lever', exact: true }).tap()
  await page.getByRole('slider', { name: 'FLAPS', exact: true }).focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowUp')
  await page.getByRole('slider', { name: 'SPEED BRAKE', exact: true }).focus()
  await page.keyboard.press('ArrowUp')
  assert.deepEqual((await sent(tablet, 5)).slice(2), [
    ['set', '3'],
    ['set', '2'],
    ['set', 55],
  ])
  await tablet.close()
})

test('displays show numbers, names and lights, and cannot be operated', async () => {
  const tablet = await openVariety('Display', {
    'display.volts': 28.4,
    'display.text': 'MANAGED DESCENT',
    'display.lights': { value: null, lit: ['UNLK'] },
    'display.lamp': { value: 'ON', lit: ['ON'] },
    'display.big': -1234,
    'display.number': 118025,
  })
  assert.equal(await digits(tablet, 'display.volts'), '28.4')
  assert.equal(await word(tablet, 'display.volts'), 'V')
  assert.equal(await tablet.control('display.volts').getAttribute('aria-label'), 'BAT 1, 28.4 V')
  assert.equal(await digits(tablet, 'display.text'), 'MANAGED DESCENT')
  assert.equal(await digits(tablet, 'display.big'), '\u22121234')
  assert.equal(await digits(tablet, 'display.number'), '118025')
  assert.equal(await word(tablet, 'display.number'), '', 'the window has said it already')
  assert.equal(await tablet.control('display.number').getAttribute('aria-label'), 'VHF 1 STBY kHz PART, 118025')
  assert.deepEqual(await tablet.control('display.lights').locator('.light[data-lit]').allInnerTexts(), ['UNLK'])
  assert.equal(await tablet.control('display.lights').getAttribute('aria-label'), 'GEAR, UNLK, lit: UNLK')
  assert.equal(await tablet.control('display.lamp').locator('.digits').count(), 0, 'a light needs no window')
  assert.equal(await word(tablet, 'display.lamp'), 'ON')
  assert.equal(await tablet.page.locator('.page:not([inert]) .display :is(button, [role=slider])').count(), 0)
  await tablet.tap('[data-id="display.volts"]')
  tablet.state({ 'display.volts': null, 'display.lamp': null })
  await tablet.control('display.volts').getByText('NO DATA').waitFor()
  assert.equal(await word(tablet, 'display.lamp'), 'NO DATA')
  assert.equal(await digits(tablet, 'display.volts'), '---')
  assert.deepEqual(tablet.commands(), [])
  await tablet.close()
})

test('a number longer than expected widens its window once, not at every change', async () => {
  const tablet = await openVariety('Display', { 'display.number': 1234567.25 })
  const width = () => tablet.control('display.number').evaluate((el) => el.getBoundingClientRect().width)
  const before = await width()
  tablet.state({ 'display.number': 5 })
  assert.equal(await digits(tablet, 'display.number'), '5')
  assert.equal(await width(), before)
  await tablet.close()
})
