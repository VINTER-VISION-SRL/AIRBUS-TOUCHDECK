import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compileControl, expandMcdu, type RawControl, type RawWrite } from '../../src/core/mapping.ts'
import type { Op } from '../../src/shared/protocol.ts'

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
  assert.deepEqual(battery.state(from({})), { value: null })
  assert.deepEqual(battery.state(from({ 'L:BAT1': 0 })), { value: 'OFF' }, 'an unknown light is not a dark one')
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

  const numbered = make({ id: 'a.b', type: 'toggle', states: { 1: 0, 2: 1 }, read: 'L:S', write: { toggle: 'K:S' } })
  assert.throws(() => numbered.plan('set', 1, '1'), /BAD_VALUE/, 'the number 1 is not the position "1"')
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
    write: { inc: 'L:SPD_CW=1', dec: 'L:SPD_CCW=1', push: 'K:DEMO.SPD_PUSH', set: 'L:SPD_DIAL' },
  })
  assert.deepEqual(c.def.ops, ['set', 'inc', 'dec', 'push'])
  assert.equal(c.def.value && 'scale' in c.def.value, false, 'scale is an adapter detail')
  assert.equal(c.state(from({ 'L:SPD': 78 })).value, 0.78)
  assert.deepEqual(c.plan('set', 0.78, 0.5), [{ ref: 'L:SPD_DIAL', value: 78 }])
  assert.deepEqual(c.plan('set', 0.575, 0.5), [{ ref: 'L:SPD_DIAL', value: 57.5 }], '0.575 / 0.01 is 57.49999…')
  assert.deepEqual(c.plan('inc', undefined, 0.5), [{ ref: 'L:SPD_CW', value: 1 }])
  assert.deepEqual(c.plan('push', undefined, 0.5), [{ ref: 'K:DEMO.SPD_PUSH' }], 'nothing to send with the event')
  for (const outside of [0, 3]) assert.throws(() => c.plan('set', outside, 0.5), /BAD_VALUE/)
  assert.throws(() => c.plan('set', Number.NaN, 0.5), /BAD_VALUE/)
  assert.throws(() => c.plan('pull', undefined, 0.5), /UNSUPPORTED/)
})

test('buttons press, and release when the aircraft needs it', () => {
  const press = make({ id: 'a.b', type: 'button', write: 'K:CHRONO' })
  assert.deepEqual([press.def.ops, press.def.capability], [['press'], 'WRITE'])
  assert.deepEqual(press.plan('press', undefined, null), [{ ref: 'K:CHRONO' }])
  const hold = make({ id: 'a.c', type: 'button', write: { press: 'L:TEST=1', release: 'L:TEST=0' } })
  assert.deepEqual(hold.def.ops, ['press', 'release'])
  assert.deepEqual(hold.plan('release', undefined, null), [{ ref: 'L:TEST', value: 0 }])
})

test('a key event takes several numbers, {VALUE} being the requested raw number', () => {
  const baro = make({
    id: 'fcu.baro',
    type: 'rotary',
    value: { min: 745, max: 1100, step: 1, scale: 0.0625 },
    read: 'A:KOHLSMAN SETTING MB:1,millibars scaler 16',
    write: { set: 'K:KOHLSMAN_SET={VALUE},1', inc: 'K:KOHLSMAN_INC=1,0' },
  })
  assert.equal(baro.state(from({ 'A:KOHLSMAN SETTING MB:1,millibars scaler 16': 16208 })).value, 1013)
  assert.deepEqual(baro.plan('set', 1013, null), [{ ref: 'K:KOHLSMAN_SET', args: [16208, 1] }])
  assert.deepEqual(baro.plan('inc', undefined, null), [{ ref: 'K:KOHLSMAN_INC', args: [1, 0] }])

  const power = make({
    id: 'elec.ext',
    type: 'korry',
    states: { OFF: 0, ON: 1 },
    write: 'K:SET_EXTERNAL_POWER=1,{VALUE}',
  })
  assert.deepEqual(power.def.ops, ['set'])
  assert.deepEqual(power.plan('set', 'ON', null), [{ ref: 'K:SET_EXTERNAL_POWER', args: [1, 1] }])
  assert.deepEqual(power.plan('set', 'OFF', null), [{ ref: 'K:SET_EXTERNAL_POWER', args: [1, 0] }])
})

