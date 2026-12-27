import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type TestContext, test } from 'node:test'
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

test('a knob gets its step from a position of another control, and is left out where there is no such position', () => {
  const ring = control('fcu.ring', { type: 'toggle', states: { 100: 0, 1000: 1 }, read: 'L:R', write: 'L:R' })
  const mistakes = new Set<string>()
  const load = (stepFrom: object) => {
    const value = { min: 100, max: 49_000, step: 100, stepFrom }
    const alt = control('fcu.alt', { type: 'rotary', read: 'L:A', write: 'L:A', value })
    return buildFamily(family, { controls: [alt, ring] }, (mistake) => mistakes.add(mistake))[0]?.controls
  }
  const stepFrom = { id: 'fcu.ring', at: { 100: 100, 1000: 1000 } }
  assert.deepEqual(load(stepFrom)?.get('fcu.alt')?.def.value?.stepFrom, stepFrom)
  assert.deepEqual([...mistakes], [])
  assert.deepEqual([...(load({ id: 'fcu.rnig', at: { 100: 100 } })?.keys() ?? [])], ['fcu.ring'])
  assert.deepEqual([...(load({ id: 'fcu.ring', at: { 100: 100, 500: 500 } })?.keys() ?? [])], ['fcu.ring'])
  assert.deepEqual(
    [...mistakes],
    [
      'fcu.alt: "stepFrom" names the position "100" of "fcu.rnig", which does not exist',
      'fcu.alt: "stepFrom" names the position "500" of "fcu.ring", which does not exist',
    ],
  )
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

test('the view says which panels are keyboard units, and all their keys are buttons with the name of the key', () => {
  const keys = 'DEST SURV CL_MENU MAILBOX MFD ND OIS NOTEPAD BACKSPACE ESC SCROLL_UP SCROLL_DOWN'.split(' ')
  const view = (name?: string) => {
    const panels = [`${name ?? 'MCDU'} 1`, `${name ?? 'MCDU'} 2`]
    const [a] = buildFamily(
      { ...family, pages: [{ section: 'mcdu', title: 'Keyboards', panels }] },
      {
        controls: [],
        mcdu: {
          ...(name && { name }),
          units: { '1': 'L:KEYS1_{KEY}=1', '2': 'L:KEYS2_{KEY}=1' },
          keys: Object.fromEntries(keys.map((key) => [key, key])),
          confidence: 'high',
        },
      },
    )
    assert.ok(a)
    return describeAircraft(a, false)
  }
  assert.deepEqual(view().keyboards, [
    { panel: 'MCDU 1', name: 'MCDU', unit: '1' },
    { panel: 'MCDU 2', name: 'MCDU', unit: '2' },
  ])
  const { keyboards, controls } = view('KCCU')
  assert.deepEqual(keyboards, [
    { panel: 'KCCU 1', name: 'KCCU', unit: '1' },
    { panel: 'KCCU 2', name: 'KCCU', unit: '2' },
  ])
  for (const { panel, unit } of keyboards ?? [])
    assert.deepEqual(
      controls.filter((c) => c.panel === panel).map(({ id, label, type, ops }) => ({ id, label, type, ops })),
      keys.map((key) => ({ id: `mcdu${unit}.${key.toLowerCase()}`, label: key, type: 'button', ops: ['press'] })),
    )

  const [none] = buildFamily(family, { controls: [control('elec.x')] })
  assert.ok(none)
  assert.ok(!('keyboards' in describeAircraft(none, false)), 'an aircraft without a keyboard says nothing about it')
})

test('reports duplicate controls and panels without a page', () => {
  assert.throws(
    () => buildFamily(family, { controls: [control('elec.x'), control('elec.x')] }),
    /elec\.x: defined twice/,
  )
  assert.throws(
    () => buildFamily(family, { controls: [control('elec.x', { section: 'pedestal' })] }),
    /elec\.x: no page of the section "pedestal" shows the panel "ELEC"/,
  )
})

test('a keyboard given as a list of keys is a mistake in the file', () => {
  const mcdu = { units: { '1': 'L:MCDU1_{KEY}=1' }, keys: ['L1'] as never, confidence: 'high' as const }
  assert.throws(() => buildFamily(family, { controls: [], mcdu }), /mcdu: keys must be an object/)
})

/** Loads a folder with these files. A text is written as it is. */
function load(t: TestContext, files: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), 'touchdeck-'))
  t.after(() => rmSync(dir, { recursive: true }))
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true })
    writeFileSync(join(dir, name), typeof content === 'string' ? content : JSON.stringify(content))
  }
  const { aircraft, problems } = loadAircraft(dir)
  return { dir, problems, ids: Object.fromEntries(aircraft.map((a) => [a.key, [...a.controls.keys()]])) }
}

