import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { buildFamily, describeAircraft, detectAircraft, loadAircraft } from '../../src/core/aircraft.ts'
import type { RawControl } from '../../src/core/mapping.ts'

const control = (id: string, extra = {}) =>
  ({
    id,
    section: 'overhead',
    panel: 'ELEC',
    label: 'X',
    type: 'button',
    write: 'L:X=1',
    confidence: 'high',
    ...extra,
  }) as RawControl
const family = {
  family: 'A350',
  variants: [
    { key: 'a350-900', name: 'A350-900', match: [{ path: 'a350', title: '-900' }], example: { title: '', path: '' } },
    {
      key: 'a350-1000',
      name: 'A350-1000',
      match: [{ path: 'a350', title: '-1000' }],
      example: { title: '', path: '' },
    },
  ],
  pages: [{ section: 'overhead' as const, title: 'ELEC', panels: ['ELEC'] }],
}

test('detects a variant only when every pattern of a rule matches', () => {
  const list = buildFamily(family, { controls: [control('elec.x')] })
  const key = (title: string, path: string) => detectAircraft(list, { title, path })?.key
  assert.equal(key('Airbus A350-900 House', 'SimObjects\\Airplanes\\A350\\aircraft.cfg'), 'a350-900')
  assert.equal(key('AIRBUS A350-1000', 'simobjects/airplanes/a350/aircraft.cfg'), 'a350-1000')
  assert.equal(key('Airbus A350-900', 'SimObjects\\Airplanes\\A320\\aircraft.cfg'), undefined)
  assert.equal(key('', ''), undefined)
})

test('a path pattern is written with "/", in upper or lower case, whatever the simulator reports', () => {
  const variant = {
    key: 'a20n',
    name: 'A320neo',
    match: [{ path: 'microsoft-a320neo/presets/inibuilds/a20n' }],
    example: { title: '', path: '' },
  }
  const list = buildFamily({ ...family, variants: [variant] }, { controls: [] })
  const key = (path: string) => detectAircraft(list, { title: '', path })?.key
  const reported = 'SimObjects\\Airplanes\\Microsoft-A320neo\\presets\\iniBuilds\\A20N\\config\\aircraft.cfg'
  assert.equal(key(reported), 'a20n')
  assert.equal(key(reported.replaceAll('\\', '/').toUpperCase()), 'a20n')
  assert.equal(key(reported.replace('A20N', 'A21N')), undefined)
})

test('a rule without a pattern matches nothing, one with a mistyped field is a mistake in the file', () => {
  const withRule = (rule: object) =>
    buildFamily(
      { ...family, variants: [{ key: 'x', name: 'X', match: [rule], example: { title: '', path: '' } }] },
      { controls: [] },
    )
  assert.equal(detectAircraft(withRule({}), { title: 'Airbus', path: 'a350' }), null)
  assert.throws(() => withRule({ path: 'a350', titel: '-900' }), /x: .*"titel"/)
})

test('never guesses when two aircraft match', () => {
  const list = buildFamily(family, { controls: [] })
  assert.equal(detectAircraft(list, { title: 'A350-900 or A350-1000', path: 'a350' }), null)
})

test('a control can be limited to one variant', () => {
  const [a, b] = buildFamily(family, { controls: [control('elec.x'), control('elec.y', { only: ['a350-1000'] })] })
  assert.deepEqual([...(a?.controls.keys() ?? [])], ['elec.x'])
  assert.deepEqual([...(b?.controls.keys() ?? [])], ['elec.x', 'elec.y'])
})

test('the view sent to tablets holds no simulator variable', () => {
  const [a] = buildFamily(family, { controls: [control('elec.x')] })
  assert.ok(a)
  assert.equal(JSON.stringify(describeAircraft(a, false)).includes('L:'), false)
})

test('reports duplicate controls and panels without a page', () => {
  assert.throws(
    () => buildFamily(family, { controls: [control('elec.x'), control('elec.x')] }),
    /elec\.x: defined twice/,
  )
  assert.throws(() => buildFamily(family, { controls: [control('elec.x', { panel: 'APU' })] }), /no page shows.*APU/)
})

test('a keyboard given as a list of keys is a mistake in the file', () => {
  const mcdu = { units: { '1': 'L:MCDU1_{KEY}=1' }, keys: ['L1'] as never, confidence: 'high' as const }
  assert.throws(() => buildFamily(family, { controls: [], mcdu }), /mcdu: keys must be an object/)
})

test('the keyboard of the demo aircraft has one button per key, named after the key', () => {
  const demo = loadAircraft('test/fixtures/aircraft').aircraft.find((a) => a.key === 'demo-1')
  const keys = [...(demo?.controls.values() ?? [])].filter((c) => c.def.section === 'mcdu')
  assert.equal(keys.length, 26)
  assert.deepEqual(demo?.controls.get('mcdu1.l1')?.plan('press', undefined, null), [
    { ref: 'L:DEMO_MCDU1_L1', value: 1 },
  ])
})

test('every shipped mapping loads and its example aircraft is detected as that variant only', () => {
  for (const dir of ['test/fixtures/aircraft', 'config/aircraft'].filter((d) => existsSync(d))) {
    const { aircraft, problems } = loadAircraft(dir)
    assert.deepEqual(problems, [])
    assert.ok(aircraft.length > 0, dir)
    for (const a of aircraft) assert.equal(detectAircraft(aircraft, a.example)?.key, a.key)
  }
})
