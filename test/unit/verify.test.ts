import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type TestContext, test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { buildFamily, loadAircraft } from '../../src/core/aircraft.ts'
import { compileControl, type RawControl } from '../../src/core/mapping.ts'
import { Session } from '../../src/core/session.ts'
import {
  type Check,
  fingerprint,
  fingerprints,
  kindOf,
  type VerifyOptions,
  VerifyStopped,
  verify,
} from '../../src/core/verify.ts'
import { FakeBridge } from '../helpers/fake-bridge.ts'

const A320 = { title: 'Airbus A320neo', path: 'SimObjects/a320/aircraft.cfg' }

const define = (id: string, rest: Partial<RawControl>) =>
  ({ section: 'overhead', panel: 'P', label: id, confidence: 'high', id, ...rest }) as RawControl
const onOff = { OFF: 0, ON: 1 }
const bat = define('a.bat', { type: 'korry', states: onOff, read: 'L:BAT', write: 'L:BAT' })
const bcn = define('a.bcn', { type: 'toggle', states: onOff, read: 'L:BCN', write: { toggle: 'L:BCN_CMD=1' } })
const knob = define('a.knob', {
  type: 'selector',
  states: { OFF: 0, AUTO: 1, ON: 2 },
  read: 'L:KNOB',
  write: 'L:KNOB',
})
const hdg = define('a.hdg', { type: 'rotary', value: { min: 0, max: 359 }, read: 'L:HDG', write: 'L:HDG' })
const crs = define('a.crs', { type: 'rotary', read: 'L:CRS', write: { inc: 'L:CRS_UP=1', dec: 'L:CRS_DOWN=1' } })
const volts = define('a.volts', { type: 'display', value: { unit: 'V', decimals: 1 }, read: 'L:VOLTS' })
const button = define('a.button', { type: 'button', write: { press: 'L:BUTTON=1', release: 'L:BUTTON=0' } })

type Rule = (value: number) => Record<string, number>
/** Nothing is reported back. */
const silent: ReturnType<Rule> = {}

/** Every variable takes the value it is given, unless a rule names what the simulator reports instead. */
class Cockpit extends FakeBridge {
  rules: Record<string, Rule> = {}
  override execute(action: { ref: string; value?: number }) {
    super.execute(action)
    const { ref, value = 0 } = action
    const values = this.rules[ref]?.(value) ?? { [ref]: value }
    queueMicrotask(() => this.emit('values', values))
  }
}

function setup(
  t: TestContext,
  controls: RawControl[],
  values: Record<string, number>,
  rules: Record<string, Rule> = {},
) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const bridge = new Cockpit()
  bridge.rules = rules
  const variants = [{ key: 'a320', name: 'A320neo', match: [{ path: 'a320' }], example: { title: '', path: 'a320' } }]
  const pages = (['overhead', 'fcu'] as const).map((section) => ({ section, title: section, panels: ['P'] }))
  const session = new Session(bridge, buildFamily({ family: 'A320', variants, pages }, { controls }))
  const load = () => {
    bridge.emit('aircraft', A320)
    bridge.emit('values', values)
  }
  session.start()
  bridge.emit('open', 'Test simulator')
  load()

  /** What was finished, also when the run ended early. */
  const finished: Check[] = []
  /** Runs the check with a fast clock. */
  const run = async (options: VerifyOptions = {}): Promise<Check[]> => {
    let running = true
    const onCheck = (check: Check) => finished.push(check)
    const checks = verify(session, { pauseMs: 0, onCheck, ...options }).finally(() => {
      running = false
    })
    checks.catch(() => {}) // the test looks at the error
    for (let i = 0; running && i < 10_000; i++) {
      t.mock.timers.tick(20)
      await flush()
    }
    assert.equal(running, false, 'the check does not end')
    assert.equal(session.listenerCount('message'), 0, 'a listener is left')
    return checks
  }
  return { bridge, session, load, run, finished, sent: bridge.sent }
}

/** A knob that only knows steps. */
const steps = (start: number, turn: (value: number) => number): Record<string, Rule> => {
  let value = start
  const by = (change: number) => () => {
    value = turn(value + change)
    return { 'L:CRS': value }
  }
  return { 'L:CRS_UP': by(1), 'L:CRS_DOWN': by(-1) }
}

test('every other position is tried once, then the original one is put back', async (t) => {
  let on = 0
  const flip = () => {
    on = 1 - on
    return { 'L:BCN': on }
  }
  const { run, sent } = setup(t, [knob, bcn], { 'L:KNOB': 1, 'L:BCN': 0 }, { 'L:BCN_CMD': flip })
  assert.deepEqual(await run(), [
    { id: 'a.knob', result: 'pass' },
    { id: 'a.bcn', result: 'pass' },
  ])
  assert.deepEqual(sent, ['L:KNOB=0', 'L:KNOB=2', 'L:KNOB=1', 'L:BCN_CMD=1', 'L:BCN_CMD=1'])
})

test('a control that never reacts fails, is put back all the same and does not stop the run', async (t) => {
  const values = { 'L:KNOB': 1, 'L:BCN': 0, 'L:HDG': 100 }
  const { run, sent } = setup(t, [knob, bcn, hdg], values, { 'L:KNOB': () => silent, 'L:BCN_CMD': () => silent })
  const missing = 'the simulator did not report it back'
  assert.deepEqual(await run(), [
    { id: 'a.knob', result: 'fail', detail: `OFF: ${missing}; ON: ${missing}` },
    { id: 'a.bcn', result: 'fail', detail: `ON: ${missing}` },
    { id: 'a.hdg', result: 'pass' },
  ])
  // The beacon may have moved without a report, so it is toggled a second time.
  const toggled = ['L:BCN_CMD=1', 'L:BCN_CMD=1']
  assert.deepEqual(sent, ['L:KNOB=0', 'L:KNOB=2', 'L:KNOB=1', ...toggled, 'L:HDG=101', 'L:HDG=100'])
})

test('an error from the simulator is shown in its own words, without the code', async (t) => {
  const { bridge, run } = setup(t, [bat], { 'L:BAT': 0 })
  bridge.rules['L:BAT'] = () => {
    setTimeout(() => bridge.emit('problem', { ref: 'L:BAT', message: 'The simulator does not know L:BAT' }), 10)
    return silent
  }
  assert.deepEqual(await run(), [{ id: 'a.bat', result: 'fail', detail: 'ON: The simulator does not know L:BAT' }])
})

test('a control that cannot be put back is reported with its original position', async (t) => {
  const stuck: Rule = (value) => (value === 0 ? silent : { 'L:BAT': value })
  const { run, sent } = setup(t, [bat, hdg], { 'L:BAT': 0, 'L:HDG': 100 }, { 'L:BAT': stuck })
  assert.deepEqual(await run(), [
    { id: 'a.bat', result: 'fail', detail: 'NOT PUT BACK, move it to OFF by hand' },
    { id: 'a.hdg', result: 'pass' },
  ])
  assert.deepEqual(sent, ['L:BAT=1', 'L:BAT=0', 'L:HDG=101', 'L:HDG=100'])
})