test('every form of write takes several numbers', () => {
  const plan = (write: RawWrite, op: Op, value?: string) =>
    make({ id: 'a.b', type: 'korry', states: { OFF: 0, ON: 5 }, read: 'L:S', write }).plan(op, value, 'OFF')
  const requested = [{ ref: 'K:E', args: [2, 5] }]
  assert.deepEqual(plan('K:E=2,{VALUE}', 'set', 'ON'), requested)
  assert.deepEqual(plan(['K:E=2, {VALUE}', 'wait:50', 'K:E=-1.5,0'], 'set', 'ON'), [
    ...requested,
    { wait: 50 },
    { ref: 'K:E', args: [-1.5, 0] },
  ])
  assert.deepEqual(plan({ set: 'K:E=2,{VALUE}' }, 'set', 'ON'), requested)
  assert.deepEqual(plan({ ON: 'K:E=2,{VALUE}', OFF: 'K:E=2,0' }, 'set', 'ON'), requested)
  assert.deepEqual(plan({ toggle: 'K:E=2,{VALUE}' }, 'set', 'ON'), requested)
  assert.deepEqual(plan('K:E=1,2,3,4,5', 'press'), [{ ref: 'K:E', args: [1, 2, 3, 4, 5] }])
  const others = ['press', 'release', 'inc', 'dec', 'push', 'pull'] as const
  const write = Object.fromEntries(others.map((op) => [op, 'K:E=2,5']))
  for (const op of others) assert.deepEqual(plan(write, op), requested)
})

test('{VALUE} alone is the same as no number, except in a toggle', () => {
  const plan = (write: RawWrite) =>
    make({ id: 'a.b', type: 'korry', states: { OFF: 0, ON: 5 }, read: 'L:S', write }).plan('set', 'ON', 'OFF')
  const forms: RawWrite[] = ['L:X', 'L:X={VALUE}', { set: 'L:X' }, { set: 'L:X={VALUE}' }, { ON: 'L:X' }]
  for (const write of [...forms, { ON: 'L:X={VALUE}' }]) assert.deepEqual(plan(write), [{ ref: 'L:X', value: 5 }])
  assert.deepEqual(plan({ toggle: 'K:E' }), [{ ref: 'K:E' }])
  assert.deepEqual(plan({ toggle: 'K:E={VALUE}' }), [{ ref: 'K:E', value: 5 }])
})

test('refuses numbers that cannot be sent', () => {
  const bad = (write: RawWrite, c: Partial<RawControl> = {}) => {
    return () => make({ id: 'x.y', type: 'button', write, ...c })
  }
  assert.throws(bad('K:E=1,2,3,4,5,6'), /x\.y.*K:E=1,2,3,4,5,6.*five/)
  assert.throws(bad('L:X=1,2'), /x\.y.*L:X=1,2.*K:/)
  assert.throws(bad('B:X=1,2'), /x\.y.*B:X=1,2.*K:/)
  assert.throws(bad('A:X,bool=1,2'), /x\.y.*A:X,bool=1,2.*K:/)
  for (const write of ['K:E=', 'K:E=1,', 'K:E=1,,2', 'K:E=1,{KEY}', 'K:E=one', 'K:E=0x10', 'L:X=1=2'])
    assert.throws(bad(write), (error: Error) => error.message.includes(`x.y: "${write}"`), write)

  // Nothing is ever requested from these, so there is no number to put in.
  const states = { OFF: 0, ON: 1 }
  assert.throws(bad('K:E={VALUE},1'), /x\.y.*\{VALUE\}.*press/)
  assert.throws(bad({ set: 'K:E={VALUE},1' }), /x\.y.*\{VALUE\}.*set/)
  assert.throws(bad({ toggle: 'K:E={VALUE},1' }, { states }), /x\.y.*\{VALUE\}.*press/, 'a state nobody can read')
  for (const op of ['press', 'release', 'inc', 'dec', 'push', 'pull'])
    assert.throws(bad({ [op]: ['L:X=1', 'K:E={VALUE},1'] }, { states }), new RegExp(`x\\.y.*\\{VALUE\\}.*${op}`))
})

