import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compileControl, expandMcdu, type RawControl } from '../../src/core/mapping.ts'

const base = { section: 'overhead', panel: 'ELEC', label: 'X', confidence: 'high' } as const
const make = (c: Partial<RawControl> & Pick<RawControl, 'id' | 'type'>) =>
  compileControl({ ...base, ...c } as RawControl)
const from = (values: Record<string, number>) => (ref: string) => values[ref]

const battery = make({
  id: 'elec.bat1',
  type: 'korry',
  states: { OFF: 0, AUTO: 1 },
  read: 'L:BAT1',
  write: 'L:BAT1',
  lights: { FAULT: 'L:BAT1_FAULT', OFF: 'L:BAT1==0' },
})

test('describes a control without exposing simulator names', () => {
  assert.deepEqual(battery.def, {
    id: 'elec.bat1',
    section: 'overhead',
    panel: 'ELEC',
    label: 'X',
    type: 'korry',
    capability: 'READ_WRITE',
    ops: ['set'],
    states: ['OFF', 'AUTO'],
    lights: ['FAULT', 'OFF'],
    confidence: 'high',
  })
  assert.deepEqual(battery.refs, ['L:BAT1', 'L:BAT1_FAULT'])
})

test('reports an unknown state until the simulator has sent a value', () => {
  assert.deepEqual(battery.state(from({})), { value: null, lit: [] })
  assert.deepEqual(battery.state(from({ 'L:BAT1': 1, 'L:BAT1_FAULT': 1 })), { value: 'AUTO', lit: ['FAULT'] })
  assert.deepEqual(battery.state(from({ 'L:BAT1': 0, 'L:BAT1_FAULT': 0 })), { value: 'OFF', lit: ['OFF'] })
  assert.equal(battery.state(from({ 'L:BAT1': 7 })).value, null, 'a raw value outside the map is unknown, not guessed')
})

test('writes the raw number of the requested state', () => {
  assert.deepEqual(battery.plan('set', 'AUTO', 'OFF'), [{ ref: 'L:BAT1', value: 1 }])
  assert.throws(() => battery.plan('set', 'MAYBE', 'OFF'), /BAD_VALUE/)
  assert.throws(() => battery.plan('inc', undefined, 'OFF'), /UNSUPPORTED/)
})

test('a toggle write fires only when the state differs, and never blindly', () => {
  const c = make({
    id: 'a.b',
    type: 'toggle',
    states: { OFF: 0, ON: 1 },
    read: 'L:S',
    write: { toggle: 'L:S_BUTTON=1' },
  })
  assert.deepEqual(c.plan('set', 'ON', 'OFF'), [{ ref: 'L:S_BUTTON', value: 1 }])
  assert.deepEqual(c.plan('set', 'ON', 'ON'), [])
  assert.throws(() => c.plan('set', 'ON', null), /NOT_READY/)
})

test('one action per state, sequences and waits', () => {
  const c = make({
    id: 'a.b',
    type: 'selector',
    states: { OFF: 0, AUTO: 1, ON: 2 },
    read: 'L:S',
    write: { OFF: 'L:S_OFF=1', AUTO: ['L:S_OFF=0', 'wait:100', 'K:EVENT=2'], ON: 'B:S_SET=2' },
  })
  assert.deepEqual(c.plan('set', 'AUTO', 'OFF'), [
    { ref: 'L:S_OFF', value: 0 },
    { wait: 100 },
    { ref: 'K:EVENT', value: 2 },
  ])
  assert.deepEqual(c.plan('set', 'ON', 'OFF'), [{ ref: 'B:S_SET', value: 2 }])
})

