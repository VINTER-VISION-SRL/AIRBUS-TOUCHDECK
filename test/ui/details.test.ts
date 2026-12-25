import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demo, openTablet, positionsOf, type Tablet, until, useBrowser } from './harness.ts'

const view = await demo()

useBrowser()

const button = (tablet: Tablet) => tablet.page.locator('.aircraft')
const others = (tablet: Tablet) => tablet.sent.filter(({ type }) => type !== 'cmd')
/** The two lists of facts as one object. */
const facts = (tablet: Tablet) =>
  tablet.page
    .locator('.details dt')
    .evaluateAll((all) => Object.fromEntries(all.map((dt) => [dt.textContent, dt.nextElementSibling?.textContent])))

test('a tap on the aircraft name opens the details and asks for the log, closing stops it', async () => {
  const tablet = await openTablet()
  await tablet.ready(view, { ...positionsOf(view), 'elec.gen1': 'OFF' })
  const details = tablet.page.getByRole('complementary', { name: 'Details' })
  assert.equal(await details.isVisible(), false)
  assert.equal(await button(tablet).getAttribute('aria-expanded'), 'false')
  await button(tablet).tap()
  await details.waitFor()
  assert.equal(await button(tablet).getAttribute('aria-expanded'), 'true')
  await until(() => others(tablet).length)
  assert.deepEqual(others(tablet), [{ type: 'debug', on: true }])

  const shown = await facts(tablet)
  assert.equal(shown.Aircraft, 'Demo One (demo-1)')
  assert.equal(shown.Chosen, 'automatically')
  assert.equal(shown.Link, 'connected, AIRCRAFT_READY')
  assert.equal(shown.Version, '0.1.0, real simulator')
  assert.match(shown.Controls ?? '', /^\d+ shown and operated, \d+ only shown, \d+ operated without feedback, \d+ not/)
  assert.equal(shown.Control, 'none yet')

  tablet.say({
    type: 'log',
    entries: [
      { t: 0, level: 'info', area: 'link', msg: 'connected' },
      { t: 1, level: 'error', area: 'core', msg: '<b>refused</b>', data: { id: 'elec.gen1' } },
    ],
  })
  const lines = tablet.page.locator('.log li')
  await lines.nth(1).waitFor()
  assert.deepEqual(await lines.allInnerTexts(), [
    '01:00:00.000 info link: connected',
    '01:00:00.001 error core: <b>refused</b> {"id":"elec.gen1"}',
  ])
  await tablet.page.getByRole('button', { name: 'Close', exact: true }).tap()
  await until(async () => !(await details.isVisible()))
  assert.deepEqual(others(tablet).slice(1), [{ type: 'debug', on: false }])
  assert(await button(tablet).evaluate((el) => el === document.activeElement), 'the focus goes back')
  await tablet.close()
})

test('the details name the last touched control and the answer to it', async () => {
  const tablet = await openTablet()
  await tablet.ready(view, { ...positionsOf(view), 'elec.gen1': 'OFF' })
  await tablet.tap('[data-id="elec.gen1"]')
  await until(() => tablet.commands().length)
  await button(tablet).tap()
  await until(async () => (await facts(tablet)).Control === 'GEN 1 (elec.gen1)')
  const command = tablet.sent.find(({ type }) => type === 'cmd')
  assert(command?.type === 'cmd')
  tablet.answer(command.n, 'elec.gen1', { error: 'NO_RESPONSE', message: 'The simulator did not answer.' })
  await until(async () => (await facts(tablet))['Last answer'] === 'NO_RESPONSE: The simulator did not answer.')
  const shown = await facts(tablet)
  assert.equal(shown.Type, 'korry, READ_WRITE, confidence high')
  assert.equal(shown.Operations, 'set')
  assert.equal(shown.Value, 'OFF')
  tablet.state({ 'elec.gen1': 'ON' })
  await until(async () => (await facts(tablet)).Value === 'ON', 'the new position')
  await tablet.close()
})

test('the log is asked for again after a lost connection', async () => {
  const tablet = await openTablet()
  await tablet.ready(view, positionsOf(view))
  await button(tablet).tap()
  await until(() => others(tablet).length === 1)
  await tablet.cut()
  await tablet.connected()
  await tablet.ready(view, positionsOf(view))
  await until(() => others(tablet).length === 2)
  assert.deepEqual(others(tablet)[1], { type: 'debug', on: true })
  await tablet.close()
})

test('all details can be copied as text', async () => {
  const tablet = await openTablet()
  await tablet.ready(view, positionsOf(view))
  await button(tablet).tap()
  tablet.say({ type: 'log', entries: [{ t: 0, level: 'warn', area: 'link', msg: 'slow' }] })
  await tablet.page.locator('.log li').waitFor()
  await tablet.page.evaluate(() =>
    document.addEventListener('copy', () => {
      const area = document.activeElement as HTMLTextAreaElement
      document.body.dataset.copied = area.value
    }),
  )
  await tablet.page.getByRole('button', { name: 'Copy details' }).tap()
  await tablet.page.getByRole('button', { name: 'Copied' }).waitFor()
  const text = await tablet.page.evaluate(() => document.body.dataset.copied)
  assert.match(text ?? '', /^Aircraft: Demo One \(demo-1\)\n/)
  assert.match(text ?? '', /\n01:00:00\.000 warn link: slow$/)
  await tablet.close()
})

test('with the mock simulator another aircraft can be loaded, with a real one it cannot', async () => {
  const tablet = await openTablet()
  const aircraft = [
    { key: 'demo-1', name: 'Demo One' },
    { key: 'demo-2', name: 'Demo Two' },
  ]
  await tablet.ready(view, positionsOf(view))
  await button(tablet).tap()
  assert.equal(await tablet.page.getByText('Load another mock aircraft').count(), 0)
  tablet.hello({ mode: 'mock', aircraft })
  const choice = tablet.page.locator('.details').getByRole('button', { name: 'Demo Two', exact: true })
  await choice.waitFor()
  await tablet.freeze()
  await tablet.page.locator('.details').evaluate((list) => list.dispatchEvent(new Event('scroll')))
  await choice.tap()
  await tablet.pass(200)
  assert.equal(others(tablet).length, 1, 'a finger that stops the rolling details chooses nothing')
  await choice.tap()
  await until(() => others(tablet).length === 2)
  assert.deepEqual(others(tablet)[1], { type: 'mock', aircraft: 'demo-2' })
  const pressed = tablet.page.locator('.details [aria-pressed="true"]')
  assert.deepEqual(await pressed.allInnerTexts(), ['Demo One'], 'marked only when it is loaded')
  await tablet.close()
})

test('a layout that was picked by hand can be given back', async () => {
  const tablet = await openTablet()
  await tablet.ready({ ...view, manual: true }, positionsOf(view))
  await button(tablet).tap()
  assert.equal((await facts(tablet)).Chosen, 'by hand')
  await tablet.page.getByRole('button', { name: 'Stop using this layout' }).tap()
  await until(() => others(tablet).length === 2)
  assert.deepEqual(others(tablet)[1], { type: 'select', key: null })
  await tablet.page.keyboard.press('Escape')
  await until(async () => !(await tablet.page.locator('.details').isVisible()))
  await tablet.close()
})
