import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ConnectionState } from '../../src/shared/protocol.ts'
import { aircraftOf, api, control, demo, openTablet, positionsOf, type Tablet, until, useBrowser } from './harness.ts'

const one = await demo('demo-1')
const two = await demo('demo-2')
const positions = positionsOf(one)

useBrowser()

const word = (tablet: Tablet) => tablet.page.locator('.aircraft .state').innerText()
const message = (tablet: Tablet) => tablet.page.locator('.overlay[data-on] .message').innerText()
const inert = (tablet: Tablet) =>
  tablet.page.locator('.page').evaluateAll((pages) => pages.map((page) => (page as HTMLElement).inert))
/** Marks the elements of the layout, to see later whether they are still the same ones. */
const mark = (tablet: Tablet) =>
  tablet.page.locator('.control').evaluateAll((all) => {
    for (const el of all) el.setAttribute('data-test-mark', '')
  })
const marked = (tablet: Tablet) => tablet.page.locator('.control[data-test-mark]').count()

test('the first paint shows the nine sections and says what the page is waiting for', async () => {
  const tablet = await openTablet()
  const rail = tablet.page.locator('.rail button')
  assert.deepEqual(await rail.allInnerTexts(), ['OVHD', 'FCU', 'EFIS', 'PED', 'MCDU', 'ECAM', 'DISP', 'F/CTL', 'GUIDE'])
  assert.equal(await tablet.page.locator('.rail button:enabled').count(), 0, 'sections without pages are switched off')
  assert.equal(await word(tablet), 'CONNECTING')
  assert.equal(await message(tablet), 'Connecting to TouchDeck on the PC…')
  assert.equal(await tablet.page.locator('.mock').isVisible(), false)
  await tablet.close()
})

test('every state but READY shows its word and the message of the server, and keeps the controls out of reach', async () => {
  const tablet = await openTablet()
  tablet.hello()
  const words: Partial<Record<ConnectionState, string>> = {
    DISCONNECTED: 'NO SIMULATOR',
    CONNECTING: 'CONNECTING',
    CONNECTED: 'CONNECTED',
    SIMULATOR_UNAVAILABLE: 'NO SIMULATOR',
    AIRCRAFT_LOADING: 'LOADING',
    RECONNECTING: 'RECONNECTING',
  }
  tablet.aircraft(one, positions)
  for (const [state, text] of Object.entries(words) as [ConnectionState, string][]) {
    tablet.status(state, `Message for ${state}.`)
    await tablet.page.getByText(`Message for ${state}.`).waitFor()
    assert.equal(await word(tablet), text)
    assert.deepEqual([...new Set(await inert(tablet))], [true], `${state} must not let anybody operate the controls`)
    await tablet.tap('[data-id="elec.gen1"]')
  }
  assert.deepEqual(tablet.commands(), [])

  tablet.status('AIRCRAFT_READY', 'Demo One is ready.')
  await tablet.page.locator('.aircraft[data-ready]').waitFor()
  assert.equal(await tablet.page.locator('.overlay[data-on]').count(), 0)
  assert.equal(await tablet.page.locator('.aircraft .name').innerText(), 'Demo One')
  assert.equal(await word(tablet), 'READY')
  assert.deepEqual([...new Set(await inert(tablet))], [false])
  await tablet.close()
})

test('a lost connection keeps the layout but makes it inert, and the next connection brings it back', async () => {
  const tablet = await openTablet()
  await tablet.ready(one, { ...positions, 'elec.gen1': 'OFF' })
  await mark(tablet)
  const controls = await marked(tablet)

  await tablet.cut({ accept: false })
  await tablet.page.locator('.overlay[data-on]').waitFor()
  assert.equal(await word(tablet), 'NO CONNECTION')
  assert.match(await message(tablet), /^No connection to TouchDeck on the PC\. Check that it is running/)
  assert.deepEqual([...new Set(await inert(tablet))], [true])
  assert.equal(await tablet.control('elec.gen1').locator('.word').innerText(), 'OFF', 'the last positions stay')
  await tablet.tap('[data-id="elec.gen1"]')

  tablet.allow()
  await tablet.connected()
  await tablet.ready(one, { ...positions, 'elec.gen1': 'ON' })
  await tablet.control('elec.gen1').getByText('ON', { exact: true }).last().waitFor()
  assert.equal(await marked(tablet), controls, 'the layout is not built again')
  assert.equal(await tablet.page.locator('.overlay[data-on]').count(), 0)
  assert.deepEqual(tablet.commands(), [], 'a tap without connection is not sent later')
  await tablet.close()
})