test('one mistake leaves out one control, and one line names the file, the control and the reason', (t) => {
  const { ids, problems } = load(t, {
    'a350/aircraft.json': family,
    'a350/controls.json': {
      controls: [
        control('elec.first'),
        null,
        { label: 'BAT 1' },
        control('Elec 2'),
        control('elec.type', { type: 'korri' }),
        control('elec.read', { read: 'BAT' }),
        control('elec.form', { read: { if: 'L:X', then: 1 } }),
        control('elec.light', { lights: { ON: 1 } }),
        control('elec.page', { panel: 'APU' }),
        control('elec.only', { only: 1000 }),
        control('elec.text', { only: 'a350-1000' }),
        control('elec.variant', { only: ['a350-900', 'a350-100'] }),
        control('elec.nowhere', { only: [] }),
        control('elec.long', { only: ['a350-1000'], write: 'H:X' }),
        control('elec.last'),
      ],
    },
  })
  assert.deepEqual(ids, { 'a350-900': ['elec.first', 'elec.last'], 'a350-1000': ['elec.first', 'elec.last'] })
  const form = 'something in it does not have the form that docs/ADDING_AIRCRAFT.md and docs/CONTROL_MODEL.md show'
  const variants = '"only" must be a list of variants of this aircraft: a350-900, a350-1000'
  assert.deepEqual(
    problems,
    [
      'entry 2 has no id',
      'entry 3 has no id',
      'Elec 2: the id must look like "elec.bat1"',
      'elec.type: unknown type "korri"',
      'elec.read: cannot read variable "BAT"',
      `elec.form: ${form}`,
      `elec.light: ${form}`,
      'elec.page: no page of the section "overhead" shows the panel "APU", and no board shows the control',
      `elec.only: ${variants}`,
      `elec.text: ${variants}`,
      `elec.variant: ${variants}`,
      `elec.nowhere: ${variants}`,
      'elec.long: "H:X" cannot be used: a program outside the simulator cannot send H: events',
    ].map((mistake) => `a350/controls.json: ${mistake}. TouchDeck leaves this out.`),
  )
})

test('of two controls with the same id neither works, because nobody knows which one is right', (t) => {
  const { ids, problems } = load(t, {
    'a350/aircraft.json': family,
    'a350/controls.json': {
      controls: [
        control('elec.x'),
        control('elec.y'),
        control('elec.x', { read: 'a mistake here changes nothing' }),
        control('elec.x'),
        control('elec.long'),
        control('elec.long', { only: ['a350-1000'] }),
        control('elec.each', { only: ['a350-900'] }),
        control('elec.each', { only: ['a350-1000'] }),
      ],
    },
  })
  assert.deepEqual(ids, { 'a350-900': ['elec.y', 'elec.long', 'elec.each'], 'a350-1000': ['elec.y', 'elec.each'] })
  assert.deepEqual(problems, [
    'a350/controls.json: elec.x: defined twice. TouchDeck leaves this out.',
    'a350/controls.json: elec.long: defined twice. TouchDeck leaves this out.',
  ])
})

test('a mistake in a keyboard leaves out one key, one unit or the keyboard, always with one line', (t) => {
  const pages = [...family.pages, { section: 'mcdu', title: 'MCDU', panels: ['MCDU 1', 'MCDU 2', 'MCDU 3'] }]
  const mcdu = {
    units: { '1': 'L:MCDU1_{KEY}=1', '2': 'L:MCDU2_{KEY}=on', '3': 'L:MCDU3_{KEY}=1', '4': 'L:MCDU4_{KEY}=1' },
    keys: { A: 'A', 'F-PLN': 'FPLN', B: 'B' },
    confidence: 'high',
  }
  const keyboard = (change: object) =>
    load(t, {
      'a350/aircraft.json': { ...family, variants: family.variants.slice(0, 1), pages },
      'a350/controls.json': { controls: [control('elec.x')], mcdu: { ...mcdu, ...change } },
    })
  const { ids, problems } = keyboard({})
  assert.deepEqual(ids['a350-900'], ['elec.x', 'mcdu1.a', 'mcdu1.b', 'mcdu3.a', 'mcdu3.b'])
  assert.deepEqual(
    problems,
    [
      'mcdu1.f-pln: the id must look like "elec.bat1"',
      'all keys of MCDU 2, for example mcdu2.a: "L:MCDU2_A=on" needs a number or {VALUE} after "=" and ","',
      'mcdu3.f-pln: the id must look like "elec.bat1"',
      'all keys of MCDU 4, for example mcdu4.a: no page of the section "mcdu" shows the panel "MCDU 4", and no board shows the control',
    ].map((mistake) => `a350/controls.json: ${mistake}. TouchDeck leaves this out.`),
  )
  const names = [{ name: '' }, { name: ' ' }, { name: null }, { name: ['MCDU'] }]
  for (const change of [
    ...names,
    { keys: ['A'] },
    { keys: undefined },
    { units: undefined },
    { units: { '1': null } },
    { units: { '1': 'L:MCDU1_KEY=1' } },
    { nmae: 'KCCU' },
  ]) {
    const { ids, problems } = keyboard(change)
    assert.deepEqual(ids['a350-900'], ['elec.x'])
    assert.equal(problems.length, 1)
    assert.match(
      `${problems[0]}`,
      /^a350\/controls\.json: mcdu: ("name" must be|keys must be|something in|unit 1 has no|unknown field).*leaves this out\.$/,
    )
  }
})

