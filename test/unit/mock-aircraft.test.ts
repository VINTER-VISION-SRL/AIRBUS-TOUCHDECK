import assert from 'node:assert/strict'
import { join } from 'node:path'
import { type TestContext, test } from 'node:test'
import { loadAircraft } from '../../src/core/aircraft.ts'
import { type Control, compileControl, type RawControl } from '../../src/core/mapping.ts'
import { MockAircraft } from '../../src/mock/aircraft.ts'
import { keyOf } from '../../src/mock/simconnect-server.ts'
import { startMockSimulator } from '../../src/mock/simulator.ts'
import type { Op } from '../../src/shared/protocol.ts'

const demo = loadAircraft(join(import.meta.dirname, '../fixtures/aircraft'))
const demoOne = demo.aircraft.find(({ key }) => key === 'demo-1') ?? assert.fail('The demo aircraft is missing')

const ON_OFF = { OFF: 0, ON: 1 }
/** By then the aircraft has put its command variables back to 0. */
const SETTLED_MS = 100

const make = (id: string, raw: Partial<RawControl>) =>
  compileControl({ section: 'overhead', panel: 'X', label: id, type: 'selector', confidence: 'high', id, ...raw })

/** The mock aircraft on a plain map of variables, operated with the writes that its own mapping plans. */
function cockpit(t: TestContext, ...list: Control[]) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const controls = new Map(list.map((control) => [control.def.id, control]))
  const raw = new Map<string, number>()
  const get = (ref: string) => raw.get(keyOf(ref)) ?? 0
  const set = (ref: string, value: number) => {
    raw.set(keyOf(ref), value)
  }
  const model = new MockAircraft(controls, { get, set })
  model.reset()

  const find = (id: string) => controls.get(id) ?? assert.fail(`There is no control ${id}`)
  const state = (id: string) => find(id).state(get)
  const at = (id: string) => state(id).value
  /** A variable has its new number before the aircraft hears of it. An event carries whole numbers. */
  const write = (ref: string, ...numbers: number[]) => {
    const isEvent = ref.startsWith('K:')
    const sent = isEvent ? numbers.map(Math.round) : numbers
    const [value = 0] = sent
    const before = isEvent ? undefined : get(ref)
    if (!isEvent) set(ref, value)
    model.write({ ref, value }, sent, before)
  }
  /** Does what a tablet asks for. Returns the position after every action, and the one that is left in the end. */
  const run = (id: string, op: Op, value?: string | number) => {
    const shown = find(id)
      .plan(op, value, at(id))
      .map((action) => {
        if ('wait' in action) t.mock.timers.tick(action.wait)
        else write(action.ref, ...(action.args ?? [action.value ?? 0]))
        return at(id)
      })
    t.mock.timers.tick(SETTLED_MS)
    return [...shown, at(id)]
  }
  return { model, controls, get, set, state, at, write, run }
}

// --- The demo aircraft ---

test('an aircraft starts cold and dark', (t) => {
  const { controls, at } = cockpit(t, ...demoOne.controls.values())
  const readable = [...controls.values()].filter((control) => control.readable)
  assert.deepEqual(Object.fromEntries(readable.map(({ def }) => [def.id, at(def.id)])), {
    'elec.bat1': 'OFF',
    'elec.gen1': 'OFF',
    'elec.volts': 0,
    'apu.master': 'OFF',
    'lights.beacon': 'OFF',
    'lights.strobe': 'OFF',
    'adirs.ir1': 'OFF',
    'fcu.spd': 100,
    'fcu.hdg': 0,
    'ped.flaps': '0',
    'ped.speedbrake': 0,
  })
})

test('operating one control changes no other', (t) => {
  const { controls, state, run } = cockpit(t, ...demoOne.controls.values())
  for (const { def, readable } of controls.values())
    for (const op of def.ops) {
      const others = () => [...controls.keys()].filter((id) => id !== def.id).map((id) => [id, state(id)])
      const before = others()
      const shown = run(def.id, op, op === 'set' ? (def.states?.at(-1) ?? def.value?.max) : undefined)
      assert.deepEqual(others(), before, `${def.id} ${op}`)
      if (!readable) assert.equal(shown.at(-1), null, `${def.id} shows nothing`)
    }
})

test('a button that the mapping releases itself stays down as long as the finger', (t) => {
  const { run, get } = cockpit(t, ...demoOne.controls.values())
  run('elec.idg1', 'press')
  assert.equal(get('L:DEMO_IDG1'), 1)
  run('elec.idg1', 'release')
  assert.equal(get('L:DEMO_IDG1'), 0)
})