test('a short break is repaired without a word, and a PC that no longer answers is noticed', async () => {
  const tablet = await openTablet()
  await tablet.ready(one, positions)
  await tablet.freeze()
  await tablet.cut({ accept: false })
  await until(async () => (await inert(tablet))[0], 'inert pages')
  await tablet.pass(300)
  assert.equal(await tablet.page.getByText('No connection to TouchDeck').count(), 0)
  tablet.allow()
  await tablet.pass(1_000)
  await tablet.connected()
  await tablet.ready(one, positions)

  // The socket stays open, but nobody answers behind it.
  tablet.allow(false)
  await tablet.page.route('**/api/info', (route) => route.abort())
  tablet.problems.length = 0
  await tablet.pass(5_000)
  await until(async () => (await inert(tablet))[0], 'inert pages')
  await until(async () => {
    await tablet.pass(50)
    return (await word(tablet)) === 'NO CONNECTION'
  }, 'the word for a lost connection')
  assert.match(tablet.problems.splice(0).join(), /ERR_FAILED/)
  await tablet.close()
})

test('another aircraft gets its own layout, and commands carry the new epoch', async () => {
  const tablet = await openTablet()
  await tablet.ready(one, positions)
  await mark(tablet)
  assert.equal(await tablet.control('ped.arm').count(), 0)
  tablet.aircraft(two, positionsOf(two))
  await tablet.page.getByText('Demo Two', { exact: true }).waitFor()
  assert.equal(await marked(tablet), 0, 'nothing of the old layout is left')
  assert.equal(await tablet.control('ped.arm').count(), 1)
  await tablet.tap('[data-id="elec.gen1"]')
  await until(() => tablet.commands().length)
  assert.equal(tablet.sent.findLast((m) => m.type === 'cmd')?.epoch, tablet.epoch)

  tablet.aircraft(null)
  tablet.status('SIMULATOR_UNAVAILABLE', 'MSFS is not connected.')
  await tablet.page.getByText('MSFS is not connected.').waitFor()
  assert.equal(await tablet.page.locator('.control').count(), 0)
  await tablet.close()
})

test('positions of an earlier aircraft are ignored', async () => {
  const tablet = await openTablet()
  await tablet.ready(one, { ...positions, 'elec.gen1': 'OFF', 'elec.volts': 25 })
  tablet.state({ 'elec.gen1': 'ON' }, { epoch: tablet.epoch - 1 })
  tablet.state({ 'elec.gen1': 'ON' }, { epoch: tablet.epoch - 1, full: true })
  tablet.state({ 'elec.volts': 26 })
  await tablet.control('elec.volts').getByText('26').waitFor()
  assert.equal(await tablet.control('elec.gen1').locator('.word').innerText(), 'OFF')
  await tablet.close()
})

