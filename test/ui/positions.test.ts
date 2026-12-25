import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openVariety } from './aircraft.ts'
import { aircraftOf, control, openTablet, type Tablet, until, useBrowser } from './harness.ts'

useBrowser()

const word = (tablet: Tablet, id: string) => tablet.control(id).locator('.word').innerText()
/** The positions that are marked as the present one. */
const checked = (tablet: Tablet, id: string) =>
  tablet
    .control(id)
    .locator('[aria-checked="true"]')
    .evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')))
const name = (tablet: Tablet, id: string, state: string) =>
  tablet.control(id).getByRole('radio', { name: state, exact: true })
/** Waits for as many commands as given and returns operation and value or count of all of them. */
const sent = async (tablet: Tablet, count: number) => {
  await until(() => tablet.commands().length >= count, `${count} commands`)
  return tablet.commands().map(({ op, value, count }) => [op, value ?? count])
}

test('a switch stands where the simulator reports it, and a tap asks for the other position', async () => {
  const tablet = await openVariety('Toggle', { 'toggle.two': 'OFF', 'toggle.names': 'TRK FPA' })
  assert.deepEqual(await checked(tablet, 'toggle.two'), ['OFF'])
  assert.equal(await word(tablet, 'toggle.names'), 'TRK FPA')
  assert(await tablet.page.getByRole('radiogroup', { name: 'BEACON', exact: true }).isVisible())
  /** The name beside the handle. */
  const beside = () =>
    tablet.control('toggle.two').evaluate((el) => {
      const row = el.querySelector<HTMLElement>('.switch')?.style.getPropertyValue('--row')
      return [...el.querySelectorAll('.name')].map((name) => name.textContent)[Number(row || Number.NaN)]
    })
  assert.equal(await beside(), 'OFF')

  await tablet.tap('[data-id="toggle.two"] .bat')
  assert.deepEqual(await sent(tablet, 1), [['set', 'ON']])
  assert.deepEqual(await checked(tablet, 'toggle.two'), ['OFF'], 'no change before the simulator reports it')
  assert.equal(await beside(), 'OFF')
  tablet.state({ 'toggle.two': 'ON' })
  await tablet.control('toggle.two').locator('.word', { hasText: 'ON' }).waitFor()
  assert.deepEqual(await checked(tablet, 'toggle.two'), ['ON'])
  assert.equal(await beside(), 'ON')

  await name(tablet, 'toggle.two', 'ON').tap()
  await name(tablet, 'toggle.names', 'HDG V/S').tap()
  assert.deepEqual((await sent(tablet, 2)).slice(1), [['set', 'HDG V/S']], 'the present position is not sent again')
  await tablet.close()
})

test('a switch with three positions moves one position up or down, and OFF is down', async () => {
  const tablet = await openVariety('Toggle', { 'toggle.three': 'AUTO' })
  const names = await tablet.control('toggle.three').locator('.name').allInnerTexts()
  assert.deepEqual(names, ['ON', 'AUTO', 'OFF'], 'from top to bottom')
  for (const y of [0.2, 0.2, 0.8, 0.8]) await tablet.tap('[data-id="toggle.three"] .bat', 0.5, y)
  assert.deepEqual(
    await sent(tablet, 3),
    [
      ['set', 'ON'],
      ['set', 'AUTO'],
      ['set', 'OFF'],
    ],
    'nothing is above the top position',
  )
  tablet.state({ 'toggle.three': 'OFF' })
  await tablet.control('toggle.three').locator('.word', { hasText: 'OFF' }).waitFor()
  await tablet.tap('[data-id="toggle.three"] .bat', 0.5, 0.8)
  await tablet.tap('[data-id="toggle.three"] .bat', 0.5, 0.2)
  assert.deepEqual((await sent(tablet, 4)).slice(3), [['set', 'AUTO']], 'nothing is below the lowest position')
  await tablet.close()
})

test('a switch without data names no position, and only a named one can be asked for', async () => {
  const tablet = await openVariety('Toggle', { 'toggle.two': null })
  assert.equal(await word(tablet, 'toggle.two'), 'NO DATA')
  assert.deepEqual(await checked(tablet, 'toggle.two'), [])
  assert(await tablet.control('toggle.two').getByText('---').isVisible())
  await tablet.tap('[data-id="toggle.two"] .bat')
  await tablet.page.getByText('BEACON: the simulator has not reported its position yet.').waitFor()
  assert.deepEqual(tablet.commands(), [])
  await name(tablet, 'toggle.two', 'ON').tap()
  assert.deepEqual(await sent(tablet, 1), [['set', 'ON']])

  await tablet.tap('[data-id="toggle.press"]')
  assert.deepEqual((await sent(tablet, 2)).slice(1), [['press', undefined]], 'only changes over')
  await tablet.close()
})

