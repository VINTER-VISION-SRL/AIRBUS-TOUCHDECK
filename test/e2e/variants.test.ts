/** Every aircraft in config/aircraft, from the finger on the tablet to the simulated aircraft and back. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import type { Locator } from 'playwright-core'
import type { Op } from '../../src/shared/protocol.ts'
import { until, useBrowser } from '../ui/harness.ts'
import {
  aircraft,
  type Control,
  nameOf,
  openTablet,
  reports,
  startLine,
  startServer,
  startSimulator,
  type Tablet,
  writesOf,
} from './harness.ts'

useBrowser()

interface Kind {
  fits(control: Control): unknown
  /** What a person does with it. `now` is its position. */
  touch(tablet: Tablet, el: Locator, control: Control, now: string | number | null): Promise<unknown>
}

const count = ({ def }: Control) => def.states?.length ?? 0
const onlyLight = ({ def, readable }: Control) =>
  !readable && !def.guard && !def.ops.includes('release') && def.ops.includes('press') && def.lights?.includes('ON')
const another = ({ def }: Control, now: unknown) => def.states?.find((state) => state !== now) ?? ''
/** Where a control stands on the pages, and what a screen reader says there. */
const placesOf = ({ page }: Tablet, id: string) => page.locator(`[data-id="${id}"]`)
const namesOf = (all: Element[]) => all.map((el) => [el.ariaLabel, el.ariaPressed])
const turnUp: Kind['touch'] = (tablet, el) => tablet.turnUp(el)
/** A drawn control goes one position on or back, as the finger touches one side or the other. */
const toName: Kind['touch'] = async (tablet, el, control, now) => {
  const name = another(control, now)
  if (!(await tablet.isDrawn(el))) return tablet.tap(el.getByRole('radio', { name, exact: true }))
  const { id, label, states = [] } = control.def
  // A selector that is drawn as a row of keys has a key for each position.
  if (!(await el.locator('.hit').count()))
    return tablet.tap(
      placesOf(tablet, id)
        .and(tablet.page.locator(`[aria-label="${label}, ${name}"]`))
        .first(),
    )
  const side = states.indexOf(name) > states.indexOf(String(now)) ? 0.9 : 0.1
  return tablet.tap(el.locator('.hit'), side, side)
}

/** The kinds of controls that show what they do. The first control that fits is taken, whatever its name is. */
const KINDS: Record<string, Kind> = {
  button: { fits: onlyLight, touch: (tablet, el) => tablet.tap(el) },
  korry: { fits: (control) => reports(control, 'korry'), touch: (tablet, el) => tablet.tap(el) },
  toggle: {
    fits: (control) => reports(control, 'toggle'),
    touch: async (tablet, el) => tablet.tap(el.locator((await tablet.isDrawn(el)) ? '.hit' : '.bat')),
  },
  // The page draws a selector as a switch, as a knob or as a list. That depends on the number of positions.
  selector: { fits: (control) => reports(control, 'selector') && count(control) <= 3, touch: toName },
  'round selector': {
    fits: (control) => reports(control, 'selector') && count(control) > 3 && count(control) <= 7,
    touch: toName,
  },
  'long selector': {
    fits: (control) => reports(control, 'selector') && count(control) > 7,
    touch: async (tablet, el, { def }, now) => {
      // On a drawn panel every position has a key of its own.
      if (await tablet.isDrawn(el))
        return tablet.tap(placesOf(tablet, def.id).and(tablet.page.locator('[aria-pressed="false"]')).first())
      return tablet.tap(el.getByRole('button', { name: now === def.states?.at(-1) ? /^Previous/ : /^Next/ }))
    },
  },
  rotary: { fits: (control) => reports(control, 'rotary') && control.def.ops.includes('inc'), touch: turnUp },
  number: { fits: (control) => reports(control, 'rotary') && !control.def.ops.includes('inc'), touch: turnUp },
  lever: {
    fits: (control) => reports(control, 'lever') && count(control),
    touch: async (tablet, el, control, now) => {
      const place = control.def.states?.indexOf(another(control, now)) ?? 0
      // The stops of a drawn lever are where the real ones are. Its two ends are sure to be the first and the last.
      if (await tablet.isDrawn(el)) return tablet.tap(el.locator('.hit'), 0.5, place ? 0.97 : 0.03)
      return tablet.tap(el.locator('.slot'), 0.5, (place + 0.5) / count(control))
    },
  },
  slider: {
    fits: (control) => reports(control, 'lever') && !count(control),
    touch: async (tablet, el) => tablet.tap(el.locator((await tablet.isDrawn(el)) ? '.hit' : '.slot'), 0.5, 0.1),
  },
  guarded: {
    fits: ({ def }) => def.guard && def.type === 'korry' && def.capability === 'READ_WRITE',
    async touch(tablet, el) {
      await tablet.tap(tablet.page.locator('.guard', { has: el }).locator('.cover'))
      await tablet.tap(el)
    },
  },
}