test('rotary: steps, push, pull and scaled set within limits', () => {
  const c = make({
    id: 'fcu.spd',
    type: 'rotary',
    value: { min: 0.1, max: 0.99, step: 0.01, decimals: 2, scale: 0.01 },
    read: 'L:SPD',
    write: { inc: 'L:SPD_CW=1', dec: 'L:SPD_CCW=1', push: 'L:SPD_PUSH=1', set: 'L:SPD_DIAL' },
  })
  assert.deepEqual(c.def.ops, ['set', 'inc', 'dec', 'push'])
  assert.equal(c.def.value && 'scale' in c.def.value, false, 'scale is an adapter detail')
  assert.equal(c.state(from({ 'L:SPD': 78 })).value, 0.78)
  assert.deepEqual(c.plan('set', 0.78, 0.5), [{ ref: 'L:SPD_DIAL', value: 78 }])
  assert.deepEqual(c.plan('inc', undefined, 0.5), [{ ref: 'L:SPD_CW', value: 1 }])
  assert.throws(() => c.plan('set', 3, 0.5), /BAD_VALUE/)
  assert.throws(() => c.plan('set', Number.NaN, 0.5), /BAD_VALUE/)
  assert.throws(() => c.plan('pull', undefined, 0.5), /UNSUPPORTED/)
})

test('buttons press, and release when the aircraft needs it', () => {
  const press = make({ id: 'a.b', type: 'button', write: 'H:CHRONO' })
  assert.deepEqual([press.def.ops, press.def.capability], [['press'], 'WRITE'])
  assert.deepEqual(press.plan('press', undefined, null), [{ ref: 'H:CHRONO' }])
  const hold = make({ id: 'a.c', type: 'button', write: { press: 'L:TEST=1', release: 'L:TEST=0' } })
  assert.deepEqual(hold.def.ops, ['press', 'release'])
  assert.deepEqual(hold.plan('release', undefined, null), [{ ref: 'L:TEST', value: 0 }])
})

test('conditional reads and SimVars with units', () => {
  const c = make({
    id: 'gear.left',
    type: 'display',
    states: { UP: 0, TRANSIT: 1, DOWN: 2 },
    read: {
      if: 'A:GEAR LEFT POSITION, percent>=99',
      then: 2,
      else: { if: 'A:GEAR LEFT POSITION,percent>0', then: 1, else: 0 },
    },
  })
  assert.deepEqual(c.refs, ['A:GEAR LEFT POSITION,percent'])
  assert.equal(c.def.capability, 'READ')
  const at = (v: number) => c.state(from({ 'A:GEAR LEFT POSITION,percent': v })).value
  assert.deepEqual([at(0), at(40), at(100)], ['UP', 'TRANSIT', 'DOWN'])
  assert.equal(c.state(from({})).value, null)
})

test('keeps physical order when a position label looks like a number', () => {
  const c = make({ id: 'a.b', type: 'selector', states: { ZOOM: 0, '10': 1, '20': 2 }, read: 'L:R', write: 'L:R' })
  assert.deepEqual(c.def.states, ['ZOOM', '10', '20'])
})

test('a control with nothing readable or writable is unsupported, not hidden', () => {
  const c = make({ id: 'a.b', type: 'button', note: 'No variable is known.' })
  assert.deepEqual([c.def.capability, c.def.ops, c.def.note], ['UNSUPPORTED', [], 'No variable is known.'])
})

test('rejects configuration mistakes with the control id in the message', () => {
  const bad = (c: Partial<RawControl>) => () => make({ id: 'x.y', type: 'toggle', states: { OFF: 0, ON: 1 }, ...c })
  assert.throws(bad({ read: 'BAT1' }), /x\.y.*BAT1/)
  assert.throws(bad({ write: 'L:X=abc=' }), /x\.y/)
  assert.throws(bad({ write: { NOPE: 'L:X=1' } }), /x\.y.*NOPE/)
  assert.throws(bad({ states: undefined, read: 'L:X' }), /x\.y.*states/)
  assert.throws(bad({ lights: { ON: 'L:X=1' } }), /x\.y/)
  assert.throws(() => make({ id: 'Bad Id', type: 'button' }), /Bad Id/)
  assert.throws(() => make({ id: 'x.y', type: 'knob' as never }), /x\.y.*knob/)
})

test('expands a keyboard template into one button per key', () => {
  const keys = expandMcdu({ units: { '1': 'L:CDU1_{KEY}=1' }, keys: { A: 'A', LSK1L: 'L1' }, confidence: 'high' })
  assert.deepEqual(
    keys.map((k) => [k.id, k.panel, k.label, k.write]),
    [
      ['mcdu1.a', 'MCDU 1', 'A', 'L:CDU1_A=1'],
      ['mcdu1.lsk1l', 'MCDU 1', 'LSK1L', 'L:CDU1_L1=1'],
    ],
  )
})