test('a slow control fails, but is not reported as away when it comes back late', async (t) => {
  const { bridge, run } = setup(t, [bat], { 'L:BAT': 0 })
  bridge.rules['L:BAT'] = (value) => {
    setTimeout(() => bridge.emit('values', { 'L:BAT': value }), 3_200)
    return silent
  }
  const detail = 'ON: the simulator did not report it back'
  assert.deepEqual(await run({ pauseMs: 600 }), [{ id: 'a.bat', result: 'fail', detail }])
})

test('a control that moves late and then stays there is reported as not put back', async (t) => {
  const { bridge, run } = setup(t, [bat], { 'L:BAT': 0 })
  bridge.rules['L:BAT'] = (value) => {
    if (value) setTimeout(() => bridge.emit('values', { 'L:BAT': value }), 2_500)
    return silent
  }
  const detail = 'NOT PUT BACK, move it to OFF by hand; ON: the simulator did not report it back'
  assert.deepEqual(await run(), [{ id: 'a.bat', result: 'fail', detail }])
})

test('a number goes one step up, or down from its maximum', async (t) => {
  const spd = { ...hdg, id: 'a.spd', read: 'L:SPD', write: 'L:SPD' }
  const qnh = { ...hdg, id: 'a.qnh', value: { min: 0, max: 1, step: 0.1 }, read: 'L:QNH', write: 'L:QNH' }
  const { run, sent } = setup(t, [hdg, spd, qnh], { 'L:HDG': 359, 'L:SPD': 358, 'L:QNH': 0.2 })
  assert.deepEqual(await run(), [
    { id: 'a.hdg', result: 'pass' },
    { id: 'a.spd', result: 'pass' },
    { id: 'a.qnh', result: 'pass' },
  ])
  assert.deepEqual(sent, ['L:HDG=358', 'L:HDG=359', 'L:SPD=359', 'L:SPD=358', 'L:QNH=0.3', 'L:QNH=0.2'])
})

test('a knob that only knows steps is turned there and back, also from 359 to 0', async (t) => {
  const { run, sent } = setup(
    t,
    [crs],
    { 'L:CRS': 359 },
    steps(359, (value) => (value + 360) % 360),
  )
  assert.deepEqual(await run(), [{ id: 'a.crs', result: 'pass' }])
  assert.deepEqual(sent, ['L:CRS_UP=1', 'L:CRS_DOWN=1'])
})

for (const [end, limit] of Object.entries({
  'its maximum': { value: { max: 2 } },
  'its last position': { type: 'selector' as const, states: { OFF: 0, AUTO: 1, ON: 2 } },
}))
  test(`a knob that only knows steps is turned down from ${end}`, async (t) => {
    const rules = steps(2, (value) => Math.min(value, 2))
    const { run, sent } = setup(t, [{ ...crs, ...limit }], { 'L:CRS': 2 }, rules)
    assert.deepEqual(await run(), [{ id: 'a.crs', result: 'pass' }])
    assert.deepEqual(sent, ['L:CRS_DOWN=1', 'L:CRS_UP=1'])
  })

test('a step to a position TouchDeck does not know is not a pass', async (t) => {
  const selector = { ...crs, type: 'selector' as const, states: { OFF: 0, ON: 2 } }
  const { run } = setup(
    t,
    [selector],
    { 'L:CRS': 0 },
    steps(0, (value) => value),
  )
  const detail = 'step up: the simulator did not report it back'
  assert.deepEqual(await run(), [{ id: 'a.crs', result: 'fail', detail }])
})

const UP = 'L:CRS_UP=1'
const DOWN = 'L:CRS_DOWN=1'

for (const [op, action, after] of [
  ['inc', UP, 6],
  ['dec', DOWN, 4],
] as const)
  test(`a knob that only knows "${op}" is treated like a button`, async (t) => {
    const oneWay = { ...crs, write: { [op]: action } }
    const { run, sent } = setup(
      t,
      [oneWay],
      { 'L:CRS': 5 },
      steps(5, (value) => value),
    )
    assert.equal((await run())[0]?.result, 'manual')
    assert.deepEqual(sent, [])
    const detail = `before the press: 5, after it: ${after}`
    assert.deepEqual(await run({ ask: async () => true }), [{ id: 'a.crs', result: 'manual', detail, seen: true }])
    assert.deepEqual(sent, [action])
  })

const noAnswer = 'step up: the simulator did not report it back'
const positions = { type: 'selector' as const, states: { OFF: 0, AUTO: 1, ON: 2 } }
const atEndStop = () => steps(1, (value) => Math.min(value, 1))
const swapped = () => ({ 'L:CRS_UP': () => ({ 'L:CRS': 0 }), 'L:CRS_DOWN': () => ({ 'L:CRS': 1 }) })

/** All of these knobs start at 1. */
for (const [name, limit, rules, expected, result, detail] of [
  ['at an end stop is put back', {}, atEndStop(), [UP, DOWN, UP], 'pass'],
  [
    'that stops before its last position is put back, but fails',
    positions,
    atEndStop(),
    [UP, DOWN, UP],
    'fail',
    noAnswer,
  ],
  [
    'with a wrong step up cannot be put back',
    {},
    { ...swapped(), 'L:CRS_UP': () => silent, 'L:CRS_DOWN': () => ({ 'L:CRS': 0 }) },
    [UP, DOWN, UP],
    'fail',
    `NOT PUT BACK, move it to 1 by hand; ${noAnswer}`,
  ],
  [
    'that goes down too far is not turned again',
    {},
    { 'L:CRS_UP': () => ({ 'L:CRS': 2 }), 'L:CRS_DOWN': () => ({ 'L:CRS': 0 }) },
    [UP, DOWN],
    'fail',
    'NOT PUT BACK, move it to 1 by hand',
  ],
  ['that turns the wrong way fails', {}, swapped(), [UP, DOWN], 'fail', 'step up: it went from 1 to 0'],
  [
    'with positions that turns the wrong way fails',
    positions,
    swapped(),
    [UP, DOWN],
    'fail',
    'step up: it went from AUTO to OFF',
  ],
  [
    'with a maximum that turns far the wrong way fails',
    { value: { max: 359 } },
    { ...swapped(), 'L:CRS_UP': () => ({ 'L:CRS': -5 }) },
    [UP, DOWN],
    'fail',
    'step up: it went from 1 to -5',
  ],
] as [string, Partial<RawControl>, Record<string, Rule>, string[], Check['result'], string?][])
  test(`a knob ${name}`, async (t) => {
    const { run, sent } = setup(t, [{ ...crs, ...limit }], { 'L:CRS': 1 }, rules)
    assert.deepEqual(await run(), [{ id: 'a.crs', result, ...(detail && { detail }) }])
    assert.deepEqual(sent, expected)
  })