// --- Hard cases ---

test('a control starts parked, whatever raw number that takes', (t) => {
  const parked = ['OFF', 'UP', 'NORM', 'NORMAL', '0']
  const { at } = cockpit(
    t,
    ...parked.map((label, i) => make(`x.s${i}`, { states: { OTHER: 0, [label]: 1 }, read: `L:S${i}` })),
    make('x.valve', { states: { SHUT: 0, OPEN: 1 }, read: 'L:VALVE' }),
    make('x.bleed', { states: { ON: 1, OFF: 0 }, read: { if: 'L:VALVE>=5', then: 0, else: 1 } }),
  )
  assert.deepEqual(
    parked.map((_, i) => at(`x.s${i}`)),
    parked,
  )
  assert.deepEqual([at('x.valve'), at('x.bleed')], ['SHUT', 'ON'], 'OFF would leave the valve without a position')
})

test('a control that has no parked position starts where 0 puts it, or else at its first position or limit', (t) => {
  const { at, get } = cockpit(
    t,
    make('x.zero', { states: { HIGH: 1, LOW: 0 }, read: 'L:ZERO' }),
    make('x.first', { states: { HIGH: 7, LOW: 5 }, read: 'L:FIRST' }),
    make('x.trim', { type: 'rotary', value: { min: -10, max: 10 }, read: 'L:TRIM' }),
    make('x.qnh', { type: 'rotary', value: { min: 745, max: 1100, scale: 0.0625 }, read: 'L:QNH' }),
    make('x.depth', { type: 'rotary', value: { max: -5 }, read: 'L:DEPTH' }),
  )
  assert.deepEqual(['x.zero', 'x.first', 'x.trim', 'x.qnh', 'x.depth'].map(at), ['LOW', 'HIGH', 0, 745, -5])
  assert.equal(get('L:QNH'), 11920)
})

test('a position that takes several variables changes them all, and never more than it needs', (t) => {
  const { run, get } = cockpit(
    t,
    make('x.lock', {
      states: ON_OFF,
      read: { if: 'L:ONE==1', then: { if: 'L:TWO==1', then: 'L:THREE', else: 0 }, else: 0 },
      write: { toggle: 'K:LOCK' },
    }),
    make('x.mode', {
      states: { OFF: 0, ARM: 1, ON: 2 },
      read: { if: 'L:ARMED==0', then: 0, else: { if: 'L:RUNNING==1', then: 2, else: 1 } },
      write: { OFF: 'K:MODE_OFF', ARM: 'K:MODE_ARM', ON: 'K:MODE_ON' },
    }),
  )
  const raw = () => [get('L:ARMED'), get('L:RUNNING')]
  assert.deepEqual(run('x.mode', 'set', 'ON'), ['ON', 'ON'])
  assert.deepEqual(raw(), [1, 1])
  assert.deepEqual(run('x.mode', 'set', 'OFF'), ['OFF', 'OFF'])
  assert.deepEqual(raw(), [0, 1])
  assert.deepEqual(run('x.mode', 'set', 'ARM'), ['ARM', 'ARM'])
  assert.deepEqual(raw(), [1, 0])
  assert.deepEqual(run('x.lock', 'set', 'ON'), ['ON', 'ON'])
})

test('a command variable flips the control once and goes back to 0 by itself', (t) => {
  const { write, get, at } = cockpit(
    t,
    make('x.gen', { states: ON_OFF, read: 'L:GEN', write: { toggle: 'L:GEN_CMD=1' } }),
  )
  write('L:GEN_CMD', 1)
  assert.equal(at('x.gen'), 'ON')
  t.mock.timers.tick(50)
  assert.equal(get('L:GEN_CMD'), 1)
  // A second press while the first one is still there counts from the start.
  write('L:GEN_CMD', 1)
  assert.equal(at('x.gen'), 'OFF')
  t.mock.timers.tick(50)
  assert.equal(get('L:GEN_CMD'), 1)
  t.mock.timers.tick(50)
  assert.equal(get('L:GEN_CMD'), 0)
  assert.equal(at('x.gen'), 'OFF')
})