test('a change of one control touches only that control in the page', async () => {
  const tablet = await openTablet()
  await tablet.ready(one, { ...positions, 'elec.gen1': 'OFF' })
  await tablet.page.evaluate(() => {
    const touched: string[] = []
    Object.assign(window, { touched })
    new MutationObserver((records) => {
      for (const { target } of records) {
        const el = target instanceof Element ? target : target.parentElement
        touched.push(el?.closest<HTMLElement>('.control')?.dataset.id ?? `outside: ${el?.outerHTML.slice(0, 80)}`)
      }
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
  })
  tablet.state({ 'elec.gen1': 'ON' })
  await tablet.control('elec.gen1').locator('.word', { hasText: 'ON' }).waitFor()
  const touched = await tablet.page.evaluate(() => (window as unknown as { touched: string[] }).touched)
  assert.deepEqual([...new Set(touched)], ['elec.gen1'])
  await tablet.close()
})

test('a panel on two pages follows the aircraft on both', async () => {
  const tablet = await openTablet()
  const page = { section: 'overhead' as const, title: 'ONE', panels: ['PANEL'] }
  const twice = aircraftOf([control('beacon', { states: ['OFF', 'ON'] })], [page, { ...page, title: 'TWO' }])
  await tablet.ready(twice, { beacon: 'OFF' })
  const names = () => tablet.control('beacon').evaluateAll((all) => all.map((el) => el.ariaLabel))
  assert.deepEqual(await names(), ['BEACON, OFF', 'BEACON, OFF'])
  tablet.state({ beacon: 'ON' })
  await until(async () => (await names()).join() === 'BEACON, ON,BEACON, ON', 'both')
  await tablet.close()
})

test('an aircraft that is not recognised can be given a layout by hand, after a warning', async () => {
  const tablet = await openTablet()
  const title = '<img src=x onerror=alert(1)> 747'
  tablet.hello({ aircraft: [one, two].map(({ key, name }) => ({ key, name })) })
  tablet.status('AIRCRAFT_UNSUPPORTED', 'This aircraft is not recognised, so its controls are switched off.', {
    detected: { title, path: 'SimObjects/Airplanes/x' },
  })
  await tablet.page.getByText('This aircraft is not recognised').waitFor()
  assert.equal(await word(tablet), 'NOT SUPPORTED')
  assert(await tablet.page.getByText(title).isVisible(), 'the title is shown as text, never as HTML')
  assert(await tablet.page.getByText('its buttons may operate the wrong things').isVisible())
  assert.deepEqual(await tablet.page.locator('.choices button').allInnerTexts(), ['Demo One', 'Demo Two'])
  const choice = tablet.page.getByRole('button', { name: 'Demo Two' })
  await tablet.freeze()
  await tablet.page.locator('.overlay').evaluate((list) => list.dispatchEvent(new Event('scroll')))
  await choice.tap()
  await tablet.pass(200)
  assert.deepEqual(tablet.sent, [], 'a finger that stops a rolling list chooses nothing')
  await choice.tap()
  await until(() => tablet.sent.length)
  assert.deepEqual(tablet.sent, [{ type: 'select', key: 'demo-2' }])
  await tablet.close()
})

test('a server of another version is not talked to; the page asks to be reloaded', async () => {
  const tablet = await openTablet()
  tablet.hello({ protocol: 99 })
  tablet.aircraft(one, positions)
  tablet.status('AIRCRAFT_READY')
  await tablet.page.getByText('another version than this page').waitFor()
  assert.equal(await tablet.page.locator('.overlay[data-on]').count(), 1)
  assert(await tablet.page.getByRole('button', { name: 'Reload' }).isVisible())
  assert.equal(await tablet.page.locator('.control').count(), 0)
  await tablet.close()
})

test('the mock banner is in sight in every state and on every page', async () => {
  const tablet = await openTablet()
  const onTop = async (when: string) => {
    const at = await tablet.at('.mock')
    const seen = await tablet.page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest('.mock') !== null,
      at,
    )
    assert(seen, `the banner is hidden ${when}`)
    assert.equal(await tablet.page.locator('.mock').innerText(), 'MOCK SIMULATOR')
  }
  tablet.hello({ mode: 'mock' })
  await tablet.page.locator('.mock').waitFor()
  await onTop('without an aircraft')
  tablet.aircraft(one, positions)
  tablet.status('AIRCRAFT_LOADING')
  await onTop('while an aircraft loads')
  tablet.status('AIRCRAFT_READY')
  await tablet.page.locator('.aircraft[data-ready]').waitFor()
  for (const section of ['OVHD', 'FCU', 'PED', 'MCDU']) {
    await tablet.page.locator('.rail button', { hasText: section }).tap()
    await onTop(`in ${section}`)
  }
  await tablet.page.locator('.aircraft').tap()
  await tablet.page.locator('.details').waitFor()
  await onTop('with the details open')
  await tablet.cut({ accept: false })
  await tablet.page.getByText('No connection to TouchDeck').waitFor()
  await onTop('without a connection')
  await tablet.close()
})

test('the night switch changes the colours, says so, and is remembered', async () => {
  const tablet = await openTablet()
  const { page } = tablet
  const look = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--panel').trim())
  const button = page.locator('.night')
  const day = await look()
  const before = await button.getAttribute('aria-pressed')
  await button.tap()
  assert.notEqual(await look(), day)
  assert.notEqual(await button.getAttribute('aria-pressed'), before)
  const night = await look()
  await page.reload()
  await page.locator('.night').waitFor()
  assert.equal(await look(), night)
  await page.locator('.night').tap()
  assert.equal(await look(), day)
  await tablet.close()
})

test('a PC that answers the check with an error still counts as there', async () => {
  const tablet = await openTablet()
  await tablet.ready(one, positions)
  await tablet.freeze()
  api.info = null
  await tablet.pass(5_500)
  assert.deepEqual([...new Set(await inert(tablet))], [false], 'an answer is an answer: the PC is there')
  tablet.problems.length = 0
  await tablet.close()
})