for (const [way, limit, late, expected] of [
  ['up', {}, 6, [UP, DOWN]],
  ['down', { value: { max: 5 } }, 4, [DOWN, UP]],
] as const)
  test(`a knob that moves ${way} late is not turned further away`, async (t) => {
    const { bridge, run, sent } = setup(t, [{ ...crs, ...limit }], { 'L:CRS': 5 })
    const [first, second] = way === 'up' ? ['L:CRS_UP', 'L:CRS_DOWN'] : ['L:CRS_DOWN', 'L:CRS_UP']
    bridge.rules = {
      [first]: () => {
        setTimeout(() => bridge.emit('values', { 'L:CRS': late }), 4_000)
        return silent
      },
      [second]: () => silent,
    }
    const detail = `NOT PUT BACK, move it to 5 by hand; step ${way}: the simulator did not report it back`
    assert.deepEqual(await run(), [{ id: 'a.crs', result: 'fail', detail }])
    assert.deepEqual(sent, expected)
  })

test('a toggle that moves late is toggled back only once', async (t) => {
  let on = 0
  const { bridge, run, sent } = setup(t, [bcn], { 'L:BCN': 0 })
  bridge.rules['L:BCN_CMD'] = () => {
    on = 1 - on
    setTimeout((value) => bridge.emit('values', { 'L:BCN': value }), 2_300, on)
    return silent
  }
  const detail = 'ON: the simulator did not report it back'
  assert.deepEqual(await run({ pauseMs: 600 }), [{ id: 'a.bcn', result: 'fail', detail }])
  assert.deepEqual(sent, ['L:BCN_CMD=1', 'L:BCN_CMD=1'])
})

test('a position that does not last is not a pass', async (t) => {
  const fan = { ...bat, id: 'a.fan', read: 'L:FAN', write: 'L:FAN' }
  const mode = { ...knob, id: 'a.mode', write: { inc: 'L:MODE_UP=1', dec: 'L:MODE_DOWN=1' } }
  const values = { 'L:BAT': 0, 'L:FAN': 0, 'L:CRS': 5, 'L:KNOB': 1 }
  const { bridge, run, sent } = setup(t, [bat, fan, crs, mode], values)
  /** The simulator reports what it was sent, but the aircraft changes it a moment later. */
  const briefly = (ref: string, value: number, later: number) => {
    setTimeout(() => bridge.emit('values', { [ref]: later }), 80)
    return { [ref]: value }
  }
  bridge.rules = {
    'L:BAT': (value) => briefly('L:BAT', value, 0),
    'L:FAN': (value) => briefly('L:FAN', value, 1),
    'L:CRS_UP': () => briefly('L:CRS', 6, 5),
    'L:MODE_UP': () => briefly('L:KNOB', 2, 7), // no position of this knob
    'L:MODE_DOWN': () => ({ 'L:KNOB': 1 }),
  }
  const gone = 'it did not stay there'
  assert.deepEqual(await run({ pauseMs: undefined }), [
    { id: 'a.bat', result: 'fail', detail: `ON: ${gone}` },
    { id: 'a.fan', result: 'fail', detail: 'NOT PUT BACK, move it to OFF by hand' },
    { id: 'a.crs', result: 'manual', detail: 'jumps back by itself: step up; not tried: step down' },
    { id: 'a.mode', result: 'fail', detail: `step up: ${gone}` },
  ])
  // The knob went back by itself, so it needs no step down.
  assert.deepEqual(sent.slice(4), [UP, 'L:MODE_UP=1', 'L:MODE_DOWN=1'])
})

test('without a value nothing is moved', async (t) => {
  const { run, sent } = setup(t, [bat, hdg, volts], { 'L:VOLTS': 28.06 })
  const [first, second, third] = await run()
  assert.equal(first?.result, 'fail')
  assert.match(first?.detail ?? '', /^no value from the simulator/)
  assert.equal(second?.result, 'fail')
  assert.deepEqual(third, { id: 'a.volts', result: 'pass', detail: '28.1 V' })
  assert.deepEqual(sent, [])
})

test('what a wrong variable name would show too cannot be confirmed, but the cockpit can differ', async (t) => {
  const light = (id: string, on: string) => define(id, { type: 'display', lights: { FAULT: on } })
  const controls = [
    ...[volts, bat, { ...volts, id: 'a.amps', read: 'L:AMPS' }],
    ...[light('a.lit', 'L:LIT'), light('a.dark', 'L:DARK'), light('a.no_power', 'L:DARK == 0')],
    light('a.unknown', 'L:UNKNOWN'),
  ]
  const { run } = setup(t, controls, { 'L:BAT': 0, 'L:AMPS': 0, 'L:LIT': 1, 'L:DARK': 0 })
  const asked: string[] = []
  const answer = (seen: boolean) => ({
    ask: async ({ id }: { id: string }) => {
      asked.push(id)
      return seen
    },
  })
  const results = (checks: Check[]) => checks.map(({ id, result, seen }) => [id, result, seen])
  const checks = await run(answer(true))
  assert.deepEqual(results(checks), [
    ['a.volts', 'fail', undefined],
    ['a.bat', 'pass', true],
    ['a.amps', 'manual', undefined],
    ['a.lit', 'pass', true],
    ['a.dark', 'manual', undefined],
    ['a.no_power', 'manual', undefined],
    ['a.unknown', 'fail', undefined],
  ])
  assert.deepEqual(asked, ['a.bat', 'a.amps', 'a.lit', 'a.dark', 'a.no_power'])
  const nothing = 'as with a wrong variable name'
  assert.deepEqual(
    checks.slice(2, 6).map(({ detail }) => detail),
    [`0 V, ${nothing}`, 'FAULT lit', `nothing lit, ${nothing}`, `FAULT lit, ${nothing}`],
  )
  assert.deepEqual(results(await run(answer(false))).slice(2), [
    ['a.amps', 'manual', false],
    ['a.lit', 'pass', false],
    ['a.dark', 'manual', false],
    ['a.no_power', 'manual', false],
    ['a.unknown', 'fail', undefined],
  ])
  assert.deepEqual(results(await run())[2], ['a.amps', 'manual', undefined])
})

test('a yes names what always looked as with a wrong variable name', async (t) => {
  const lights = { FAULT: 'L:FAULT', OFF: 'L:BAT == 0', AVAIL: 'L:AVAIL', COLD: 'L:TEMP == 0' }
  const start = define('a.start', { type: 'button', states: onOff, read: 'L:START', write: { press: 'K:START' } })
  const never = { ...start, id: 'a.never', read: 'L:NEVER' }
  const unknown = define('a.unknown', { type: 'button', lights: { ON: 'L:UNKNOWN' }, write: 'K:START' })
  const controls = [{ ...bat, lights }, start, never, unknown, { ...volts, lights: { LOW: 'L:LOW' } }]
  const values = { 'L:BAT': 0, 'L:FAULT': 0, 'L:AVAIL': 0, 'L:TEMP': 0, 'L:START': 0, 'L:VOLTS': 28, 'L:LOW': 0 }
  const { run } = setup(t, controls, values, {
    'L:BAT': (value) => ({ 'L:BAT': value, 'L:AVAIL': value }),
    'K:START': () => silent,
  })
  const unproven = (checks: Check[]) => checks.map((check) => check.unproven)
  const proven = controls.map(() => undefined)
  const named = [['FAULT', 'COLD'], ['value'], ['value'], ['ON'], ['LOW']]
  assert.deepEqual(unproven(await run({ ask: async () => true })), named)
  assert.deepEqual(unproven(await run({ ask: async () => false })), proven)
  assert.deepEqual(unproven(await run()), proven)
})