test('a knob counts in its own unit, and goes round where the mapping says so', (t) => {
  const { run, get, write, at } = cockpit(
    t,
    make('x.hdg', {
      type: 'rotary',
      value: { min: 0, max: 359, step: 1, wrap: true, scale: 0.0625 },
      read: 'A:HDG,degrees scaler 16',
      write: { inc: 'K:HDG_INC', dec: 'K:HDG_DEC', set: 'K:HDG_SET={VALUE},1' },
    }),
  )
  assert.deepEqual(run('x.hdg', 'dec'), [359, 359])
  assert.equal(get('A:HDG,degrees scaler 16'), 5744)
  assert.deepEqual(run('x.hdg', 'inc'), [0, 0])
  assert.deepEqual(run('x.hdg', 'set', 90), [90, 90])
  assert.equal(get('A:HDG,degrees scaler 16'), 1440)
  write('K:HDG_SET', 160, 2)
  assert.equal(at('x.hdg'), 90, 'the second number is that of another knob')
  write('K:HDG_SET', 160, 1, 0, 0, 0)
  assert.equal(at('x.hdg'), 10, 'the numbers that nobody named are 0')
})

test('a knob or selector without a way round stops at both ends', (t) => {
  const { model, run } = cockpit(
    t,
    make('x.alt', {
      type: 'rotary',
      value: { min: 100, max: 110, step: 4 },
      read: 'L:ALT',
      write: { inc: 'K:ALT_INC', dec: 'K:ALT_DEC' },
    }),
    make('x.range', {
      states: { 10: 0, 20: 1, 40: 2 },
      read: 'L:RANGE',
      write: { inc: 'K:RANGE_INC', dec: 'K:RANGE_DEC' },
    }),
  )
  const turn = (id: string, op: Op, times: number) => Array.from({ length: times }, () => run(id, op).at(-1))
  assert.deepEqual(turn('x.alt', 'inc', 4), [104, 108, 110, 110])
  model.move('x.alt', 102)
  assert.deepEqual(turn('x.alt', 'dec', 2), [100, 100])
  assert.deepEqual(turn('x.range', 'inc', 3), ['20', '40', '40'])
  assert.deepEqual(turn('x.range', 'dec', 3), ['20', '10', '10'])
})

test('sums of fractions do not make a knob go round too early', (t) => {
  const value = { min: 0, max: 0.3, step: 0.1, wrap: true }
  const { run } = cockpit(t, make('x.baro', { type: 'rotary', value, read: 'L:BARO', write: { inc: 'K:BARO_INC' } }))
  assert.deepEqual(
    [1, 2, 3, 4].map(() => run('x.baro', 'inc').at(-1)),
    [0.1, 0.2, 0.3, 0],
  )
})

test('the variable that a number is written to is no command', (t) => {
  const { run, get } = cockpit(
    t,
    make('x.free', {
      type: 'rotary',
      value: { min: 0, max: 9 },
      read: 'L:FREE',
      write: ['K:FREE={VALUE}', 'K:FREE_PUSH=1'],
    }),
    make('x.low', { type: 'rotary', value: { min: 5, max: 9 }, read: 'L:LOW', write: 'K:LOW={VALUE}' }),
    make('x.high', { type: 'rotary', value: { min: -9, max: -5 }, read: 'L:HIGH', write: 'L:HIGH_SELECT={VALUE}' }),
  )
  assert.deepEqual(run('x.free', 'set', 7), [0, 7, 7])
  assert.deepEqual(run('x.low', 'set', 7), [7, 7])
  assert.deepEqual(run('x.high', 'set', -7), [-7, -7])
  assert.equal(get('L:HIGH_SELECT'), -7)
})

test('a control moves when the last write of a sequence has come, and only then', (t) => {
  const { run, write, at } = cockpit(
    t,
    make('x.ir', {
      states: { TEST: 3, OFF: 0, NAV: 1, ATT: 2 },
      read: 'L:IR',
      write: {
        OFF: 'K:IR_TURN=0',
        NAV: ['L:IR_PULL=1', 'wait:200', 'K:IR_TURN=1'],
        ATT: ['L:IR_PULL=1', 'wait:200', 'K:IR_TURN=2'],
        TEST: ['L:IR_PULL=1', 'wait:200', 'K:IR_TURN=0'],
      },
    }),
  )
  assert.deepEqual(run('x.ir', 'set', 'NAV'), ['OFF', 'OFF', 'NAV', 'NAV'])
  write('K:IR_TURN', 2)
  assert.equal(at('x.ir'), 'NAV', 'the knob was not pulled')
  write('L:IR_PULL', 1)
  write('L:IR_PULL', 1)
  write('K:GEAR_TOGGLE')
  write('K:IR_TURN', 2)
  assert.equal(at('x.ir'), 'ATT', 'neither a second start nor another control breaks the sequence off')
  assert.equal(run('x.ir', 'set', 'TEST').at(-1), 'TEST', 'the last write alone would mean OFF')
  assert.equal(run('x.ir', 'set', 'OFF').at(-1), 'OFF')
})