test('refuses H: events, which only the simulator itself can send', () => {
  const cases: Partial<RawControl>[] = [
    { write: 'H:CHRONO' },
    { write: { press: ['wait:50', 'H:CHRONO=1'] } },
    { read: 'H:CHRONO' },
    { read: { if: 'H:CHRONO==1', then: 1, else: 0 } },
    { lights: { ON: 'H:CHRONO' } },
  ]
  for (const c of cases)
    assert.throws(() => make({ id: 'x.y', type: 'button', ...c }), /x\.y.*H:CHRONO.*outside the simulator/)
})

test('a boolean SimVar reads as 0 or 1, also when the simulator reports -1 for yes', () => {
  const ref = 'A:LIGHT BEACON,bool'
  const c = make({
    id: 'a.b',
    type: 'korry',
    states: { OFF: 0, ON: 1 },
    read: ref,
    lights: { ON: `${ref}==1`, LIT: ref, OFF: `${ref}==0` },
  })
  assert.deepEqual(c.refs, [ref])
  assert.deepEqual(c.state(from({ [ref]: -1 })), { value: 'ON', lit: ['ON', 'LIT'] })
  assert.deepEqual(c.state(from({ [ref]: 1 })), { value: 'ON', lit: ['ON', 'LIT'] })
  assert.deepEqual(c.state(from({ [ref]: 0 })), { value: 'OFF', lit: ['OFF'] })
  assert.deepEqual(c.state(from({})), { value: null })

  const read = (raw: RawControl['read'], unit: string) =>
    make({ id: 'a.b', type: 'display', states: { OFF: 0, ON: 1 }, read: raw }).state(from({ [`A:X,${unit}`]: -1 }))
      .value
  assert.equal(read('A:X,Boolean', 'Boolean'), 'ON')
  assert.equal(read({ if: 'A:X,Bool>0', then: 1, else: 0 }, 'Bool'), 'ON')
  assert.equal(read('A:X,number', 'number'), null, 'other units keep their sign')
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

  const logo = make({ id: 'a.b', type: 'toggle', states: { OFF: 0, ON: 1 }, write: 'A:LIGHT LOGO, bool' })
  assert.deepEqual(logo.plan('set', 'ON', null), [{ ref: 'A:LIGHT LOGO,bool', value: 1 }])
})

test('a condition can ask for several things at once', () => {
  const external = make({
    id: 'elec.ext1',
    type: 'korry',
    states: { OFF: 0, ON: 1 },
    read: { if: 'L:EXT_ON>0&&A:EXTERNAL POWER AVAILABLE:1,bool', then: 1, else: 0 },
    lights: { AVAIL: 'A:EXTERNAL POWER AVAILABLE:1,bool==1 && L:EXT_ON==0', ON: 'L:EXT_ON' },
  })
  const [on, available] = external.refs
  assert.deepEqual(external.refs, ['L:EXT_ON', 'A:EXTERNAL POWER AVAILABLE:1,bool'])
  const state = (raw: Record<string, number>) => external.state(from(raw))
  assert.deepEqual(state({ [`${on}`]: 0, [`${available}`]: -1 }), { value: 'OFF', lit: ['AVAIL'] })
  assert.deepEqual(state({ [`${on}`]: 1, [`${available}`]: -1 }), { value: 'ON', lit: ['ON'] })
  assert.deepEqual(state({ [`${on}`]: 0, [`${available}`]: 0 }), { value: 'OFF', lit: [] })
  assert.deepEqual(state({ [`${available}`]: 1 }), { value: null }, 'one unknown part leaves all of it unknown')
})