test('the person hears what TouchDeck showed, or swapped positions would stay hidden', async (t) => {
  const light = define('a.light', { type: 'korry', lights: { ON: 'L:LIGHT' }, write: 'K:LIGHT_PUSH' })
  const dead = { ...hdg, id: 'a.dead', read: 'L:DEAD', write: 'L:DEAD' }
  const controls = [knob, { ...bat, lights: { OFF: 'L:BAT == 0' } }, hdg, crs, button, light, volts, dead]
  const values = { 'L:KNOB': 1, 'L:BAT': 0, 'L:HDG': 100, 'L:CRS': 5, 'L:LIGHT': 0, 'L:VOLTS': 28.06, 'L:DEAD': 5 }
  const { run } = setup(t, controls, values, {
    ...steps(5, (value) => value),
    'K:LIGHT_PUSH': () => ({ 'L:LIGHT': 1 }),
    'L:DEAD': () => silent,
  })
  const heard: unknown[] = []
  await run({
    ask: async ({ id }, _check, _jumpsBack, shown) => {
      heard.push([id, shown])
      return true
    },
  })
  assert.deepEqual(heard, [
    ['a.knob', 'OFF, then ON, then back to AUTO'],
    ['a.bat', 'ON (nothing lit), then back to OFF (OFF lit)'],
    ['a.hdg', '101, then back to 100'],
    ['a.crs', '6, then back to 5'],
    ['a.button', undefined],
    ['a.light', 'ON lit'],
    ['a.volts', '28.1 V'],
    ['a.dead', undefined],
  ])
})

test('a button is pressed only when somebody watches, and only once', async (t) => {
  const light = define('a.light', { type: 'korry', lights: { ON: 'L:LIGHT' }, write: 'K:LIGHT_PUSH' })
  const vs = define('a.vs', {
    type: 'rotary',
    write: { inc: 'K:VS_UP', dec: 'K:VS_DN', push: 'K:VS_IN', pull: 'K:VS_OUT' },
  })
  const { run, sent } = setup(t, [button, light, vs], { 'L:LIGHT': 0 }, { 'K:LIGHT_PUSH': () => ({ 'L:LIGHT': 1 }) })
  const detail = 'not pressed, because nobody was asked to watch'
  assert.deepEqual(await run(), [
    { id: 'a.button', result: 'manual', detail },
    { id: 'a.light', result: 'manual', detail },
    { id: 'a.vs', result: 'manual', detail },
  ])
  assert.deepEqual(sent, [])

  assert.deepEqual(await run({ ask: async () => true }), [
    { id: 'a.button', result: 'manual', seen: true },
    { id: 'a.light', result: 'manual', detail: 'before the press: nothing lit, after it: ON lit', seen: true },
    { id: 'a.vs', result: 'manual', detail: 'tried: step up, step down, push, pull', seen: true },
  ])
  assert.deepEqual(sent, ['L:BUTTON=1', 'L:BUTTON=0', 'K:LIGHT_PUSH', 'K:VS_UP', 'K:VS_DN', 'K:VS_IN', 'K:VS_OUT'])
})

test('a press that cannot be sent fails and does not stop the run', async (t) => {
  const refuse = () => {
    throw new Error('The simulator refuses this')
  }
  const { run } = setup(t, [button, bat], { 'L:BAT': 0 }, { 'L:BUTTON': refuse })
  const detail = 'press: The simulator refuses this; release: The simulator refuses this'
  assert.deepEqual(await run({ ask: async () => undefined }), [
    { id: 'a.button', result: 'fail', detail },
    { id: 'a.bat', result: 'pass' },
  ])
})

/** Every control that can move the aircraft, ruin the flight or not be undone. */
const NEVER_MOVED = {
  'it is for a fire or an evacuation': [
    ...['fire.eng1_pb', 'fire.eng1_agent1', 'fire.apu_agent', 'fire.test', 'evac.cmd'],
    ...['cargo.fwd_agent', 'cargo.aft_agent', 'cargo.fwd_disch'],
  ],
  'it belongs to the landing gear': ['gear.lever', 'gear.grav_ext'],
  'the aircraft could roll away': ['brk.park', 'brk.parking', 'ground.chocks'],
  'it moves the aircraft': ['ground.pushback'],
  'it starts, stops or drives an engine': [
    ...['eng.master1', 'eng.man_start_2', 'eng.start1', 'eng.thr1', 'eng.rev2', 'eng.throttle'],
  ],
  'it is for emergency power and cannot be put back': [
    ...['hyd.rat_man_on', 'emer.man_on', 'emer.gen', 'emer.gen_test', 'emer.rat_test'],
  ],
  'a disconnected generator drive stays disconnected': ['elec.idg1', 'elec.idg4_disc'],
  'it dumps fuel': ['fuel.jettison', 'fuel.jett_arm'],
  'it is for a landing on water': ['press.ditching'],
  'it drops the oxygen masks': ['oxy.mask_man_on', 'oxy.pax_deploy'],
}

for (const [why, ids] of Object.entries(NEVER_MOVED))
  test(`never touched, because ${why}: ${ids.join(', ')}`, async (t) => {
    const controls = ids.flatMap((id) => [
      { ...bat, id },
      { ...button, id: `${id}_pb` },
    ])
    const { run, sent } = setup(t, controls, { 'L:BAT': 0 })
    const checks = await run({ ask: async () => assert.fail('there is nothing to see') })
    assert.deepEqual(
      checks,
      controls.map(({ id }) => ({ id, result: 'skipped', detail: `not touched, because ${why}` })),
    )
    assert.deepEqual(sent, [])
  })

test('what only sounds like a risky control is checked', () => {
  const fine = [
    ...['eng.mode_sel', 'eng.ign', 'cargo.smoke_test', 'cargo.aft_temp', 'emer.gen1_line', 'elec.bat1', 'elec.gen1'],
    ...['brk.antiskid', 'brk.fan', 'fuel.ctr_l', 'press.mode_sel', 'oxy.crew_supply', 'hyd.eng1_pump'],
    ...['a.gear', 'a.fire', 'fcu.ap_disc', 'fcu.athr_disc'], // disconnecting only makes a sound
  ]
  for (const id of fine) assert.equal(kindOf(compileControl({ ...bat, id })), 'move', id)
})