test('of all numbers that lead to a position, the one is taken that disturbs the other controls least', (t) => {
  const onFrom = (test: string) => ({ states: { ON: 1, OFF: 0 }, read: { if: test, then: 1, else: 0 } })
  const { model, run, get, set, state, at } = cockpit(
    t,
    make('x.pump', { ...onFrom('L:PUMP>=1'), write: { ON: 'K:PUMP=3', OFF: 'K:PUMP=0' } }),
    make('x.press', { type: 'korry', lights: { HIGH: 'L:PUMP>=3' } }),
    make('x.bleed', { ...onFrom('L:VALVE>=1'), write: { ON: 'K:BLEED=5', OFF: 'K:BLEED=0' } }),
    make('x.valve', { states: { SHUT: 0, LOW: 1, HIGH: 2 }, read: 'L:VALVE' }),
  )
  assert.deepEqual(run('x.pump', 'set', 'ON'), ['ON', 'ON'])
  assert.deepEqual(state('x.press').lit, [], '3 would have lit it')
  assert.deepEqual(run('x.bleed', 'set', 'ON'), ['ON', 'ON'])
  assert.equal(at('x.valve'), 'LOW', '5 is no position of the valve')
  set('L:PUMP', 7)
  model.move('x.pump', 'ON')
  assert.equal(get('L:PUMP'), 7, 'it is on already')
})

test('raw numbers that no write mentions are found', (t) => {
  const { run, get } = cockpit(
    t,
    make('x.gear', {
      states: { UP: 0, DOWN: 1 },
      read: { if: 'A:GEAR POSITION:0,percent==100', then: 1, else: 0 },
      write: { toggle: 'K:GEAR_TOGGLE' },
    }),
    make('x.spoilers', {
      states: { RET: 0, FULL: 16384 },
      read: 'A:SPOILERS HANDLE POSITION,position 16k',
      write: { RET: 'K:SPOILERS_SET=0', FULL: 'K:SPOILERS_SET=16383' },
    }),
    make('x.flaps', {
      states: { UP: 0, FULL: 16383 },
      read: 'L:FLAPS',
      write: { UP: 'K:FLAPS_SET=0', FULL: 'K:FLAPS_SET=16384' },
    }),
    make('x.lever', {
      states: { RET: 0, HALF: 1, FULL: 2 },
      read: { if: 'L:LEVER < 0.25', then: 0, else: { if: 'L:LEVER < 0.75', then: 1, else: 2 } },
      write: { RET: 'K:LEVER_SET=0', HALF: 'K:LEVER_SET=8192', FULL: 'K:LEVER_SET=16383' },
    }),
  )
  assert.deepEqual(run('x.gear', 'set', 'DOWN'), ['DOWN', 'DOWN'])
  assert.equal(get('A:GEAR POSITION:0,percent'), 100)
  assert.deepEqual(run('x.spoilers', 'set', 'FULL'), ['FULL', 'FULL'])
  assert.equal(get('A:SPOILERS HANDLE POSITION,position 16k'), 16384)
  assert.deepEqual(run('x.flaps', 'set', 'FULL'), ['FULL', 'FULL'])
  assert.deepEqual(run('x.lever', 'set', 'HALF'), ['HALF', 'HALF'])
})

test('two controls with the same event and variable move together, and once', (t) => {
  const beacon = { states: ON_OFF, read: 'A:LIGHT BEACON,bool', write: { toggle: 'K:TOGGLE_BEACON_LIGHTS' } }
  const { run, at } = cockpit(t, make('x.beacon1', beacon), make('x.beacon2', beacon))
  assert.deepEqual(run('x.beacon1', 'set', 'ON'), ['ON', 'ON'])
  assert.equal(at('x.beacon2'), 'ON')
  assert.deepEqual(run('x.beacon2', 'set', 'OFF'), ['OFF', 'OFF'])
  assert.equal(at('x.beacon1'), 'OFF')
})

