/**
 * The complete product: Chrome as the tablet, the real server, the real SimConnect client and the simulated aircraft.
 * Everything but Chrome runs in the process of the test, so that a test can look into the simulated aircraft.
 */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { type AddressInfo, connect, createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import type { Locator } from 'playwright-core'
import pkg from '../../package.json' with { type: 'json' }
import { SimConnectBridge } from '../../src/bridge/simconnect.ts'
import { type Aircraft, loadAircraft } from '../../src/core/aircraft.ts'
import { log } from '../../src/core/log.ts'
import type { Control } from '../../src/core/mapping.ts'
import { Session } from '../../src/core/session.ts'
import type { SimWrite } from '../../src/mock/simconnect-server.ts'
import { type MockSimulator, startMockSimulator } from '../../src/mock/simulator.ts'
import { createGateway } from '../../src/server/gateway.ts'
import { type ControlType, type Op, SECTIONS } from '../../src/shared/protocol.ts'
import { format } from '../../src/ui/controls/control.ts'
import { newPage, until } from '../ui/harness.ts'

export const ROOT = join(import.meta.dirname, '../..')
export const { aircraft } = loadAircraft(join(ROOT, 'config/aircraft'))

/** Only a failure or a slow computer needs that long. */
export const SLOW_MS = 45_000

const running = new WeakMap<TestContext, AsyncDisposableStack>()
/** At the end of the test everything stops, the last first, after a failure as well. */
export function stopAfter(t: TestContext, stop: () => unknown) {
  const stack = running.get(t) ?? new AsyncDisposableStack()
  if (!running.has(t)) t.after(() => stack.disposeAsync())
  running.set(t, stack)
  stack.defer(async () => void (await stop()))
}

/** `onWrite` runs after the aircraft has reacted and before anyone hears of it. */
export async function startSimulator(
  t: TestContext,
  { port = 0, installed = aircraft, onWrite = (_write: SimWrite) => {} } = {},
) {
  const writes: SimWrite[] = []
  const simulator = await startMockSimulator(installed, port, (write) => {
    writes.push(write)
    onWrite(write)
  })
  stopAfter(t, () => simulator.stop())
  return { ...simulator, writes }
}

export async function startServer(
  t: TestContext,
  simulator: { port: number },
  { port = 0, known = aircraft, mock }: { port?: number; known?: typeof aircraft; mock?: MockSimulator } = {},
) {
  const session = new Session(
    new SimConnectBridge({ host: '127.0.0.1', port: simulator.port, timing: { retry: 100 } }),
    known,
  )
  const uiDir = join(ROOT, 'dist/ui')
  const gateway = createGateway({ mode: 'mock', version: pkg.version, session, aircraft: known, log, uiDir, mock })
  port = await gateway.listen(port)
  let stopped: Promise<void> | undefined
  const stop = () => {
    stopped ??= gateway.close().then(() => session.stop())
    return stopped
  }
  stopAfter(t, stop)
  session.start()
  return { port, session, stop }
}

/** A cable to a port of this computer that a test can hold, so that nothing comes back through it, and cut. */
export async function startLine(t: TestContext, { port: to }: { port: number }) {
  const ends = new Map<Socket, Socket>()
  let held = false
  const server = createServer((near) => {
    const far = connect(to, '127.0.0.1')
    ends.set(near, far)
    for (const [end, other] of [
      [near, far],
      [far, near],
    ] as const)
      end
        .on('error', () => {})
        .on('close', () => {
          ends.delete(near)
          other.destroy()
        })
    near.pipe(far)
    if (!held) far.pipe(near)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const cut = () => {
    for (const near of ends.keys()) near.destroy()
  }
  stopAfter(t, () => {
    server.close()
    cut()
  })
  return {
    port: (server.address() as AddressInfo).port,
    cut,
    hold() {
      held = true
      for (const [near, far] of ends) far.unpipe(near)
    },
    letGo() {
      held = false
      for (const [near, far] of ends) far.pipe(near)
    },
  }
}

/** What the tablet can move and what tells where it is. */
export const reports = ({ def }: Control, type: ControlType) =>
  def.type === type && def.capability === 'READ_WRITE' && !def.guard

/** What an operation writes in the simulated aircraft. */
export const writesOf = ({ plan }: Control, op: Op) => plan(op, undefined, null).filter((action) => 'ref' in action)

/** What a control has to show for the state in the simulator: its accessible name, and the parts that the eye reads. */
function faceOf({ def, state }: Control, get: MockSimulator['get']) {
  const { label, capability, states, value: number, lights } = def
  const { value, lit = [] } = state(get)
  const reading = typeof value === 'number' ? format(def, value) : (value ?? '---')
  const unit = typeof value === 'number' ? number?.unit : ''
  let words = reading
  if (capability === 'UNSUPPORTED') words = capability
  else if (lights && !states && !number) words = lit.join(' ') || 'NO LIGHT'
  else if (value === null) words = capability === 'WRITE' ? 'NO FEEDBACK' : 'NO DATA'
  return {
    name: `${label}, ${words}${unit ? ` ${unit}` : ''}${lit.length ? `, lit: ${lit.join(', ')}` : ''}`,
    // The line under a number only names the unit.
    words: unit || words,
    lamps: lights ? lit : [value ?? []].flat(),
    window: reading,
    place: reading,
  }
}
export const nameOf = (control: Control, get: MockSimulator['get']) => faceOf(control, get).name

/** The same, read in the page. No control has all the parts, and those it does not have are left as they were wanted. */
function look(all: Element[], wanted: Record<string, { name: string; lamps: (string | number)[] }>) {
  const faces: Record<string, object> = {}
  for (const el of all) {
    const id = el.getAttribute('data-id') ?? ''
    const texts = (part: string) => [...el.querySelectorAll(part)].map((each) => each.ariaLabel ?? each.textContent)
    const moved = (part: string, by: string) =>
      Number.parseFloat(el.querySelector<HTMLElement>(part)?.style.getPropertyValue(by) ?? '')
    // The name that stands at the bat, the pointer or the handle, or the one that is chosen in a list.
    const names = texts('.name')
    const marks = texts('.slot:not(.scale) .mark')
    const place = el.hasAttribute('data-blank')
      ? '---'
      : (names[moved('.switch', '--row')] ??
        names[Math.round(moved('.dial', '--angle') / 45 + (names.length - 1) / 2)] ??
        marks[Math.round(moved('.handle', '--at') * (marks.length - 1))] ??
        texts('select option:checked')[0])
    const [window] = texts('.digits')
    // A drawn key has only the legends of the real one. What it does not have cannot be lit.
    const legends = (part: string) => [...el.querySelectorAll(part)].map((each) => each.getAttribute('data-word') ?? '')
    const [drawn, lit, lamps = []] = [legends('.legend'), legends('.legend[data-lit]'), wanted[id]?.lamps]
    const dark = drawn.filter((lamp) => !lit.includes(lamp))
    // A key for one position of a selector has that position in its name, and is pressed while the selector is there.
    const released = el.ariaPressed === 'false'
    const face = {
      name: !released ? el.ariaLabel : el.ariaLabel === wanted[id]?.name ? 'not pressed' : undefined,
      // The line stays empty when another part has said it already. A drawn part has a mark, and the words in its name.
      words: texts('.word')[0] || (el.closest('.board') ? undefined : place || window),
      lamps: el.querySelector('.light')
        ? texts('.light[data-lit]')
        : drawn.length
          ? [...lamps.filter((lamp) => !dark.includes(String(lamp))), ...lit.filter((lamp) => !lamps.includes(lamp))]
          : undefined,
      window,
      place,
    }
    const found = Object.entries(face).filter(([, part]) => part !== undefined)
    // A control may stand in several places. One that is wrong is enough.
    if (JSON.stringify(faces[id] ?? wanted[id]) === JSON.stringify(wanted[id]))
      faces[id] = { ...wanted[id], ...Object.fromEntries(found) }
  }
  return faces
}

/** A tablet with the page of the server open. */
export async function openTablet(
  t: TestContext,
  { port, url = `http://127.0.0.1:${port}` }: { port: number; url?: string },
) {
  const { page, problems } = await newPage()
  page.setDefaultTimeout(SLOW_MS)
  stopAfter(t, async () => {
    await page.context().close()
    // Chrome complains about every connection that a test cuts.
    assert.deepEqual(
      problems.filter((problem) => !problem.includes('net::ERR_')),
      [],
      'errors in the browser',
    )
  })
  // Every word that ever stood there. Some stand there for a moment only.
  await page.addInitScript(() => {
    const words: string[] = []
    new MutationObserver(() => {
      const word = document.querySelector('.aircraft .state')?.textContent
      if (word && word !== words.at(-1)) words.push(word)
    }).observe(document, { subtree: true, childList: true, characterData: true })
    Object.assign(window, { words })
  })
  const heard: string[] = []
  page.on('websocket', (socket) => socket.on('framereceived', ({ payload }) => heard.push(String(payload))))
  await page.goto(url)
  const touch = await page.context().newCDPSession(page)

  const at = async (target: Locator, x: number, y: number) => {
    const box = await target.boundingBox()
    assert(box, `${target} is not on the page`)
    return { x: box.width * x, y: box.height * y, left: box.x, top: box.y }
  }
  const tablet = {
    page,
    /** Every message of the server, as it came. */
    heard,
    words: () => page.evaluate(() => (window as unknown as { words: string[] }).words),
    /** Waits until the page says this about the connection. */
    says: (word: string) => page.locator('.aircraft .state', { hasText: new RegExp(`^${word}$`) }).waitFor(),
    control: (id: string) => page.locator(`[data-id="${id}"]`),
    /** Waits until these parts of the page show what the simulated aircraft has, and nothing else is among them. */
    async agrees(found: Locator, controls: Control[], { get }: Pick<MockSimulator, 'get'>, ms = SLOW_MS) {
      const both = async () => {
        const wanted = Object.fromEntries(controls.map((control) => [control.def.id, faceOf(control, get)]))
        return [await found.evaluateAll(look, wanted), wanted] as const
      }
      await until(async () => isDeepStrictEqual(...(await both())), 'the same', ms).catch(() => {})
      assert.deepEqual(...(await both()))
    },
    shows: ({ controls }: Aircraft, simulator: Pick<MockSimulator, 'get'>) =>
      tablet.agrees(page.locator('[data-id]'), [...controls.values()], simulator),
    follows: (control: Control, simulator: Pick<MockSimulator, 'get'>, ms?: number) =>
      tablet.agrees(tablet.control(control.def.id), [control], simulator, ms),
    /** Turns to the first page where a finger can operate this control. */
    async find(wanted: Control) {
      const { id } = wanted.def
      const control = page.locator(`[data-id="${id}"]:not([data-look="window"], [data-look="light"])`).first()
      const title = await control.locator('xpath=ancestor::section').getAttribute('aria-label')
      const pages = aircraft.find(({ controls }) => controls.get(id) === wanted)?.pages ?? []
      const section = pages.find((each) => each.title === title)?.section ?? wanted.def.section
      await page.locator('nav.rail button').nth(SECTIONS.indexOf(section)).tap()
      const tab = page.locator('nav.tabs').getByRole('button', { name: title ?? '', exact: true })
      if (await tab.count()) await tab.tap()
      await control.evaluate(async (el) => {
        const { y } = el.getBoundingClientRect()
        const end = new Promise((done) => document.addEventListener('scrollend', done, { capture: true, once: true }))
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        if (y === el.getBoundingClientRect().y) return
        // A long page takes no tap while it rolls and for a tenth of a second after that.
        await end
        await new Promise((done) => setTimeout(done, 100))
      })
      return control
    },
    /** `x` and `y` are parts of its width and height. */
    async tap(target: Locator, x = 0.5, y = 0.5) {
      const { left, top, ...position } = await at(target, x, y)
      await target.tap({ position })
    },
    isDrawn: (el: Locator) => el.evaluate((el) => !!el.closest('.board')),
    /** One click up, on the upper half of a knob in a list, or on the right side of a drawn one. */
    turnUp: async (el: Locator) =>
      tablet.tap(
        el.locator('[role="slider"]'),
        ...((await tablet.isDrawn(el)) ? ([0.9] as const) : ([0.5, 0.25] as const)),
      ),
    /** Puts a finger down and keeps it there. Returns how to lift it. */
    async press(target: Locator) {
      const { x, y, left, top } = await at(target, 0.5, 0.5)
      const send = (type: 'touchStart' | 'touchEnd', touchPoints: { x: number; y: number }[]) =>
        touch.send('Input.dispatchTouchEvent', { type, touchPoints })
      await send('touchStart', [{ x: left + x, y: top + y }])
      return () => send('touchEnd', [])
    },
  }
  return tablet
}
export type Tablet = Awaited<ReturnType<typeof openTablet>>

export type { Aircraft, Control }