test('looking at a risky system moves nothing, so its displays are checked', () => {
  for (const id of ['gear.nose', 'fire.light', 'fuel.jett_qty', 'brk.park_press'])
    assert.equal(kindOf(compileControl({ ...volts, id })), 'read', id)
})

test('risky and guarded controls are never touched', async (t) => {
  const reasons = {
    'fire.eng1': 'it is for a fire or an evacuation',
    'eng.master1': 'it starts, stops or drives an engine',
    'a.guarded': 'it is under a guard',
    'gear.guarded': 'it belongs to the landing gear',
    'fire.test': 'it is for a fire or an evacuation',
    'a.fuel_cutoff': 'it stops an engine',
    'a.guarded_cutoff': 'it stops an engine',
  }
  const controls = [
    { ...bat, id: 'fire.eng1' },
    { ...bat, id: 'eng.master1' },
    { ...bat, id: 'a.guarded', guard: true },
    { ...bat, id: 'gear.guarded', guard: true },
    { ...button, id: 'fire.test' },
    // The ids of another cockpit say nothing, so its file does.
    { ...bat, id: 'a.fuel_cutoff', risk: 'it stops an engine' },
    { ...bat, id: 'a.guarded_cutoff', risk: 'it stops an engine', guard: true },
    { ...hdg, id: 'eng.mode' },
    { ...hdg, id: 'a.gear' },
  ]
  const { run, sent } = setup(t, controls, { 'L:BAT': 0, 'L:HDG': 1 })
  const asked: string[] = []
  const ask = async ({ id }: { id: string }) => asked.push(id) > 0
  const checks = await run({ ask })
  assert.deepEqual(
    checks.slice(0, -2),
    Object.entries(reasons).map(([id, why]) => ({ id, result: 'skipped', detail: `not touched, because ${why}` })),
  )
  assert.deepEqual(asked, ['eng.mode', 'a.gear'])
  assert.deepEqual(sent, ['L:HDG=2', 'L:HDG=1', 'L:HDG=2', 'L:HDG=1'])
})

test('a control is not moved when it could not be put back', async (t) => {
  const start = { ...knob, id: 'a.start', write: { AUTO: 'L:KNOB=1', ON: 'L:KNOB=2' } } // no way back to OFF
  const only = { ...knob, id: 'a.only', write: { OFF: 'L:KNOB=0' } } // no way to leave OFF
  const beyond = { ...hdg, id: 'a.beyond', value: { min: 0, max: 50 } }
  const fine = { ...hdg, id: 'a.fine', value: { min: 0, max: 200, step: 0.01, decimals: 1 } } // the step is too small to be shown
  const blind = define('a.blind', { type: 'lever', states: onOff, write: 'L:BLIND' })
  const { run, sent } = setup(t, [start, only, beyond, fine, blind], { 'L:KNOB': 0, 'L:HDG': 100 })
  const stays = (home: string) => `not moved, because TouchDeck cannot move it away from ${home} and back`
  assert.deepEqual(await run({ ask: async () => assert.fail('there is nothing to see') }), [
    { id: 'a.start', result: 'skipped', detail: stays('OFF') },
    { id: 'a.only', result: 'skipped', detail: stays('OFF') },
    { id: 'a.beyond', result: 'skipped', detail: stays('100') },
    { id: 'a.fine', result: 'skipped', detail: stays('100') },
    {
      id: 'a.blind',
      result: 'skipped',
      detail: 'not moved, because its position cannot be read and so not be put back',
    },
  ])
  assert.deepEqual(sent, [])
})

test('a pass names everything that was not tried', async (t) => {
  const write = { OFF: 'L:KNOB=0', AUTO: 'L:KNOB=1', inc: 'K:KNOB_UP', push: 'K:KNOB_PUSH' }
  const { run, sent } = setup(t, [{ ...knob, write }], { 'L:KNOB': 0 })
  assert.deepEqual(await run(), [{ id: 'a.knob', result: 'pass', detail: 'not tried: ON, step up, push' }])
  assert.deepEqual(sent, ['L:KNOB=1', 'L:KNOB=0'])
})

test('a person gets a second to follow each movement, the automatic check hurries', async (t) => {
  const seconds: number[] = []
  const timed =
    (ref: string): Rule =>
    (value) => {
      seconds.push(Math.round(Date.now() / 1_000))
      return { [ref]: value }
    }
  const rules = { 'L:KNOB': timed('L:KNOB'), 'L:BUTTON': timed('L:BUTTON') }
  const { run } = setup(t, [volts, knob, button], { 'L:VOLTS': 28, 'L:KNOB': 1 }, rules)
  await run({ ask: async () => true, pauseMs: undefined })
  assert.deepEqual(seconds.splice(0), [1, 2, 3, 5, 6]) // 4: the knob is back, now look at the button
  await run({ pauseMs: undefined })
  assert.deepEqual(seconds, [7, 7, 7])
})

test('other controls that change are listed as effects', async (t) => {
  const power: Rule = (value) => ({ 'L:BAT': value, 'L:VOLTS': value * 28 })
  const { run } = setup(t, [bat, volts, hdg], { 'L:BAT': 0, 'L:VOLTS': 0, 'L:HDG': 5 }, { 'L:BAT': power })
  assert.deepEqual(await run(), [
    { id: 'a.bat', result: 'pass', effects: ['a.volts'] },
    { id: 'a.volts', result: 'manual', detail: '0 V, as with a wrong variable name' },
    { id: 'a.hdg', result: 'pass' },
  ])
})

test('what can end the power or the alignment comes last and unsupported controls are left out', async (t) => {
  const controls = [
    { ...bat, id: 'ground.gpu' },
    { ...bat, id: 'apu.master' },
    { ...bat, id: 'elec.bat1' },
    { ...bat, id: 'adirs.ir1' },
    define('a.none', { type: 'button' }),
    { ...hdg, id: 'elec.x' },
    knob,
  ]
  const { run } = setup(t, controls, { 'L:BAT': 0, 'L:HDG': 5, 'L:KNOB': 0 })
  const progress: unknown[] = []
  const checks = await run({ onCheck: ({ id }, done) => progress.push([id, done]) })
  assert.deepEqual(
    checks.map(({ id }) => id),
    ['a.knob', 'adirs.ir1', 'elec.bat1', 'elec.x', 'apu.master', 'ground.gpu'],
  )
  assert.deepEqual(progress, [
    ['a.knob', 1],
    ['adirs.ir1', 2],
    ['elec.bat1', 3],
    ['elec.x', 4],
    ['apu.master', 5],
    ['ground.gpu', 6],
  ])
})

test('one section can be checked alone', async (t) => {
  const { run, sent } = setup(t, [bat, { ...hdg, section: 'fcu' }, knob], { 'L:BAT': 0, 'L:HDG': 5, 'L:KNOB': 0 })
  assert.deepEqual(await run({ section: 'fcu' }), [{ id: 'a.hdg', result: 'pass' }])
  assert.deepEqual(sent, ['L:HDG=6', 'L:HDG=5'])
})