test('a condition has no "or", no brackets and no part without a variable', () => {
  const light = (text: string) => make({ id: 'elec.x', type: 'korry', lights: { ON: text } })
  const signs = ['L:A==1 || L:B==0', 'L:A==1 & L:B==0', '(L:A==1 && L:B==0)', 'L:A==1 &&', '&& L:B', 'L:A && 1']
  for (const text of [...signs, 'L:A and L:B', 'L:A or L:B == 1', 'B:A and not L:B'])
    assert.throws(() => light(text), /^Error: elec\.x: cannot read variable "/, text)
  assert.deepEqual(light('L:Bus 1:a and b').refs, ['L:Bus 1:a and b'], 'a name may contain spaces')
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
  assert.throws(bad({ write: { release: 'L:X=0' } }), /x\.y.*release.*press/)
  assert.throws(bad({ type: 'display', write: 'L:X' }), /x\.y.*display/)
  assert.throws(bad({ states: undefined, read: 'L:X' }), /x\.y.*states/)
  assert.throws(bad({ value: { scale: 0 } }), /x\.y.*scale/)
  assert.throws(bad({ lights: { ON: 'L:X=1' } }), /x\.y/)
  assert.throws(() => make({ id: 'Bad Id', type: 'button' }), /Bad Id/)
  assert.throws(bad({ gaurd: true } as never), /x\.y.*unknown field "gaurd"/)
  assert.throws(bad({ value: { maximum: 5 } as never }), /x\.y.*unknown field "maximum"/)
  for (const field of ['panel', 'label'])
    assert.throws(bad({ [field]: undefined }), /x\.y.*panel and label are required/, field)
  assert.throws(bad({ label: 5 as never }), /x\.y.*"label" must be a text/)
  for (const [field, value] of Object.entries({ min: '0', max: null, step: '1', scale: '2', decimals: '1' }))
    assert.throws(bad({ value: { [field]: value } as never }), new RegExp(`x\\.y.*"${field}" must be a number`))
  assert.throws(bad({ value: { decimals: -1 } }), /x\.y.*"decimals" must be from 0 to 100/)
  const stepFrom = (at: object, more = {}) =>
    bad({ value: { step: 100, stepFrom: { id: 'x.z', at, ...more } } as never })
  assert.throws(stepFrom({}, { control: 'x.z' }), /x\.y.*unknown field "control"/)
  for (const size of ['1000', null, 0, -100, 50])
    assert.throws(stepFrom({ A: 100, B: size }), /x\.y.*"stepFrom" for "B" must be a multiple of "step"/, `${size}`)
  const long = 'N'.repeat(300)
  for (const ref of [`L:${long}`, `B:${long}`, `A:${long},Bool`, `A:FLAPS,${long}`])
    assert.throws(bad({ read: ref }), /x\.y.*NNN/, ref.slice(0, 9))
  assert.throws(bad({ write: `K:${long}` }), /x\.y.*NNN/)
  assert.throws(() => make({ id: 'x.y', type: 'knob' as never }), /x\.y.*knob/)
  for (const confidence of [undefined, 'certain', 'High'])
    assert.throws(bad({ read: 'L:X', confidence: confidence as never }), /x\.y.*high, medium or low/)
})

test('refuses what would be ignored in silence, and what the tablet could never send', () => {
  const bad = (c: Partial<RawControl>) => () => make({ id: 'x.y', type: 'toggle', states: { OFF: 0, ON: 1 }, ...c })
  const read = 'L:X'
  // Of two ways to move a control only one can count.
  for (const [write, both] of [
    [{ toggle: 'L:T=1', set: 'L:X' }, '"toggle" cannot stand next to "set"'],
    [{ ON: 'L:X=1', toggle: 'L:T=1' }, '"toggle" cannot stand next to "ON"'],
    [{ press: 'L:X=1', toggle: 'L:T=1' }, '"toggle" cannot stand next to "press"'],
    [{ set: 'L:X', ON: 'L:X=1' }, '"set" cannot stand next to "ON"'],
  ] as [RawWrite, string][])
    for (const c of [{ write }, { write, read }]) assert.throws(bad(c), new RegExp(`x\\.y: ${both}`), both)
  const three = { type: 'selector', states: { OFF: 0, AUTO: 1, ON: 2 } } as const
  for (const c of [three, { ...three, read }])
    assert.throws(bad({ ...c, write: { toggle: 'L:T=1' } }), /x\.y: "toggle" needs two positions/)
  const empty: RawWrite[] = [[], ['wait:100'], { ON: [], OFF: 'L:X=0' }, { press: [] }]
  for (const write of empty)
    assert.throws(bad({ write }), /x\.y: a list of actions sends nothing/, JSON.stringify(write))
  assert.throws(bad({ read: { if: 'L:X', then: 1, else: 0, esle: 2 } as never }), /x\.y: unknown field "esle"/)

  // The tablet would show only one of two positions with the same number.
  assert.throws(bad({ states: { OFF: 0, AUTO: 1, ON: 1 }, read }), /x\.y: two positions have the number 1/)
  assert.throws(bad({ states: { OFF: 0, ON: '1' as never }, read }), /x\.y: "ON" must be a number/)
  assert.throws(bad({ value: { min: 5, max: 1 } }), /x\.y: "min" is greater than "max"/)
  // Without limits a tablet could send every number there is.
  const number = { type: 'rotary', states: undefined, read } as const
  for (const value of [{}, { min: 0 }, { max: 9 }])
    for (const write of [read, { set: read, inc: 'K:UP' }] as RawWrite[])
      assert.throws(bad({ ...number, value, write }), /x\.y: a number that can be set needs "min" and "max"/)
  assert.doesNotThrow(bad({ ...number, write: { inc: 'K:UP', dec: 'K:DOWN' } }))
  for (const risk of ['', true]) assert.throws(bad({ risk: risk as never }), /x\.y: "risk" must be a text/)
  for (const nameless of ['L:', 'L: ', 'B: .', 'A: ,Bool', 'A: :1,Bool', 'A:FLAPS, '])
    assert.throws(bad({ read: nameless }), /x\.y: cannot read variable/, nameless)

  // The server refuses a longer id or position from a tablet, so the control would never react.
  const id = (length: number) => () => make({ id: `x.${'y'.repeat(length - 2)}`, type: 'button', write: 'L:X=1' })
  const position = (length: number) => bad({ states: { OFF: 0, ['N'.repeat(length)]: 1 }, read })
  assert.doesNotThrow(id(64))
  assert.doesNotThrow(position(32))
  assert.throws(id(65), /x\.y+: the id has more than 64 characters/)
  assert.throws(position(33), /x\.y: the position "N+" has more than 32 characters/)
})

test('expands a keyboard template into one button per key', () => {
  const evidence = { confidence: 'low', sources: ['a list of names'], note: 'Seen in one place only.' } as const
  const keys = expandMcdu({
    units: { '1': 'L:CDU1_{KEY}=1' },
    keys: { A: 'A', LSK1L: 'L1' },
    ...evidence,
    sources: [...evidence.sources],
  })
  assert.deepEqual(
    keys.map((k) => [k.id, k.panel, k.label, k.write]),
    [
      ['mcdu1.a', 'MCDU 1', 'A', 'L:CDU1_A=1'],
      ['mcdu1.lsk1l', 'MCDU 1', 'LSK1L', 'L:CDU1_L1=1'],
    ],
  )
  for (const { confidence, sources, note } of keys) assert.deepEqual({ confidence, sources, note }, evidence)
})

test('the units of a keyboard are called what the file calls them, and the ids of their keys stay the same', () => {
  const units = { '1': 'L:KEYS1_{KEY}=1', '2': 'L:KEYS2_{KEY}=1' }
  const panels = (name?: string) =>
    expandMcdu({ ...(name && { name }), units, keys: { DEST: 'DEST' }, confidence: 'low' }).map((k) => [k.id, k.panel])
  assert.deepEqual(panels(), [
    ['mcdu1.dest', 'MCDU 1'],
    ['mcdu2.dest', 'MCDU 2'],
  ])
  assert.deepEqual(panels('KCCU'), [
    ['mcdu1.dest', 'KCCU 1'],
    ['mcdu2.dest', 'KCCU 2'],
  ])
})

test('refuses a keyboard whose keys are a list, because the names would be lost', () => {
  const keys = ['A', 'B'] as never
  assert.throws(
    () => expandMcdu({ units: { '1': 'L:CDU1_{KEY}=1' }, keys, confidence: 'high' }),
    /^Error: keys must be an object like \{ "DIR"/,
  )
})

test('refuses a keyboard with a mistyped field, or with one action for all its keys', () => {
  const keyboard = {
    units: { '1': 'L:CDU1_{KEY}=1', '2': 'L:CDU2_{KEY}=1' },
    keys: { A: 'A' },
    confidence: 'high',
  } as const
  assert.throws(() => expandMcdu({ ...keyboard, nmae: 'KCCU' } as never), /^Error: unknown field "nmae"/)
  assert.throws(
    () => expandMcdu({ ...keyboard, units: { ...keyboard.units, '2': 'L:CDU2_KEY=1' } }),
    /^Error: unit 2 has no \{KEY\}, so all its keys would do the same/,
  )
})
