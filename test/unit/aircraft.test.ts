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

test('every shipped mapping loads and its example aircraft is detected as that variant only', () => {
  for (const dir of ['test/fixtures/aircraft', 'config/aircraft'].filter((d) => existsSync(d))) {
    const { aircraft, problems } = loadAircraft(dir)
    assert.deepEqual(problems, [])
    assert.ok(aircraft.length > 0, dir)
    for (const a of aircraft) assert.equal(detectAircraft(aircraft, a.example)?.key, a.key)
  }
})