test('a page shows a board instead of panels, and the board shows its controls wherever they belong', (t) => {
  const page = { section: 'fcu', title: 'Glareshield', board: 'glareshield' }
  const part = (id: string, x: number) => ({ id, at: [x, 20], size: [18, 18], look: 'key' })
  const controls = [
    control('elec.x'),
    control('fcu.ap1', { section: 'fcu', panel: 'FCU' }),
    control('fcu.ap2', { section: 'fcu', panel: 'FCU' }),
    control('fcu.wrong', { section: 'fcu', panel: 'FCU', type: 'korri' }),
  ]
  const files = (parts: unknown[], pages: unknown[] = [...family.pages, page]) => ({
    'a350/aircraft.json': { ...family, pages },
    'a350/controls.json': { controls },
    'a350/boards/glareshield.json': { size: [200, 100], controls: parts },
  })
  const all = [part('fcu.ap1', 20), part('fcu.ap2', 60), part('fcu.wrong', 100), part('elec.x', 140)]

  const good = load(t, files(all))
  assert.deepEqual(good.ids['a350-900'], ['elec.x', 'fcu.ap1', 'fcu.ap2'])
  assert.deepEqual(good.problems, ['a350/controls.json: fcu.wrong: unknown type "korri". TouchDeck leaves this out.'])
  const [first] = loadAircraft(good.dir).aircraft
  assert.ok(first)
  assert.deepEqual(describeAircraft(first, false).pages, [
    ...family.pages,
    {
      section: 'fcu',
      title: 'Glareshield',
      board: { size: [200, 100], plates: [], lines: [], texts: [], controls: all, dummies: [] },
    },
  ])

  // One line for each mistake on the board, also when two variants show it.
  const wrong = load(t, files([...all.slice(0, 1), part('fcu.ap2', 30), part('fcu.ap3', 60), part('fcu.wrong', 100)]))
  assert.deepEqual(wrong.ids['a350-900'], ['elec.x', 'fcu.ap1', 'fcu.ap2'])
  const line = 'a350/boards/glareshield.json: '
  assert.deepEqual(wrong.problems, [
    `${line}fcu.ap3: there is no control "fcu.ap3". TouchDeck leaves this out.`,
    `${line}fcu.ap2: it stands too close to fcu.ap1, or its place for a finger does. TouchDeck leaves this out.`,
    'a350/controls.json: fcu.wrong: unknown type "korri". TouchDeck leaves this out.',
  ])
  // A control needs a page.
  assert.deepEqual(load(t, files(all.slice(0, 1))).problems.slice(0, 1), [
    'a350/controls.json: fcu.ap2: no page of the section "fcu" shows the panel "FCU", and no board shows the control. TouchDeck leaves this out.',
  ])

  const problem = (pages: unknown[]) => load(t, files(all, pages)).problems
  const out = 'TouchDeck leaves this aircraft out.'
  const either = `a350/aircraft.json: the page "Glareshield" needs either "panels" or "board". ${out}`
  assert.deepEqual(problem([{ ...page, panels: ['FCU'] }]), [either])
  assert.deepEqual(problem([{ section: 'fcu', title: 'Glareshield' }]), [either])
  assert.deepEqual(problem([{ ...page, board: 'glare' }]), [
    `a350/boards/glare.json: the file is missing or cannot be read. ${out}`,
  ])
})