test('the lights of a Korry follow both of its variables', (t) => {
  const { run, set, state } = cockpit(
    t,
    make('x.pack', {
      type: 'korry',
      states: ON_OFF,
      read: 'L:PACK',
      write: { toggle: 'L:PACK_CMD=1' },
      lights: { FAULT: 'L:PACK_FAULT', OFF: 'L:PACK==0' },
    }),
  )
  assert.deepEqual(state('x.pack'), { value: 'OFF', lit: ['OFF'] })
  set('L:PACK_FAULT', 1)
  assert.deepEqual(state('x.pack'), { value: 'OFF', lit: ['FAULT', 'OFF'] })
  run('x.pack', 'set', 'ON')
  assert.deepEqual(state('x.pack'), { value: 'ON', lit: ['FAULT'] })
})

test('a button that is lit while it is pressed still flips its control', (t) => {
  const { run, state } = cockpit(
    t,
    make('x.gen', {
      type: 'korry',
      states: ON_OFF,
      read: 'L:GEN',
      write: { toggle: ['L:GEN_BUTTON=1', 'wait:100', 'L:GEN_BUTTON=0'] },
      lights: { PRESSED: 'L:GEN_BUTTON' },
    }),
  )
  assert.deepEqual(run('x.gen', 'set', 'ON'), ['OFF', 'OFF', 'ON', 'ON'])
  assert.deepEqual(state('x.gen'), { value: 'ON', lit: [] })
})

/** A key that reports nothing but its lights. */
const key = (id: string, write: RawControl['write'], lights: Record<string, string>) =>
  make(id, { type: 'korry', write, lights })

test('a key without a position goes on with one press and off with the next, and lights no warning', (t) => {
  const { run, set, state } = cockpit(
    t,
    key('x.ap', 'K:AP', { FAULT: 'L:AP_FAULT', ON: 'L:AP' }),
    key('x.vor', ['L:VOR_CMD=1', 'wait:200', 'L:VOR_CMD=0'], { 'ADF 1': 'L:ADF', 'VOR 1': 'L:VOR' }),
    key('x.start', 'L:START=1', { AVAIL: 'L:RUNNING', ON: 'L:START==1 && L:RUNNING==0' }),
    key('x.idg', 'L:IDG=1', { FAULT: 'L:IDG_FAULT', SMOKE: 'L:IDG_SMOKE' }),
    key('x.call', { press: 'L:CALL=1', release: 'L:CALL=0' }, { ON: 'L:CALL' }),
  )
  set('L:AP_FAULT', 1)
  const after = (id: string, ...ops: Op[]) =>
    ops.map((op) => {
      run(id, op)
      return state(id).lit
    })
  assert.deepEqual(after('x.ap', 'press', 'press'), [['FAULT', 'ON'], ['FAULT']], 'a warning stays as it is')
  assert.deepEqual(after('x.vor', 'press', 'press'), [['VOR 1'], []])
  assert.deepEqual(after('x.start', 'press', 'press', 'press'), [['ON'], [], ['ON']], 'it writes what its light reads')
  assert.deepEqual(after('x.idg', 'press', 'press'), [[], []])
  assert.deepEqual(after('x.call', 'press', 'release'), [['ON'], []], 'a key that is held is on as long as the finger')
})

test('keys that share a variable never tell different stories', (t) => {
  const { run, state, at } = cockpit(
    t,
    make('x.page', { type: 'display', states: { NONE: 0, ENG: 1, BLEED: 4 }, read: 'L:PAGE' }),
    key('x.eng', 'L:PUSH_ENG=1', { ON: 'L:SHOWN && L:PAGE==1' }),
    key('x.bleed', 'L:PUSH_BLEED=1', { ON: 'L:SHOWN && L:PAGE==4' }),
    key('x.clr1', 'L:PUSH_CLR=1', { ON: 'L:CLR' }),
    key('x.clr2', 'L:PUSH_CLR=1', { ON: 'L:CLR' }),
  )
  const after = (id: string) => {
    run(id, 'press')
    return ['x.eng', 'x.bleed', 'x.clr1', 'x.clr2'].filter((one) => state(one).lit?.length)
  }
  assert.deepEqual(after('x.eng'), ['x.eng'])
  assert.equal(at('x.page'), 'ENG')
  assert.deepEqual(after('x.bleed'), ['x.bleed'])
  assert.equal(at('x.page'), 'BLEED')
  assert.deepEqual(after('x.bleed'), [])
  assert.deepEqual(after('x.clr1'), ['x.clr1', 'x.clr2'])
  assert.deepEqual(after('x.clr2'), [])
})