test('a selector names all positions, and each can be tapped', async () => {
  const tablet = await openVariety('Selector', { 'selector.four': 'NAV' })
  assert.deepEqual(await tablet.control('selector.four').locator('.name').allInnerTexts(), [
    'OFF',
    'NAV',
    'ATT',
    'TEST',
  ])
  assert.deepEqual(await checked(tablet, 'selector.four'), ['NAV'])
  assert.equal(await word(tablet, 'selector.four'), 'NAV')
  await name(tablet, 'selector.four', 'TEST').tap()
  assert.deepEqual(await sent(tablet, 1), [['set', 'TEST']])
  assert.deepEqual(await checked(tablet, 'selector.four'), ['NAV'])
  tablet.state({ 'selector.four': 'TEST' })
  await tablet.control('selector.four').locator('.word', { hasText: 'TEST' }).waitFor()
  assert.deepEqual(await checked(tablet, 'selector.four'), ['TEST'])

  for (const state of ['OFF', 'NAV', 'ATT', 'TEST']) {
    tablet.state({ 'selector.four': state })
    await tablet.control('selector.four').locator('.word', { hasText: state }).waitFor()
    // The mark on the knob points at the name of the reported position, give or take a few degrees.
    const nearest = await tablet.control('selector.four').evaluate((el) => {
      const dial = el.querySelector<HTMLElement>('.dial') ?? document.body
      const angle = Number.parseFloat(dial.style.getPropertyValue('--angle'))
      const middle = (of: Element) => {
        const { left, top, width, height } = of.getBoundingClientRect()
        return { x: left + width / 2, y: top + height / 2 }
      }
      const at = middle(dial)
      const off = [...el.querySelectorAll('.name')].map((name) => {
        const { x, y } = middle(name)
        return { name: name.textContent, by: Math.abs((Math.atan2(x - at.x, at.y - y) * 180) / Math.PI - angle) }
      })
      return off.sort((a, b) => a.by - b.by)[0]
    })
    assert.equal(nearest?.name, state)
    assert(nearest.by < 15, `${state} is ${nearest.by} degrees beside the mark`)
  }
  await tablet.close()
})

test('the knob of a selector turns by a tap on its side and by a drag, which counts when let go', async () => {
  const tablet = await openVariety('Selector', { 'selector.six': '40', 'selector.steps': 'SLOW' })
  const dial = '[data-id="selector.six"] .dial'
  // Inside the dial, but only a few pixels from the name 320.
  await tablet.tap(dial, 0.95, 0.69)
  assert.deepEqual(await sent(tablet, 1), [['set', '80']])
  tablet.state({ 'selector.six': '80' })
  await tablet.control('selector.six').locator('.word', { hasText: '80' }).waitFor()
  await tablet.tap(dial, 0.2)
  assert.deepEqual((await sent(tablet, 2)).slice(1), [['set', '40']])
  tablet.state({ 'selector.six': '40' })
  await tablet.control('selector.six').locator('.word', { hasText: '40' }).waitFor()

  const from = await tablet.at(dial)
  await tablet.point('touchStart', from)
  for (const y of [15, 30, 45, 60, 75]) await tablet.point('touchMove', { x: from.x, y: from.y - y })
  await tablet.control('selector.six').locator('[data-dragging]').waitFor()
  assert.equal(tablet.commands().length, 2, 'positions on the way are not sent')
  await tablet.point('touchEnd')
  assert.deepEqual((await sent(tablet, 3))[2], ['set', '320'])

  await tablet.point('touchStart', from)
  await tablet.point('touchMove', { x: from.x, y: from.y + 48 })
  await tablet.point('touchCancel')
  await until(async () => (await tablet.control('selector.six').locator('[data-dragging]').count()) === 0)
  assert.equal(tablet.commands().length, 3)
  await tablet.close()
})

test('quick taps go on from the last one, not from a report that is behind', async () => {
  const tablet = await openVariety('Selector', { 'selector.four': 'OFF', 'selector.steps': 'SLOW' })
  // The answer to a step says that it was sent, not that the simulator has done it.
  tablet.onCommand = ({ n, id }) => tablet.answer(n, id)
  await tablet.tap('[data-id="selector.four"] .dial', 0.8)
  await tablet.tap('[data-id="selector.four"] .dial', 0.8)
  await name(tablet, 'selector.four', 'OFF').tap()
  assert.deepEqual(await sent(tablet, 3), [
    ['set', 'NAV'],
    ['set', 'ATT'],
    ['set', 'OFF'],
  ])
  await name(tablet, 'selector.steps', 'OFF').tap()
  await name(tablet, 'selector.steps', 'OFF').tap()
  await name(tablet, 'selector.steps', 'FAST').tap()
  assert.deepEqual((await sent(tablet, 5)).slice(3), [
    ['dec', 2],
    ['inc', 3],
  ])

  // The switch arrives and springs back by itself. The report counts again.
  tablet.state({ 'selector.steps': 'FAST' })
  tablet.state({ 'selector.steps': 'INTMT' })
  await tablet.control('selector.steps').locator('.word', { hasText: 'INTMT' }).waitFor()
  await name(tablet, 'selector.steps', 'SLOW').tap()
  assert.deepEqual((await sent(tablet, 6)).slice(5), [['inc', 1]])
  await tablet.close()
})