const LOCKS = { LOCK: 0, NORM: 1, UNLOCK: 2 }
const door = define('a.door', { type: 'selector', states: LOCKS, read: 'L:DOOR', write: 'L:DOOR' })
/** TouchDeck lets go of the switch itself. */
const released = {
  ...door,
  write: { LOCK: ['L:DOOR=0', 'wait:500', 'L:DOOR=1'], NORM: 'L:DOOR=1', UNLOCK: ['L:DOOR=2', 'wait:500', 'L:DOOR=1'] },
}
const trim = define('a.trim', {
  type: 'rotary',
  value: { min: 0, max: 2, step: 1 },
  read: 'L:DOOR',
  write: { inc: ['L:DOOR=2', 'wait:200', 'L:DOOR=1'], dec: ['L:DOOR=0', 'wait:200', 'L:DOOR=1'] },
})
const bothWays = 'LOCK: the simulator did not report it back; UNLOCK: the simulator did not report it back'
const jumps = 'jumps back by itself: LOCK, UNLOCK'

/** All of these switches rest in the middle, at 1. Without a person nobody knows whether they work. */
for (const [name, raw, rules, result, detail, spring, expected] of [
  [
    'that TouchDeck releases',
    released,
    {},
    'manual',
    jumps,
    jumps,
    ['L:DOOR=0', 'L:DOOR=1', 'L:DOOR=2', 'L:DOOR=1', 'L:DOOR=1'],
  ],
  [
    'that only knows steps',
    trim,
    {},
    'manual',
    'jumps back by itself: step up',
    'jumps back by itself: step up',
    ['L:DOOR=2', 'L:DOOR=1', 'L:DOOR=0', 'L:DOOR=1'],
  ],
  [
    'that is faster than the simulator can report',
    door,
    { 'L:DOOR': () => ({ 'L:DOOR': 1 }) },
    'fail',
    bothWays,
    jumps,
    ['L:DOOR=0', 'L:DOOR=2', 'L:DOOR=1'],
  ],
  [
    'with a spring on one side only',
    door,
    { 'L:DOOR': (value: number) => ({ 'L:DOOR': Math.min(value, 1) }) },
    'fail',
    'UNLOCK: the simulator did not report it back',
    'jumps back by itself: UNLOCK',
    ['L:DOOR=0', 'L:DOOR=2', 'L:DOOR=1'],
  ],
] as [string, RawControl, Record<string, Rule>, Check['result'], string, string, string[]][])
  test(`a switch with a spring ${name} is neither broken nor proven until a person has watched it`, async (t) => {
    const { id } = raw
    const { run, sent } = setup(t, [raw], { 'L:DOOR': 1 }, rules)
    assert.deepEqual(await run(), [{ id, result, detail }])
    assert.deepEqual(sent.splice(0), expected)

    const questions: unknown[] = []
    const answer = (seen: boolean | undefined) => async (_: unknown, check: Check, jumpsBack?: string) => {
      questions.push([check.result, jumpsBack])
      return seen
    }
    assert.deepEqual(await run({ ask: answer(true) }), [{ id, result: 'pass', detail: spring, seen: true }])
    assert.deepEqual(await run({ ask: answer(false) }), [{ id, result, detail, seen: false }])
    assert.deepEqual(await run({ ask: answer(undefined) }), [{ id, result, detail }])
    assert.deepEqual(questions, Array(3).fill([result, spring.replace('jumps back by itself: ', '')]))
  })

test('a control without a spring that jumps back is broken, whatever the person has seen', async (t) => {
  const still = (ref: string, value: number) => ({ [ref]: () => ({ [ref]: value }) })
  const lever = define('a.lever', { type: 'lever', states: onOff, read: 'L:LEVER', write: 'L:LEVER' })
  const values = { 'L:BAT': 0, 'L:LEVER': 0, 'L:HDG': 5, 'L:DOOR': 1, 'L:KNOB': 1 }
  const { bridge, run } = setup(t, [bat, lever, hdg, door, knob], values, {
    ...still('L:BAT', 0),
    ...still('L:LEVER', 0),
    ...still('L:HDG', 5),
    'L:DOOR': (value) => (value === 2 ? silent : { 'L:DOOR': 0 }), // stays at LOCK
  })
  bridge.rules['L:KNOB'] = (value) => {
    if (value === 0) setTimeout(() => bridge.emit('problem', { ref: 'L:KNOB', message: 'No such variable' }), 10)
    return { 'L:KNOB': 1 }
  }
  const asked: unknown[] = []
  const ask = async ({ id }: { id: string }, _: Check, jumpsBack?: string) => {
    asked.push([id, jumpsBack])
    return true
  }
  const missing = 'the simulator did not report it back'
  assert.deepEqual(await run({ ask }), [
    { id: 'a.bat', result: 'fail', detail: `ON: ${missing}`, seen: true, unproven: ['value'] },
    { id: 'a.lever', result: 'fail', detail: `ON: ${missing}`, seen: true, unproven: ['value'] },
    { id: 'a.hdg', result: 'fail', detail: `6: ${missing}`, seen: true },
    {
      id: 'a.door',
      result: 'fail',
      detail: `NOT PUT BACK, move it to NORM by hand; UNLOCK: ${missing}`,
      seen: true,
    },
    { id: 'a.knob', result: 'fail', detail: `OFF: No such variable; ON: ${missing}`, seen: true },
  ])
  assert.deepEqual(
    asked,
    ['a.bat', 'a.lever', 'a.hdg', 'a.door', 'a.knob'].map((id) => [id, undefined]),
  )
})

test('a position that was only passed on the way to another one was not reached', async (t) => {
  const { bridge, run } = setup(t, [door], { 'L:DOOR': 2 })
  bridge.rules['L:DOOR'] = (value) => {
    if (value !== 0) return silent
    setTimeout(() => bridge.emit('values', { 'L:DOOR': 0 }), 10)
    setTimeout(() => bridge.emit('values', { 'L:DOOR': 2 }), 20)
    return { 'L:DOOR': 1 }
  }
  const [check] = await run({ pauseMs: undefined })
  assert.deepEqual([check?.result, check?.detail?.split(': ')[0]], ['fail', 'LOCK'])
  assert.match(`${check?.detail}`, /; NORM: the simulator did not report it back$/)
})

test('a knob that has reached its end stop has no spring', async (t) => {
  const { run } = setup(t, [{ ...crs, ...positions }], { 'L:CRS': 1 }, atEndStop())
  const ask = async (_: unknown, __: Check, jumpsBack?: string) => !jumpsBack
  assert.deepEqual(await run({ ask }), [{ id: 'a.crs', result: 'fail', detail: noAnswer, seen: true }])
})