test('a file that cannot be understood leaves out the family, and the others still work', (t) => {
  const good = { controls: [control('elec.x')] }
  const [first] = family.variants
  const { dir, ids, problems } = load(t, {
    'a-comma/aircraft.json': family,
    'a-comma/controls.json': '{\n  "controls": [\n    {},\n  ]\n}\n',
    'b-missing/controls.json': good,
    'c-list/aircraft.json': family,
    'c-list/controls.json': [control('elec.x')],
    'd-rule/aircraft.json': { ...family, variants: [first, { ...first, key: 'x', match: [{ titel: 'x' }] }] },
    'd-rule/controls.json': good,
    'e-pattern/aircraft.json': { ...family, variants: [{ ...first, match: [{ path: '(' }] }] },
    'e-pattern/controls.json': good,
    'f-empty/aircraft.json': { ...family, variants: [{ ...first, match: [{ path: '' }] }] },
    'f-empty/controls.json': good,
    'f-pages/aircraft.json': { ...family, pages: undefined },
    'f-pages/controls.json': good,
    'f-twice/aircraft.json': { ...family, variants: [first, first] },
    'f-twice/controls.json': good,
    // Notepad may put an invisible byte order mark in front.
    'g-good/aircraft.json': `\uFEFF${JSON.stringify(family)}`,
    'g-good/controls.json': `\uFEFF${JSON.stringify(good)}`,
    'h-copy/aircraft.json': { ...family, variants: [{ ...first, key: 'x' }, first] },
    'h-copy/controls.json': good,
    ...Object.fromEntries(
      ['key', 'name', 'match', 'example'].flatMap((field) => [
        [`i-${field}/aircraft.json`, { ...family, variants: [{ ...first, key: 'x', [field]: undefined }] }],
        [`i-${field}/controls.json`, good],
      ]),
    ),
  })
  assert.deepEqual(ids, { 'a350-900': ['elec.x'], 'a350-1000': ['elec.x'] })
  const reasons = [
    /^a-comma\/controls\.json: .*JSON/,
    /^b-missing\/aircraft\.json: the file is missing or cannot be read\./,
    /^c-list\/controls\.json: "controls" must be a list\./,
    /^d-rule\/aircraft\.json: x: a match rule has "title" and "path", not "titel"\./,
    /^e-pattern\/aircraft\.json: .*regular expression.*\(/,
    /^f-empty\/aircraft\.json: a350-900: the "path" of a match rule is empty/,
    /^f-pages\/aircraft\.json: something in it does not have the form that docs\/ADDING_AIRCRAFT\.md and /,
    /^f-twice\/aircraft\.json: the key "a350-900" is used twice\./,
    /^h-copy\/aircraft\.json: the key "a350-900" is used twice\./,
    ...['example', 'key', 'match', 'name'].map((field) => new RegExp(`^i-${field}/aircraft.json: every variant needs`)),
  ]
  assert.equal(problems.length, reasons.length)
  for (const [i, problem] of problems.entries()) {
    assert.match(problem, reasons[i] as RegExp)
    assert.match(problem, /^.* TouchDeck leaves this aircraft out\.$/, 'one line')
    assert.ok(!problem.includes(dir), 'the name of a folder can be the name of a person')
  }
})

test('what is missing, unknown or too long in the files of an aircraft is a mistake too', (t) => {
  const [variant, other] = family.variants
  const [page] = family.pages
  const good = { controls: [control('elec.x')] }
  const mistakes: [aircraft: object, line: string, controls?: object][] = [
    [{ family: undefined }, 'aircraft.json: "family" must be a text, for example "A330"'],
    [{ family: 350 }, 'aircraft.json: "family" must be a text, for example "A330"'],
    [{ page: [] }, 'aircraft.json: unknown field "page"'],
    [{ variants: [variant, { ...other, nmae: 'x' }] }, 'aircraft.json: unknown field "nmae"'],
    [
      { variants: [{ ...variant, key: 'x'.repeat(65) }] },
      `aircraft.json: the key "${'x'.repeat(65)}" has more than 64 characters`,
    ],
    [{ pages: [page, { ...page, tilte: 'x' }] }, 'aircraft.json: unknown field "tilte"'],
    [{ pages: [page, { ...page, section: 'oops' }] }, 'aircraft.json: unknown section "oops"'],
    [{ pages: [page, { ...page, title: undefined }] }, 'aircraft.json: a page of the section "overhead" has no title'],
    [{}, 'controls.json: unknown field "mdcu"', { ...good, mdcu: null }],
  ]
  const { ids, problems } = load(
    t,
    Object.fromEntries(
      mistakes.flatMap(([aircraft, , controls = good], i) => [
        [`${i}/aircraft.json`, { ...family, ...aircraft }],
        [`${i}/controls.json`, controls],
      ]),
    ),
  )
  assert.deepEqual(ids, {})
  assert.deepEqual(
    problems,
    mistakes.map(([, line], i) => `${i}/${line}. TouchDeck leaves this aircraft out.`),
  )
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