for (const one of aircraft) {
  const controls = [...one.controls.values()]
  const kinds = Object.entries(KINDS).flatMap(([kind, { fits, touch }]) => {
    const control = controls.find(fits)
    return control ? [{ kind, control, touch }] : []
  })

  test(`${one.name}: the page follows the connection and shows the whole aircraft`, async (t) => {
    const early = await startSimulator(t)
    await early.stop()
    const tablet = await openTablet(t, await startServer(t, early))
    await tablet.says('NO SIMULATOR')
    const simulator = await startSimulator(t, early)
    await tablet.says('CONNECTED')
    simulator.load(one.key)
    await tablet.says('READY')

    assert.deepEqual(await tablet.words(), ['CONNECTING', 'NO SIMULATOR', 'CONNECTED', 'LOADING', 'READY'])
    assert.equal(await tablet.page.locator('.aircraft .name').textContent(), one.name)
    await tablet.shows(one, simulator)
  })

  test(`${one.name}: the tablet and the cockpit`, async (t) => {
    const simulator = await startSimulator(t)
    simulator.load(one.key)
    const line = await startLine(t, simulator)
    const tablet = await openTablet(t, await startServer(t, line))
    await tablet.says('READY')

    await t.test('a touch moves every kind of control, and the tablet waits for the report', async () => {
      const types = (some: Control[]) => [...new Set(some.map(({ def }) => def.type))].sort()
      assert.deepEqual(types(kinds.map(({ control }) => control)), types(controls.filter(({ def }) => def.ops.length)))
      for (const { kind, control, touch } of kinds) {
        const el = await tablet.find(control)
        const before = control.state(simulator.get)
        const places = placesOf(tablet, control.def.id)
        const shown = await places.evaluateAll(namesOf)
        line.hold()
        await touch(tablet, el, control, before.value)
        await until(() => !isDeepStrictEqual(control.state(simulator.get), before), `the ${kind} in the aircraft`)
        assert.deepEqual(await places.evaluateAll(namesOf), shown, `the ${kind} before the report`)
        line.letGo()
        await tablet.follows(control, simulator)
      }
    })

    await t.test('the tablet shows within a second what moves in the cockpit', async () => {
      const displays = controls.filter(({ def }) => def.type === 'display')
      const all = [
        ...kinds.map(({ control }) => control),
        displays.find(({ def }) => def.states),
        displays.find(({ def }) => def.value),
        displays.find(({ def }) => def.lights),
      ]
      for (const control of all) {
        if (!control) continue
        const shown = nameOf(control, simulator.get)
        const { id, states, value: { min = 0, max = min + 10 } = {} } = control.def
        const { value: now } = control.state(simulator.get)
        if (control.readable) simulator.move(id, states ? another(control, now) : now === max ? min : max)
        else for (const ref of control.refs) simulator.set(ref, Number(!simulator.get(ref)))
        assert.notEqual(nameOf(control, simulator.get), shown, `${id} has not moved`)
        await tablet.follows(control, simulator, 1_000)
      }
    })

    await t.test('a key that only has a light goes on, and off with the next press', async () => {
      const keys = new Map(controls.filter(onlyLight).map((key) => [key.def.section, key]))
      for (const key of keys.values()) {
        const el = await tablet.find(key)
        const isOn = () => key.state(simulator.get).lit?.includes('ON')
        const was = isOn()
        for (const on of [!was, was]) {
          await tablet.tap(el)
          await until(() => isOn() === on, `${key.def.id} ${on ? 'on' : 'off'}`)
          await tablet.follows(key, simulator)
        }
      }
    })

    await t.test('a light with two conditions is on only while both are true', async () => {
      for (const control of controls)
        for (const [legend, condition] of Object.entries(control.raw.lights ?? {})) {
          const parts = condition.split('&&').map((part) => part.trim().split('=='))
          if (parts.length < 2) continue
          const shows = async (lit: boolean) => {
            assert.equal(control.state(simulator.get).lit?.includes(legend), lit, `${control.def.id} ${legend}`)
            await tablet.follows(control, simulator)
          }
          for (const [ref = '', wanted = 1] of parts) simulator.set(ref, Number(wanted))
          await shows(true)
          for (const [ref = '', wanted = 1] of parts) {
            simulator.set(ref, Number(!Number(wanted)))
            await shows(false)
            simulator.set(ref, Number(wanted))
            await shows(true)
          }
        }
    })

    await t.test('keys of the keyboard and keys that are held reach the aircraft', async () => {
      const arrives = async (control: Control, op: Op) => {
        const wanted = writesOf(control, op)
        await until(() => simulator.writes.length >= wanted.length, `"${op}" in the aircraft`)
        assert.deepEqual(simulator.writes.splice(0), wanted)
      }
      const panels = one.keyboards.map(({ panel }) => panel)
      const key = controls.find(
        ({ def: { panel, ops } }) => panels.includes(panel) && isDeepStrictEqual(ops, ['press']),
      )
      // A key that counts writes a new number each time, so the integration tests look after those.
      const held = controls.find(
        (control) =>
          control.def.ops.includes('release') &&
          !control.def.guard &&
          writesOf(control, 'press').every((action) => !('add' in action)),
      )
      assert.ok(key && held)
      simulator.writes.length = 0
      await tablet.tap(await tablet.find(key))
      await arrives(key, 'press')
      const lift = await tablet.press(await tablet.find(held))
      await arrives(held, 'press')
      await lift()
      await arrives(held, 'release')
    })
  })
}