test('after a refusal, or two seconds without a report, the reported position counts again', async () => {
  const tablet = await openVariety('Selector', { 'selector.four': 'OFF', 'selector.steps': 'SLOW' })
  tablet.onCommand = ({ n, id, op }) =>
    tablet.answer(n, id, op === 'set' ? { error: 'NO_RESPONSE', message: 'IR 1 did not move.' } : undefined)
  await name(tablet, 'selector.four', 'NAV').tap()
  await tablet.page.getByText('IR 1 did not move.').waitFor()
  await name(tablet, 'selector.four', 'NAV').tap()
  assert.deepEqual(await sent(tablet, 2), [
    ['set', 'NAV'],
    ['set', 'NAV'],
  ])
  await tablet.freeze()
  await name(tablet, 'selector.steps', 'OFF').tap()
  await sent(tablet, 3)
  await tablet.pass(2_100)
  await name(tablet, 'selector.steps', 'OFF').tap()
  assert.deepEqual((await sent(tablet, 4)).slice(2), [
    ['dec', 2],
    ['dec', 2],
  ])
  await tablet.close()
})

test('a selector with many positions is a list with a key on each side', async () => {
  const tablet = await openVariety('Selector', { 'selector.list': 'PPOS' })
  const select = tablet.page.getByRole('combobox', { name: 'DATA DISPLAY', exact: true })
  assert.equal(await select.inputValue(), 'PPOS')
  // Close to a key, but on the list.
  await tablet.tap('[data-id="selector.list"] select', 0.98, 0.5)
  await tablet.page.locator('select:focus').waitFor()
  assert.deepEqual(tablet.commands(), [])
  await select.selectOption('BRT')
  assert.deepEqual(await sent(tablet, 1), [['set', 'BRT']])
  assert.equal(await select.inputValue(), 'PPOS', 'the list goes back to what is reported')
  await tablet.page.getByRole('button', { name: 'Next position of DATA DISPLAY' }).tap()
  await tablet.page.getByRole('button', { name: 'Previous position of DATA DISPLAY' }).tap()
  assert.deepEqual((await sent(tablet, 3)).slice(1), [
    ['set', 'DIM'],
    ['set', 'BRT'],
  ])
  tablet.state({ 'selector.list': 'BRT' })
  await until(async () => (await select.inputValue()) === 'BRT')
  tablet.state({ 'selector.list': null })
  await until(async () => (await select.inputValue()) === '')
  assert.equal(await word(tablet, 'selector.list'), 'NO DATA')
  await tablet.close()
})

test('a selector that never reports its position takes named positions only', async () => {
  const tablet = await openVariety('Selector')
  assert.equal(await word(tablet, 'selector.blind'), 'NO FEEDBACK')
  assert.deepEqual(await checked(tablet, 'selector.blind'), [])
  await tablet.tap('[data-id="selector.blind"] .dial', 0.8)
  await tablet.page.getByText('MODE SEL does not report its position.').waitFor()
  await name(tablet, 'selector.blind', 'F/O').tap()
  await name(tablet, 'selector.blind', 'F/O').tap()
  assert.deepEqual(
    await sent(tablet, 2),
    [
      ['set', 'F/O'],
      ['set', 'F/O'],
    ],
    'the same position can be sent again, because nobody knows whether it worked',
  )
  await tablet.close()
})

test('a switch, a knob and a lever show their lights', async () => {
  const tablet = await openTablet()
  const lights = ['FIRE', 'FAULT']
  const [two, four] = [
    ['OFF', 'ON'],
    ['OFF', 'A', 'B', 'C'],
  ]
  const all = aircraftOf([
    control('toggle', { type: 'toggle', states: two, lights }),
    control('guarded', { type: 'toggle', states: two, lights, guard: true }),
    control('selector', { type: 'selector', states: four, lights }),
    control('lever', { type: 'lever', states: two, lights }),
  ])
  await tablet.ready(all)
  for (const { id } of all.controls)
    for (const lit of [['FAULT'], ['FIRE', 'FAULT'], []]) {
      tablet.state({ [id]: { value: 'OFF', lit } })
      const shown = () => tablet.control(id).locator('.light[data-lit]').allInnerTexts()
      await until(async () => (await shown()).join() === lit.join(), `${id} with ${lit.join() || 'no light'}`)
    }
  await tablet.close()
})

test('arrow keys move through the positions', async () => {
  const tablet = await openVariety('Selector', { 'selector.four': 'NAV' })
  const focused = () => tablet.page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
  await name(tablet, 'selector.four', 'NAV').focus()
  await tablet.page.keyboard.press('ArrowRight')
  assert.equal(await focused(), 'ATT')
  await tablet.page.keyboard.press('ArrowLeft')
  await tablet.page.keyboard.press('ArrowLeft')
  assert.equal(await focused(), 'OFF')
  assert.deepEqual(await sent(tablet, 3), [
    ['set', 'ATT'],
    ['set', 'NAV'],
    ['set', 'OFF'],
  ])
  const stops = await tablet.control('selector.four').locator('[tabindex="0"]').count()
  assert.equal(stops, 1, 'the tab key stops once per selector')
  await tablet.close()
})
