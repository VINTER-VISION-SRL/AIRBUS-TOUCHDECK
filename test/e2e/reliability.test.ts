/** What goes wrong in front of a real cockpit: refused commands, lost connections, other aircraft. */
import assert from 'node:assert/strict'
import { describe, type TestContext, test } from 'node:test'
import type { ControlState } from '../../src/shared/protocol.ts'
import { until, useBrowser } from '../ui/harness.ts'
import {
  aircraft,
  openTablet,
  reports,
  SLOW_MS,
  startLine,
  startServer,
  startSimulator,
  type Tablet,
  writesOf,
} from './harness.ts'

useBrowser()

const [one, two] = aircraft
assert.ok(one && two)
const controls = [...one.controls.values()]
/** Both aircraft have a key with this id, so only the server can tell which one a command is for. */
const korry = controls.find((control) => reports(control, 'korry') && two.controls.get(control.def.id)?.readable)
const knob = controls.find((control) => reports(control, 'rotary') && control.def.ops.includes('set'))
const held = controls.find(({ def }) => def.ops.includes('release') && !def.guard)
assert.ok(korry && knob && held)

/** The complete chain with the first aircraft in the cockpit. */
const fly = async (t: TestContext, options?: Parameters<typeof startSimulator>[1]) => {
  const simulator = await startSimulator(t, options)
  simulator.load(one.key)
  return { simulator, server: await startServer(t, simulator) }
}
type Simulator = Awaited<ReturnType<typeof startSimulator>>

/** The tablets show what the aircraft has, and a tap on the first one moves the aircraft. */
const work = async (simulator: Simulator, ...tablets: Tablet[]) => {
  const [tablet] = tablets
  const { value } = korry.state(simulator.get)
  await tablet?.tap(await tablet.find(korry))
  await until(() => korry.state(simulator.get).value !== value, 'the aircraft to follow the tablet')
  await Promise.all(tablets.map((each) => each.shows(one, simulator)))
}