test('A320neo: one click of the altitude knob is 100 or 1000 ft, as the ring says', async (t) => {
  const a320 = aircraft.find(({ key }) => key === 'a320neo')
  const [ring, alt] = ['fcu.alt_step', 'fcu.alt'].map((id) => a320?.controls.get(id))
  assert.ok(a320 && ring && alt)
  const simulator = await startSimulator(t)
  simulator.load(a320.key)
  const tablet = await openTablet(t, await startServer(t, simulator))
  await tablet.says('READY')
  simulator.move('fcu.alt', 12_300)
  const el = await tablet.find(alt)
  await tablet.follows(alt, simulator)
  for (const [step, feet] of [
    ['1000', 13_000],
    ['1000', 14_000],
    ['100', 14_100],
  ] as const) {
    if (ring.state(simulator.get).value !== step)
      await tablet.tap(tablet.control(ring.def.id).getByRole('radio', { name: step, exact: true }))
    await until(() => ring.state(simulator.get).value === step, `the ring at ${step}`)
    await tablet.follows(ring, simulator)
    await tablet.turnUp(el)
    await until(() => alt.state(simulator.get).value === feet, `${feet} ft in the aircraft`)
    await tablet.follows(alt, simulator)
  }
})

test('A320neo: what is typed on the tablet appears on the screen of the mock MCDU', async (t) => {
  const a320 = aircraft.find(({ key }) => key === 'a320neo')
  assert.ok(a320)
  const simulator = await startSimulator(t)
  simulator.load(a320.key)
  const tablet = await openTablet(t, await startServer(t, simulator, { mock: simulator }))
  await tablet.says('READY')
  const screen = tablet.page.locator('.glass pre').first()
  const press = async (...keys: string[]) => {
    for (const key of keys) {
      const control = a320.controls.get(`mcdu1.${key}`)
      assert.ok(control, key)
      await tablet.tap(await tablet.find(control))
    }
  }
  await press('init', 'a', 'b', '1', 'slash', 'c')
  await screen.getByText(/INIT.*\nAB1\/C$/s).waitFor()
  await press('clr', 'd', 'r1')
  await screen.getByText(/AB1\/D\n.*NOT A REAL SCREEN$/s).waitFor()
  await press('menu')
  await screen.getByText('MCDU MENU').waitFor()
})