test('a control that writes the variable it reads shows what was written and nothing better', (t) => {
  const { run } = cockpit(
    t,
    make('x.wrong', { states: ON_OFF, read: 'L:WRONG', write: { OFF: 'L:WRONG=0', ON: 'L:WRONG=2' } }),
    make('x.door', {
      states: { LOCK: 0, NORM: 1 },
      read: 'L:DOOR',
      write: { LOCK: ['L:DOOR=0', 'wait:500', 'L:DOOR=1'], NORM: 'L:DOOR=1' },
    }),
    make('x.switch', {
      type: 'rotary',
      value: { min: 0, max: 2 },
      read: 'L:SWITCH',
      write: { inc: ['L:SWITCH=2', 'wait:200', 'L:SWITCH=1'] },
    }),
  )
  assert.deepEqual(run('x.wrong', 'set', 'ON'), [null, null])
  assert.deepEqual(run('x.door', 'set', 'LOCK'), ['LOCK', 'LOCK', 'NORM', 'NORM'])
  assert.deepEqual(run('x.switch', 'inc'), [2, 2, 1, 1])
})

test('a write that belongs to no control changes nothing else and is not taken back', (t) => {
  const { write, get, at } = cockpit(
    t,
    make('x.gen', { states: ON_OFF, read: 'L:GEN', write: { toggle: 'L:GEN_CMD=1' } }),
  )
  write('K:GEAR_TOGGLE')
  write('L:SPARE', 3)
  t.mock.timers.tick(SETTLED_MS)
  assert.equal(at('x.gen'), 'OFF')
  assert.equal(get('L:SPARE'), 3)
})

test('only a position that a control has can be reached by hand', (t) => {
  const { model, at, run } = cockpit(
    t,
    ...demoOne.controls.values(),
    make('x.pump', { states: { ...ON_OFF, FAULT: 2 }, read: 'L:PUMP', write: { OFF: 'K:PUMP=0', ON: 'K:PUMP=1' } }),
    make('x.dashes', {
      type: 'rotary',
      value: { min: -10, max: 10 },
      read: { if: 'L:DASHES<0', then: 0, else: 'L:DASHES' },
    }),
  )
  model.move('x.pump', 'FAULT')
  assert.equal(at('x.pump'), 'FAULT', 'no write leads there')
  assert.deepEqual(run('x.pump', 'set', 'ON'), ['ON', 'ON'])
  model.move('lights.strobe', 'AUTO')
  assert.equal(at('lights.strobe'), 'AUTO')
  model.move('elec.volts', 28.4)
  assert.equal(at('elec.volts'), 28.4)
  assert.throws(() => model.move('elec.bat9', 'OFF'), { message: 'elec.bat9 does not exist' })
  for (const [id, value] of [
    ['lights.strobe', 'BLINK'],
    ['lights.strobe', 1],
    ['fcu.spd', 99],
    ['fcu.spd', 400],
    ['fcu.spd', '250'],
    ['fcu.spd', Number.NaN],
    ['apu.start', 'ON'],
    ['x.dashes', -5],
  ] as const)
    assert.throws(() => model.move(id, value), { message: `${id} cannot be moved to ${value}` })
})

test('a stopped aircraft changes nothing any more', (t) => {
  const { model, write, get } = cockpit(
    t,
    make('x.gen', { states: ON_OFF, read: 'L:GEN', write: { toggle: 'L:GEN_CMD=1' } }),
  )
  write('L:GEN_CMD', 1)
  model.stop()
  t.mock.timers.tick(SETTLED_MS)
  assert.equal(get('L:GEN_CMD'), 1)
})

// --- The mock simulator, without anybody connected ---

test('the mock simulator says what it cannot do, and leaves everything as it is', async (t) => {
  const mock = await startMockSimulator(demo.aircraft)
  t.after(() => mock.stop())
  assert.throws(() => mock.move('elec.bat1', 'AUTO'), { message: 'No aircraft is loaded' })
  mock.load('demo-1')
  mock.move('elec.bat1', 'AUTO')
  assert.throws(() => mock.load('demo-3'), { message: 'There is no aircraft "demo-3"' })
  assert.equal(mock.get('L:DEMO_BAT1'), 1)
  mock.set('L:DEMO_GEN1_CMD', 1)
  assert.equal(mock.get('L:DEMO_GEN1'), 0, 'set() is not a write that the aircraft answers')
  mock.load('demo-2')
  assert.equal(mock.get('L:DEMO_BAT1'), 0)
})