test('a switch with a spring can start from a position where it stays', async (t) => {
  const { bridge, run, sent } = setup(t, [door], { 'L:DOOR': 0 })
  bridge.rules['L:DOOR'] = (value) => {
    if (value === 2) setTimeout(() => bridge.emit('values', { 'L:DOOR': 1 }), 80)
    return { 'L:DOOR': value }
  }
  const detail = 'jumps back by itself: UNLOCK'
  assert.deepEqual(await run({ pauseMs: undefined }), [{ id: 'a.door', result: 'manual', detail }])
  assert.deepEqual(sent, ['L:DOOR=1', 'L:DOOR=2', 'L:DOOR=0'])
})

test('the answer is kept, and a control can be repeated', async (t) => {
  const { run, finished, sent } = setup(t, [bat, button, hdg], { 'L:BAT': 0, 'L:HDG': 5 })
  const answers = ['repeat', false, true, undefined] as const
  const asked: Check[] = []
  const checks = await run({ ask: async (_, check) => answers[asked.push(check) - 1] })
  assert.deepEqual(checks, [
    { id: 'a.bat', result: 'pass', seen: false },
    { id: 'a.button', result: 'manual', seen: true },
    { id: 'a.hdg', result: 'pass' },
  ])
  assert.deepEqual(finished, checks)
  assert.deepEqual(sent.slice(0, 4), ['L:BAT=1', 'L:BAT=0', 'L:BAT=1', 'L:BAT=0'])
})

test('a repeat still puts back the position from before the first try', async (t) => {
  let works = false
  const rule: Rule = (value) => (value === 0 && !works ? silent : { 'L:BAT': value })
  const { run, sent } = setup(t, [bat], { 'L:BAT': 0 }, { 'L:BAT': rule })
  const details: unknown[] = []
  const ask = async (_: unknown, { detail }: Check) => {
    works = true
    return details.push(detail) === 1 ? 'repeat' : true
  }
  assert.deepEqual(await run({ ask }), [{ id: 'a.bat', result: 'pass', seen: true }])
  assert.deepEqual(details, ['NOT PUT BACK, move it to OFF by hand', undefined])
  assert.deepEqual(sent, ['L:BAT=1', 'L:BAT=0', 'L:BAT=1', 'L:BAT=0'])
})

test('a repeat compares with the position the first try has left', async (t) => {
  let tries = 0
  const rules: Record<string, Rule> = {
    'L:CRS_UP': () => (tries ? silent : { 'L:CRS': 6 }),
    'L:CRS_DOWN': () => (tries ? { 'L:CRS': 5 } : silent),
  }
  const { run, sent } = setup(t, [crs], { 'L:CRS': 5 }, rules)
  const ask = async () => (tries++ ? undefined : 'repeat')
  assert.deepEqual(await run({ ask }), [{ id: 'a.crs', result: 'fail', detail: noAnswer }])
  assert.deepEqual(sent, [UP, DOWN, UP, DOWN])
})

test('a repeat can start from a position TouchDeck does not know', async (t) => {
  let end = 7
  const rules = { 'L:CRS_DOWN': () => ({ 'L:CRS': 1 }), 'L:CRS_UP': () => ({ 'L:CRS': end }) }
  const { run, sent } = setup(t, [{ ...crs, ...positions }], { 'L:CRS': 2 }, rules)
  const ask = async (_: unknown, { result }: Check) => {
    end = 2
    return result === 'fail' ? 'repeat' : undefined
  }
  assert.deepEqual(await run({ ask }), [{ id: 'a.crs', result: 'pass' }])
  assert.deepEqual(sent, [DOWN, UP, DOWN, UP])
})

test('stopping puts the current control back and keeps what was finished', async (t) => {
  const stop = new AbortController()
  const rule: Rule = (value) => {
    if (value) return { 'L:KNOB': value }
    stop.abort()
    return silent
  }
  const { run, sent } = setup(t, [hdg, knob, bat], { 'L:HDG': 5, 'L:KNOB': 1, 'L:BAT': 0 }, { 'L:KNOB': rule })
  assert.deepEqual(await run({ signal: stop.signal }), [{ id: 'a.hdg', result: 'pass' }])
  assert.deepEqual(sent.slice(2), ['L:KNOB=0', 'L:KNOB=1'])

  // The signal is still aborted, so another run does nothing at all.
  assert.deepEqual(await run({ signal: stop.signal }), [])
  assert.equal(sent.length, 4)
})

test('stopping waits until a slow knob is back', async (t) => {
  const stop = new AbortController()
  const { bridge, run, sent } = setup(t, [crs, bat], { 'L:CRS': 5, 'L:BAT': 0 })
  bridge.rules = {
    'L:CRS_UP': () => {
      stop.abort()
      return { 'L:CRS': 6 }
    },
    'L:CRS_DOWN': () => {
      setTimeout(() => bridge.emit('values', { 'L:CRS': 5 }), 300)
      return silent
    },
  }
  assert.deepEqual(await run({ signal: stop.signal }), [])
  assert.deepEqual(sent, [UP, DOWN])
})

test('stopping releases a button at once and presses nothing else', async (t) => {
  const stop = new AbortController()
  const times: number[] = []
  const press: Rule = () => {
    times.push(Date.now())
    stop.abort()
    return silent
  }
  const write = { press: 'L:BUTTON=1', release: 'L:BUTTON=0', push: 'K:BUTTON_PUSH' }
  const { run, sent } = setup(t, [bat, { ...button, write }], { 'L:BAT': 0 }, { 'L:BUTTON': press })
  const checks = await run({ ask: async () => true, signal: stop.signal, pauseMs: 1_000 })
  assert.deepEqual(checks, [{ id: 'a.bat', result: 'pass', seen: true }])
  assert.deepEqual(sent.slice(2), ['L:BUTTON=1', 'L:BUTTON=0'])
  const [pressed = 0, released = 0] = times
  assert.ok(released - pressed < 500, `released after ${released - pressed} ms`)
})

test('stopping does not hide a control that is not back', async (t) => {
  const stop = new AbortController()
  const stuck: Rule = (value) => {
    stop.abort()
    return value === 0 ? silent : { 'L:BAT': value }
  }
  const { run } = setup(t, [bat, hdg], { 'L:BAT': 0, 'L:HDG': 5 }, { 'L:BAT': stuck })
  assert.deepEqual(await run({ signal: stop.signal }), [
    { id: 'a.bat', result: 'fail', detail: 'NOT PUT BACK, move it to OFF by hand' },
  ])
})

test('nothing moves in the air, and a take-off ends the run before the next control', async (t) => {
  const { bridge, run, finished, sent } = setup(t, [bat, hdg], { 'L:BAT': 0, 'L:HDG': 100 })
  const ground = (value: number) => bridge.emit('values', { 'A:SIM ON GROUND,Bool': value })
  const isStopped = (ids: string[]) => (error: unknown) => {
    assert.ok(error instanceof VerifyStopped)
    assert.equal(error.message, 'The aircraft is in the air.')
    assert.deepEqual(
      finished.map(({ id }) => id),
      ids,
    )
    return true
  }
  ground(0)
  await assert.rejects(run(), isStopped([]))
  assert.deepEqual(sent, [])

  ground(1)
  bridge.rules['L:BAT'] = (value) => {
    if (value) ground(0)
    return { 'L:BAT': value }
  }
  await assert.rejects(run(), isStopped(['a.bat']))
  assert.deepEqual(sent, ['L:BAT=1', 'L:BAT=0'], 'it was put back, and the heading stays alone')
})