// The first test takes half a minute. The others run beside it, one after the other.
describe('what can go wrong', { concurrency: 2 }, () => {
  test('an aircraft that reports nothing keeps loading, and after half a minute the page says what to do', async (t) => {
    const simulator = await startSimulator(t)
    const line = await startLine(t, simulator)
    const server = await startServer(t, line)
    server.session.on('message', (message) => {
      if (message.type === 'status' && message.state === 'AIRCRAFT_LOADING') line.hold()
    })
    const tablet = await openTablet(t, server)
    await tablet.says('CONNECTED')
    simulator.load(one.key)
    const hint = tablet.page.locator('.overlay', { hasText: `The ${one.name} does not report its switches yet.` })
    await hint.waitFor({ timeout: 30_000 + SLOW_MS })
    assert.equal((await tablet.words()).at(-1), 'LOADING')
    line.letGo()
    await tablet.says('READY')
    await work(simulator, tablet)
  })

  test('a control that stays in its place, like in a pause, does so on the tablet, which goes on after it', async (t) => {
    let holdBack = () => {}
    const { simulator, server } = await fly(t, { onWrite: () => holdBack() })
    const tablet = await openTablet(t, server)
    await tablet.says('READY')
    for (const control of [korry, knob]) {
      const { id, label } = control.def
      const el = await tablet.find(control)
      const shown = await el.getAttribute('aria-label')
      const { value } = control.state(simulator.get)
      holdBack = () => simulator.move(id, value ?? 0)
      await tablet.tap(control === knob ? el.locator('.knob') : el, 0.5, 0.25)
      await until(async () => simulator.writes.length > 0, `${id} being asked to move`)
      await tablet.page.locator('.toasts', { hasText: `${label} did not move. Is the simulator paused?` }).waitFor()
      simulator.writes.splice(0)
      const wish = tablet.page.locator('[data-waiting], .asked:not(:empty)')
      await until(async () => !(await wish.count()), 'the end of the wish')
      assert.equal(await el.getAttribute('aria-label'), shown)
    }
    holdBack = () => {}
    await tablet.says('READY')
    await work(simulator, tablet)
  })

  test('the simulator closes and starts again', async (t) => {
    const { simulator, server } = await fly(t)
    const tablet = await openTablet(t, server)
    await tablet.says('READY')
    await work(simulator, tablet)
    await simulator.stop()
    await tablet.says('RECONNECTING')
    const again = await startSimulator(t, simulator)
    await tablet.says('CONNECTED')
    again.load(one.key)
    await tablet.says('READY')
    await work(again, tablet)
  })

  test('nothing of the last aircraft stays, and no command for it reaches the next one', async (t) => {
    const { simulator, server } = await fly(t)
    const line = await startLine(t, server)
    const tablet = await openTablet(t, line)
    await tablet.says('READY')
    const el = await tablet.find(korry)

    // The tablet does not hear of the other aircraft yet.
    line.hold()
    simulator.load(two.key)
    const isReady = `${two.name} is ready.`
    await until(() => server.session.snapshot().some((m) => 'message' in m && m.message === isReady), isReady)
    await tablet.tap(el)
    line.letGo()
    await until(() => tablet.heard.some((message) => message.includes('"STALE_AIRCRAFT"')), 'the refusal')
    assert.deepEqual(simulator.writes, [])

    await tablet.says('READY')
    assert.equal(await tablet.page.locator('.aircraft .name').textContent(), two.name)
    await tablet.shows(two, simulator)
    // What the tablet first heard of it was that nothing is known yet.
    const states = tablet.heard.map((text) => JSON.parse(text)).filter(({ type }) => type === 'state')
    const { values } = states.find(({ epoch }) => epoch === states.at(-1).epoch)
    for (const { value, lit = [] } of Object.values<ControlState>(values)) assert.deepEqual([value, lit], [null, []])
  })

  test('a button that is held when the tablet loses the connection is released in the aircraft', async (t) => {
    const { simulator, server } = await fly(t)
    const line = await startLine(t, server)
    const tablet = await openTablet(t, line)
    await tablet.says('READY')
    const pressed = writesOf(held, 'press')
    const pressedAndReleased = [...pressed, ...writesOf(held, 'release')]
    const lift = await tablet.press(await tablet.find(held))
    await until(() => simulator.writes.length >= pressed.length, 'the press')
    // The tablet cannot come back before the button is up.
    line.hold()
    line.cut()
    await tablet.says('NO CONNECTION')
    await until(() => simulator.writes.length >= pressedAndReleased.length, 'the release')
    line.letGo()
    await tablet.says('READY')
    await lift()
    await work(simulator, tablet)
    assert.deepEqual(simulator.writes.slice(0, -1), pressedAndReleased)
  })

  test('the page finds a server that was started again, and shows what has moved meanwhile', async (t) => {
    const { simulator, server } = await fly(t)
    const tablet = await openTablet(t, server)
    await tablet.says('READY')
    await work(simulator, tablet)
    await server.stop()
    await tablet.says('NO CONNECTION')
    simulator.move(knob.def.id, knob.def.value?.max ?? 1)
    await startServer(t, simulator, server)
    await tablet.says('READY')
    await work(simulator, tablet)
  })

  // The page only hears that it was out of sight. Chrome does not really sleep here.
  test('a tablet that wakes up connects again at once, because it may have missed something', async (t) => {
    const { simulator, server } = await fly(t)
    const { page, ...tablet } = await openTablet(t, server)
    await tablet.says('READY')
    const sight = (hidden: boolean) =>
      page.evaluate((value) => {
        Object.defineProperty(document, 'hidden', { value, configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      }, hidden)
    await sight(true)
    const again = page.waitForEvent('websocket')
    await sight(false)
    await again
    await tablet.says('READY')
    await work(simulator, { page, ...tablet })
  })

  test('two tablets show the same, whichever of them is touched', async (t) => {
    const { simulator, server } = await fly(t)
    const [left, right] = await Promise.all([openTablet(t, server), openTablet(t, server)])
    await Promise.all([left.says('READY'), right.says('READY')])
    await work(simulator, left, right)
    await work(simulator, right, left)
  })

  test('an unknown aircraft is named, never guessed, and gets a layout only by hand', async (t) => {
    const example = { title: 'A320neo of another maker', path: 'SimObjects\\Airplanes\\another-a320neo\\aircraft.cfg' }
    const { simulator, server } = await fly(t, { installed: [{ ...one, example }] })
    const { page, says, shows, tap } = await openTablet(t, server)
    await says('NOT SUPPORTED')
    const overlay = page.locator('.overlay')
    await overlay.getByText(`"${example.title}" is not recognised, so its controls are switched off.`).waitFor()
    await overlay.getByText('its buttons may operate the wrong things').waitFor()
    assert.deepEqual(
      await overlay.locator('.choices button').allTextContents(),
      aircraft.map(({ name }) => name),
    )
    assert.equal(await page.locator('[data-id]').count(), 0)

    await tap(overlay.getByRole('button', { name: one.name, exact: true }))
    await says('READY')
    await shows(one, simulator)
    await tap(page.locator('.aircraft'))
    await page.locator('.details').getByText('by hand').waitFor()
  })
})
