import assert from 'node:assert/strict'
import { type TestContext, test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { buildFamily } from '../../src/core/aircraft.ts'
import type { RawControl } from '../../src/core/mapping.ts'
import { Session } from '../../src/core/session.ts'
import { type Check, type VerifyOptions, VerifyStopped, verify } from '../../src/core/verify.ts'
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
  const pages = [{ section: 'overhead' as const, title: 'P', panels: ['P'] }]
  const session = new Session(bridge, buildFamily({ family: 'A320', variants, pages }, { controls }))
  const load = () => {
    bridge.emit('aircraft', A320)
    bridge.emit('values', values)
  }
  session.start()
  bridge.emit('open', 'Test simulator')
  load()

  /** Runs the check with a fast clock. */
  const run = async (options: VerifyOptions = {}): Promise<Check[]> => {
    let running = true
    const checks = verify(session, { pauseMs: 0, ...options }).finally(() => {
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
  return { bridge, session, load, run, sent: bridge.sent }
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
  const qnh = { ...hdg, id: 'a.qnh', value: { step: 0.1 }, read: 'L:QNH', write: 'L:QNH' }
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
    { id: 'a.crs', result: 'fail', detail: `step up: ${gone}` },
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

test('displays and lights need something to compare', async (t) => {
  const light = (id: string, ref: string) => define(id, { type: 'display', lights: { FAULT: ref } })
  const controls = [volts, bat, light('a.lit', 'L:LIT'), light('a.dark', 'L:DARK')]
  const { run } = setup(t, controls, { 'L:BAT': 0, 'L:LIT': 1, 'L:DARK': 0 })
  const asked: string[] = []
  const ask = async ({ id }: { id: string }) => asked.push(id) > 0
  const checks = await run({ ask })
  assert.deepEqual(
    checks.map(({ id, result, seen }) => [id, result, seen]),
    [
      ['a.volts', 'fail', undefined],
      ['a.bat', 'pass', true],
      ['a.lit', 'pass', true],
      ['a.dark', 'manual', undefined],
    ],
  )
  assert.equal(checks[2]?.detail, 'FAULT lit')
  assert.deepEqual(asked, ['a.bat', 'a.lit'])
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
    { id: 'a.vs', result: 'manual', seen: true },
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

test('risky controls are never touched', async (t) => {
  const risky = ['fire.eng1', 'evac.cmd', 'gear.lever', 'eng.master1', 'eng.man_start_2']
  const controls = [
    ...risky.map((id) => ({ ...bat, id })),
    { ...bat, id: 'a.guarded', guard: true },
    { ...button, id: 'fire.test' },
    { ...hdg, id: 'eng.mode' },
    { ...hdg, id: 'a.gear' },
  ]
  const { run, sent } = setup(t, controls, { 'L:BAT': 0, 'L:HDG': 1 })
  const asked: string[] = []
  const ask = async ({ id }: { id: string }) => asked.push(id) > 0
  const checks = await run({ ask })
  const detail = 'not touched, please check it by hand'
  assert.deepEqual(
    checks.slice(0, -2),
    [...risky, 'a.guarded', 'fire.test'].map((id) => ({ id, result: 'skipped', detail })),
  )
  assert.deepEqual(asked, ['eng.mode', 'a.gear'])
  assert.deepEqual(sent, ['L:HDG=2', 'L:HDG=1', 'L:HDG=2', 'L:HDG=1'])
})

test('a control is not moved when it could not be put back', async (t) => {
  const start = { ...knob, id: 'a.start', write: { AUTO: 'L:KNOB=1', ON: 'L:KNOB=2' } } // no way back to OFF
  const only = { ...knob, id: 'a.only', write: { OFF: 'L:KNOB=0' } } // no way to leave OFF
  const beyond = { ...hdg, id: 'a.beyond', value: { min: 0, max: 50 } }
  const fine = { ...hdg, id: 'a.fine', value: { step: 0.01, decimals: 1 } } // the step is too small to be shown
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
      result: 'manual',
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
    { id: 'a.volts', result: 'pass', detail: '0 V' },
    { id: 'a.hdg', result: 'pass' },
  ])
})

test('electrical power comes last and unsupported controls are left out', async (t) => {
  const controls = [{ ...bat, id: 'elec.bat1' }, define('a.none', { type: 'button' }), { ...hdg, id: 'elec.x' }, knob]
  const { run } = setup(t, controls, { 'L:BAT': 0, 'L:HDG': 5, 'L:KNOB': 0 })
  const progress: unknown[] = []
  const checks = await run({ onCheck: ({ id }, done, total) => progress.push([id, done, total]) })
  assert.deepEqual(
    checks.map(({ id }) => id),
    ['a.knob', 'elec.bat1', 'elec.x'],
  )
  assert.deepEqual(progress, [
    ['a.knob', 1, 3],
    ['elec.bat1', 2, 3],
    ['elec.x', 3, 3],
  ])
})

test('the answer is kept, and a control can be repeated', async (t) => {
  const { run, sent } = setup(t, [bat, button, hdg], { 'L:BAT': 0, 'L:HDG': 5 })
  const answers = ['repeat', false, true, undefined] as const
  const asked: Check[] = []
  const finished: Check[] = []
  const checks = await run({
    ask: async (_, check) => answers[asked.push(check) - 1],
    onCheck: (check) => finished.push(check),
  })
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

test('nothing is sent after the flight has changed', async (t) => {
  const { bridge, run, load, sent } = setup(t, [hdg, knob, bat], { 'L:HDG': 5, 'L:KNOB': 1, 'L:BAT': 0 })
  bridge.rules['L:KNOB'] = () => {
    queueMicrotask(load) // the same aircraft again, ready at once
    return silent
  }
  await assert.rejects(run(), (error: VerifyStopped) => {
    assert.ok(error instanceof VerifyStopped)
    assert.match(error.message, /flight was restarted/)
    assert.deepEqual(error.checks, [{ id: 'a.hdg', result: 'pass' }])
    return true
  })
  assert.deepEqual(sent.slice(2), ['L:KNOB=0'])
})

test('a lost connection ends the run at once and names the control that was moving', async (t) => {
  const { bridge, session, run, sent } = setup(t, [hdg, knob, bat], { 'L:HDG': 5, 'L:KNOB': 1, 'L:BAT': 0 })
  bridge.rules['L:KNOB'] = (value) => {
    if (value === 0) return { 'L:KNOB': 0 }
    setTimeout(() => bridge.emit('closed', { wasOpen: true, reason: 'gone' }), 100)
    return silent
  }
  await assert.rejects(run(), (error: VerifyStopped) => {
    assert.equal(error.message, 'The connection to the simulator was lost. P / a.knob may not be back at AUTO.')
    assert.deepEqual(error.checks, [{ id: 'a.hdg', result: 'pass' }])
    return true
  })
  assert.deepEqual(sent.slice(2), ['L:KNOB=0', 'L:KNOB=2'])
  assert.ok(Date.now() < 1_000, `it still waited ${Date.now()} ms`)
  await assert.rejects(verify(session), /No aircraft is ready/)
})

test('a connection that is lost at an end stop ends the run in the same way', async (t) => {
  const { bridge, run, sent } = setup(t, [bat, crs], { 'L:BAT': 0, 'L:CRS': 1 })
  bridge.rules = {
    'L:CRS_UP': () => silent,
    'L:CRS_DOWN': () => {
      setTimeout(() => bridge.emit('closed', { wasOpen: true, reason: 'gone' }), 100)
      return { 'L:CRS': 0 }
    },
  }
  await assert.rejects(run(), (error: VerifyStopped) => {
    assert.ok(error instanceof VerifyStopped)
    assert.deepEqual(error.checks, [{ id: 'a.bat', result: 'pass' }])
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