test('nothing is sent after the flight has changed', async (t) => {
  const { bridge, run, finished, load, sent } = setup(t, [hdg, knob, bat], { 'L:HDG': 5, 'L:KNOB': 1, 'L:BAT': 0 })
  bridge.rules['L:KNOB'] = () => {
    queueMicrotask(load) // the same aircraft again, ready at once
    return silent
  }
  await assert.rejects(run(), (error: VerifyStopped) => {
    assert.ok(error instanceof VerifyStopped)
    assert.match(error.message, /flight was restarted/)
    assert.deepEqual(finished, [{ id: 'a.hdg', result: 'pass' }])
    return true
  })
  assert.deepEqual(sent.slice(2), ['L:KNOB=0'])
})

test('a lost connection ends the run at once and names the control that was moving', async (t) => {
  const { bridge, session, run, finished, sent } = setup(t, [hdg, knob, bat], { 'L:HDG': 5, 'L:KNOB': 1, 'L:BAT': 0 })
  bridge.rules['L:KNOB'] = (value) => {
    if (value === 0) return { 'L:KNOB': 0 }
    setTimeout(() => bridge.emit('closed', { wasOpen: true, reason: 'gone' }), 100)
    return silent
  }
  await assert.rejects(run(), (error: VerifyStopped) => {
    assert.equal(error.message, 'The connection to the simulator was lost. P / a.knob may not be back at AUTO.')
    assert.deepEqual(finished, [{ id: 'a.hdg', result: 'pass' }])
    return true
  })
  assert.deepEqual(sent.slice(2), ['L:KNOB=0', 'L:KNOB=2'])
  assert.ok(Date.now() < 1_000, `it still waited ${Date.now()} ms`)
  await assert.rejects(verify(session), /No aircraft is ready/)
})

test('a connection that is lost at an end stop ends the run in the same way', async (t) => {
  const { bridge, run, finished, sent } = setup(t, [bat, crs], { 'L:BAT': 0, 'L:CRS': 1 })
  bridge.rules = {
    'L:CRS_UP': () => silent,
    'L:CRS_DOWN': () => {
      setTimeout(() => bridge.emit('closed', { wasOpen: true, reason: 'gone' }), 100)
      return { 'L:CRS': 0 }
    },
  }
  await assert.rejects(run(), (error: VerifyStopped) => {
    assert.ok(error instanceof VerifyStopped)
    assert.deepEqual(finished, [{ id: 'a.bat', result: 'pass' }])
    return true
  })
  assert.deepEqual(sent.slice(2), [UP, DOWN])
})

test('a question nobody answers does not hold up the end', async (t) => {
  const stop = new AbortController()
  const { run } = setup(t, [bat, hdg], { 'L:BAT': 0, 'L:HDG': 5 })
  const ask = () => {
    stop.abort()
    return new Promise<undefined>(() => {})
  }
  assert.deepEqual(await run({ ask, signal: stop.signal }), [{ id: 'a.bat', result: 'pass' }])
})

test('the fingerprint changes with everything a control reads or sends, and with nothing else', () => {
  const raw = define('a.x', {
    type: 'rotary',
    states: { LOW: 0, HIGH: 1 },
    value: { min: 0, max: 9, scale: 2 },
    read: 'L:X',
    write: { set: 'K:X={VALUE},1,2,3,4', push: ['K:Y', 'wait:100'] },
    lights: { FAULT: 'L:F' },
  })
  const set = (event: string) => ({ write: { set: event, push: ['K:Y', 'wait:100'] } })
  const others: Partial<RawControl>[] = [
    { type: 'selector' },
    { states: { LOW: 0, HIGH: 2 } },
    { states: { HIGH: 1, LOW: 0 } }, // the order says which way is up
    { states: undefined },
    { value: { min: 0, max: 9, scale: 3 } },
    { value: { min: 0, max: 8, scale: 2 } },
    { read: 'L:X2' },
    { read: { if: 'L:X', then: 1, else: 0 } },
    { lights: { FAULT: 'L:F2' } },
    { lights: { OFF: 'L:F' } },
    { write: { set: 'K:X={VALUE},1,2,3,4', push: ['K:Y', 'wait:200'] } },
    set('K:X=1,{VALUE},2,3,4'),
    set('K:X={VALUE},0,2,3,4'),
    set('K:X={VALUE},1,0,3,4'),
    set('K:X={VALUE},1,2,0,4'),
    set('K:X={VALUE},1,2,3,0'),
    set('K:X={VALUE},1,2,3'),
  ]
  const all = [raw, ...others.map((other) => ({ ...raw, ...other }))].map(fingerprint)
  assert.equal(new Set(all).size, all.length)

  const same = { label: 'X', panel: 'Q', note: 'n', sources: ['s'], confidence: 'low' as const }
  assert.equal(fingerprint({ ...raw, ...same }), fingerprint(raw))
  assert.equal(fingerprint(raw), '2a9b59d80587', 'calculated in another way, every finished check is lost')
})

test('every control of every variant has a fingerprint, and a family that cannot be read is left out', (t) => {
  const demo = join(import.meta.dirname, '../fixtures/aircraft')
  const dir = mkdtempSync(join(tmpdir(), 'touchdeck-'))
  t.after(() => rmSync(dir, { recursive: true }))
  cpSync(join(demo, 'demo'), join(dir, 'a-broken'), { recursive: true })
  writeFileSync(join(dir, 'a-broken/controls.json'), '{')
  writeFileSync(join(dir, 'README.md'), 'no family')
  cpSync(join(demo, 'demo'), join(dir, 'demo'), { recursive: true })

  const idsOf = (ids: Iterable<string>) => [...ids].sort()
  const found = fingerprints(dir)
  const { aircraft } = loadAircraft(demo)
  assert.deepEqual(
    [...found].map(([key, controls]) => [key, idsOf(controls.keys())]),
    aircraft.map(({ key, controls }) => [key, idsOf(controls.keys())]),
  )
  const written = JSON.parse(readFileSync(join(demo, 'demo/controls.json'), 'utf8')).controls as RawControl[]
  for (const controls of found.values()) {
    for (const print of controls.values()) assert.match(print, /^\w{12}$/)
    for (const raw of written.filter(({ id }) => controls.has(id)))
      assert.equal(
        controls.get(raw.id),
        fingerprint(raw),
        `${raw.id}: loading must not change it, or finished checks are lost`,
      )
  }
  assert.deepEqual(fingerprints(join(dir, 'nowhere')), new Map())
})
