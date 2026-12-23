import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { type TestContext, test } from 'node:test'
import { checkReport, renderMatrix, replaceBetweenMarkers } from '../../scripts/matrix.ts'
import { buildFamily } from '../../src/core/aircraft.ts'
import type { RawControl } from '../../src/core/mapping.ts'
import type { Check, VerifyReport } from '../../src/core/verify.ts'

const root = join(import.meta.dirname, '../..')

const control = (id: string, extra = {}) =>
  ({ id, section: 'overhead', panel: 'ELEC', label: 'X', type: 'button', confidence: 'high', ...extra }) as RawControl
const LEVER = { type: 'lever', value: {}, read: 'L:X', write: 'L:X' }
const KORRY = { type: 'korry', lights: { ON: 'L:X' }, write: 'L:X=1' }
const DISPLAY = { type: 'display', read: 'L:X' }
const BUTTON = { write: 'L:X=1' }
const NOTHING = { note: 'No way in' }

const variant = (name: string) => ({
  key: name.toLowerCase(),
  name,
  match: [{ title: name, path: 'airbus' }],
  example: { title: name, path: 'airbus' },
})
const single = {
  family: 'A350',
  variants: [variant('A350-900')],
  pages: [
    { section: 'overhead' as const, title: 'Electrics', panels: ['ELEC', 'EMPTY'] },
    { section: 'pedestal' as const, title: 'Empty page', panels: ['EMPTY'] },
    // The panel ELEC is on two pages.
    { section: 'overhead' as const, title: 'APU', panels: ['ELEC', 'APU'] },
  ],
}
const pair = { ...single, variants: [variant('A350-900'), variant('A350-1000')] }

/** Made up for these tests. No report here comes from a real simulator. */
const report = (aircraft: string, checks: Check[]): VerifyReport => ({
  mode: 'simulator',
  version: '0.0.0',
  started: '2026-01-01T12:00:00.000Z',
  simulator: 'made up',
  aircraft,
  detected: { title: aircraft, path: 'airbus' },
  checks,
})

/** The cells of the one row with this id. */
function row(markdown: string, id: string): string[] {
  const rows = markdown.split('\n').filter((line) => line.includes(`| \`${id}\` |`))
  assert.equal(rows.length, 1, `rows of ${id}`)
  const cells = rows[0]?.split(/(?<!\\)\|/).map((cell) => cell.trim()) ?? []
  assert.equal(cells.length, 10, rows[0])
  return cells.slice(1, -1)
}

test('every status follows from the configuration and the report', () => {
  const cases: [object, Omit<Check, 'id'> | undefined, status: string, note: string][] = [
    [LEVER, undefined, 'INTEGRATION TESTED', ''],
    [KORRY, undefined, 'INTEGRATION TESTED', ''],
    [DISPLAY, undefined, 'INTEGRATION TESTED', ''],
    [BUTTON, undefined, 'PARTIALLY SUPPORTED', 'position cannot be read'],
    [{ ...BUTTON, note: 'Hold it' }, undefined, 'PARTIALLY SUPPORTED', 'position cannot be read<br>Hold it'],
    [NOTHING, undefined, 'UNSUPPORTED', 'No way in'],
    [{}, undefined, 'UNSUPPORTED', 'no reason given'],
    [NOTHING, { result: 'skipped', seen: true }, 'UNSUPPORTED', 'No way in'],

    [LEVER, { result: 'pass', seen: true }, 'SIMULATOR VERIFIED', ''],
    [BUTTON, { result: 'manual', seen: true }, 'SIMULATOR VERIFIED', ''],
    [LEVER, { result: 'skipped', seen: true }, 'SIMULATOR VERIFIED', ''],
    [
      { ...LEVER, note: 'Slow' },
      { result: 'pass', seen: true, detail: 'not tried: MAX' },
      'SIMULATOR VERIFIED',
      'not tried: MAX<br>Slow',
    ],
    // These details only repeat what was seen.
    [DISPLAY, { result: 'pass', seen: true, detail: '28.1 V' }, 'SIMULATOR VERIFIED', ''],
    [KORRY, { result: 'manual', seen: true, detail: 'after it: ON' }, 'SIMULATOR VERIFIED', ''],
    // Nobody looked at the cockpit, so nothing is proven.
    [LEVER, { result: 'pass' }, 'INTEGRATION TESTED', ''],
    [LEVER, { result: 'skipped', detail: 'engines run' }, 'INTEGRATION TESTED', ''],
    [BUTTON, { result: 'manual' }, 'PARTIALLY SUPPORTED', 'position cannot be read'],

    [LEVER, { result: 'fail', detail: 'stayed at 0' }, 'FAILED IN SIMULATOR', 'stayed at 0'],
    [LEVER, { result: 'fail', seen: true, detail: 'stayed at 0' }, 'FAILED IN SIMULATOR', 'stayed at 0'],
    [
      { ...LEVER, note: 'Slow' },
      { result: 'pass', seen: false },
      'FAILED IN SIMULATOR',
      'the cockpit did not match TouchDeck<br>Slow',
    ],
    [{ ...LEVER, note: 'Slow' }, { result: 'fail', detail: 'late' }, 'FAILED IN SIMULATOR', 'late<br>Slow'],
    [
      LEVER,
      { result: 'fail', seen: false, detail: 'late' },
      'FAILED IN SIMULATOR',
      'the cockpit did not match TouchDeck<br>late',
    ],
  ]
  for (const [extra, check, ...expected] of cases) {
    const aircraft = buildFamily(single, { controls: [control('elec.x', extra)] })
    const reports = check ? [report('a350-900', [{ id: 'elec.x', ...check }])] : []
    assert.deepEqual(row(renderMatrix(aircraft, reports), 'elec.x').slice(-2), expected, JSON.stringify([extra, check]))
  }
})

test('one table per panel, with the differences between the variants', () => {
  const aircraft = buildFamily(pair, {
    controls: [
      control('elec.bat', { label: 'BAT', ...LEVER }),
      { ...control('elec.ext', { label: 'EXT PWR', ...KORRY, confidence: 'low' }), only: ['a350-1000'] },
      { ...control('elec.galley', { label: 'GALLEY', ...DISPLAY }), only: ['a350-900'] },
      { ...control('elec.galley', { label: 'GALY & CAB', ...DISPLAY }), only: ['a350-1000'] },
      control('elec.rat', { label: 'RAT', ...NOTHING }),
      control('apu.start', { panel: 'APU', label: 'START', ...BUTTON, confidence: 'medium' }),
    ],
  })
  const reports = [
    report('a350-900', [
      { id: 'elec.bat', result: 'pass', seen: true },
      { id: 'elec.galley', result: 'pass', seen: false, detail: 'shows 0' },
      { id: 'apu.start', result: 'manual', seen: false, detail: 'nothing moved' },
    ]),
  ]
  assert.equal(
    renderMatrix(aircraft, reports),
    `**A350-900:** 4 controls. 1 can be operated and show the real position or lights, 1 can only be operated, 1 can only be shown. Not supported: 1. Confirmed in the real simulator: 1. Failed in the real simulator: 2.

**A350-1000:** 5 controls. 2 can be operated and show the real position or lights, 1 can only be operated, 1 can only be shown. Not supported: 1. Confirmed in the real simulator: none yet.

INTEGRATION TESTED means that a control works with TouchDeck's own mock simulator; it does not prove that the real aircraft reacts. Only SIMULATOR VERIFIED does.

### Electrics

#### ELEC

| Control | Id | Type | Read | Write | Evidence | Status | Note |
| --- | --- | --- | --- | --- | --- | --- | --- |
| BAT | \`elec.bat\` | lever | yes | yes | high | A350-900: SIMULATOR VERIFIED<br>A350-1000: INTEGRATION TESTED |  |
| A350-900: GALLEY<br>A350-1000: GALY & CAB | \`elec.galley\` | display | yes | no | high | A350-900: FAILED IN SIMULATOR<br>A350-1000: INTEGRATION TESTED | A350-900: the cockpit did not match TouchDeck<br>shows 0 |
| RAT | \`elec.rat\` | button | no | no | high | UNSUPPORTED | No way in |
| EXT PWR (A350-1000 only) | \`elec.ext\` | korry | lights only | yes | low | INTEGRATION TESTED |  |

### APU

#### APU

| Control | Id | Type | Read | Write | Evidence | Status | Note |
| --- | --- | --- | --- | --- | --- | --- | --- |
| START | \`apu.start\` | button | no | yes | medium | A350-900: FAILED IN SIMULATOR<br>A350-1000: PARTIALLY SUPPORTED | A350-900: the cockpit did not match TouchDeck<br>nothing moved<br>A350-1000: position cannot be read |`,
  )
})

test('a family from two folders keeps the controls of both', () => {
  const folder = (name: string, panel: string, id: string) =>
    buildFamily(
      { family: 'A350', variants: [variant(name)], pages: [{ section: 'overhead', title: panel, panels: [panel] }] },
      { controls: [control(id, { panel })] },
    )
  const table = renderMatrix([...folder('A350-900', 'ELEC', 'elec.x'), ...folder('A350-1000', 'APU', 'apu.x')], [])
  assert.equal(row(table, 'elec.x')[0], 'X (A350-900 only)')
  assert.equal(row(table, 'apu.x')[0], 'X (A350-1000 only)')
})

const NASTY = ' a | b\r\nc \\| <!-- matrix:end -->\n$& `d` *e* [f](g) _h_ ~i~ '

test('text from the files cannot break the tables', () => {
  const nasty = { ...variant('A350-900'), name: NASTY }
  const pages = [{ section: 'overhead' as const, title: NASTY, panels: [NASTY] }]
  const x = { ...control('elec.x', { ...LEVER, panel: NASTY, label: NASTY, note: NASTY }), only: ['a350-900'] }
  const aircraft = buildFamily({ ...pair, variants: [nasty, variant('A350-1000')], pages }, { controls: [x] })
  const text = renderMatrix(aircraft, [report('a350-900', [{ id: 'elec.x', result: 'fail', detail: NASTY }])])
  const safe = 'a \\| b c \\\\\\| \\<!-- matrix:end --> $& \\`d\\` \\*e\\* \\[f](g) \\_h\\_ \\~i\\~'
  const cells = row(text, 'elec.x')
  assert.deepEqual([cells[0], cells[7]], [`${safe} (${safe} only)`, `${safe}<br>${safe}`])
  assert.ok(text.startsWith(`**${safe}:** 1 controls.`), text)
  assert.ok(text.includes(`\n\n### ${safe}\n\n#### ${safe}\n\n|`), text)
})

test('only the text between the markers is replaced', () => {
  const block = (table: string) => `<!-- matrix:start -->\n${table}\n<!-- matrix:end -->`
  // A second block, for example after a merge, must not keep old claims.
  const page = (table: string) =>
    `Below <!-- matrix:start -->\n\n${block(table)}\n\nBetween.\n\n${block(table)}\n\nAfter.\n`
  const after = page('\nnew $& $1\n')
  assert.equal(replaceBetweenMarkers(page('old'), 'new $& $1'), after)
  assert.equal(replaceBetweenMarkers(after, 'new $& $1\n'), after)
})

test('a document without both markers is refused with the lines to add', () => {
  for (const text of ['', '# A350\n', '<!-- matrix:start -->\n', '<!-- matrix:end -->\n<!-- matrix:start -->\n'])
    assert.throws(() => replaceBetweenMarkers(text, 'new'), {
      message: /add these two lines .*\n<!-- matrix:start -->\n<!-- matrix:end -->$/,
    })
})

test('a report that proves nothing or does not fit is refused', () => {
  const aircraft = buildFamily(pair, { controls: [control('elec.x', LEVER), control('elec.y', BUTTON)] })
  const good = report('a350-900', [
    { id: 'elec.x', result: 'pass', seen: true },
    { id: 'elec.y', result: 'skipped', detail: 'no' },
  ])
  assert.equal(checkReport('a350-900', good, aircraft), good)

  const cases: [data: unknown, reason: RegExp, key?: string][] = [
    [{ ...good, mode: 'mock' }, /not from the real simulator \(mode "mock"\)/],
    [null, /not from the real simulator/],
    [{ ...good, aircraft: 'a350-1000' }, /the file name says "a350-900", the report says "a350-1000"/],
    [{ ...good, aircraft: 'b747' }, /made in "a350-900", .* not recognise as "b747"$/, 'b747'],
    // A person can pick the layout by hand in an aircraft that TouchDeck does not recognise.
    [
      { ...good, detected: { ...good.detected, title: 'Boeing 747' } },
      /in "Boeing 747", .* not recognise as "a350-900"$/,
    ],
    [{ ...good, detected: undefined }, /made in "", .* not recognise as "a350-900"$/],
    [{ ...good, checks: undefined }, /list of checks is missing/],
    [{ ...good, checks: [null] }, /damaged: null/],
    [{ ...good, checks: [{ result: 'pass' }] }, /damaged: .*"pass"/],
    [{ ...good, checks: [{ id: 'elec.x', result: 'ok' }] }, /damaged: .*"ok"/],
    [{ ...good, checks: [{ id: 'elec.x', result: 'pass', seen: 'no' }] }, /damaged: .*"no"/],
    [{ ...good, checks: [{ id: 'elec.x', result: 'fail', detail: 5 }] }, /damaged: .*5/],
    [
      { ...good, checks: ['elec.a', 'elec.x', 'elec.b'].map((id) => ({ id, result: 'pass' })) },
      /no such controls: elec\.a, elec\.b$/,
    ],
    [
      { ...good, checks: ['elec.x', 'elec.y', 'elec.x'].map((id) => ({ id, result: 'pass' })) },
      /more than once: elec\.x$/,
    ],
  ]
  for (const [data, reason, key = 'a350-900'] of cases)
    assert.throws(() => checkReport(key, data, aircraft), { message: reason })
})

const COMMAND = join(root, 'scripts/matrix.ts')
const DOC = 'docs/A350.md'
const EMPTY = '# A350\n\nBefore.\n\n<!-- matrix:start -->\n<!-- matrix:end -->\n\nAfter.\n'
const OUTDATED = `${DOC}: out of date. To fix it, run: node scripts/matrix.ts\n`

/** A small TouchDeck folder in which the real command runs. */
function workspace(t: TestContext, controls: RawControl[]) {
  const dir = mkdtempSync(join(tmpdir(), 'touchdeck-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const save = (file: string, content: unknown) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), typeof content === 'string' ? content : JSON.stringify(content))
  }
  save('config/aircraft/a350/aircraft.json', pair)
  save('config/aircraft/a350/controls.json', { controls })
  save(DOC, EMPTY)
  return {
    dir,
    save,
    doc: (file = DOC) => readFileSync(join(dir, file), 'utf8'),
    run: (args: string[] = [], program = COMMAND) => {
      const { status, stdout, stderr } = spawnSync(process.execPath, [program, ...args], { cwd: dir, encoding: 'utf8' })
      return { status, stdout, stderr }
    },
  }
}

test('the command writes a document once, and --check only looks', (t) => {
  const { save, doc, run } = workspace(t, [control('elec.x', LEVER)])

  assert.deepEqual(run(['--check']), { status: 1, stdout: OUTDATED, stderr: '' })
  assert.equal(doc(), EMPTY)

  assert.deepEqual(run(), { status: 0, stdout: `${DOC}: updated\n`, stderr: '' })
  const written = doc()
  assert.match(
    written,
    /^# A350\n\nBefore\.\n\n<!-- matrix:start -->\n\n[^\r]*`elec\.x`[^\r]*\n<!-- matrix:end -->\n\nAfter\.\n$/,
  )

  assert.deepEqual(run(), { status: 0, stdout: `${DOC}: up to date\n`, stderr: '' })
  assert.deepEqual(run(['--check']), { status: 0, stdout: `${DOC}: up to date\n`, stderr: '' })
  assert.equal(doc(), written)

  // A checkout with Windows line endings is not out of date.
  save(DOC, written.replaceAll('\n', '\r\n'))
  assert.equal(run(['--check']).status, 0)

  save('docs/verification/README.md', 'Not a report.')
  save('docs/verification/a350-900.json', report('a350-900', [{ id: 'elec.x', result: 'pass', seen: true }]))
  assert.equal(run(['--check']).status, 1)
  assert.equal(run().status, 0)
  assert.match(doc(), /A350-900: SIMULATOR VERIFIED<br>A350-1000: INTEGRATION TESTED/)
  assert.equal(doc().includes('\r'), false)
})

test('the command stops with a plain reason and leaves the document alone', (t) => {
  const { dir, save, doc, run } = workspace(t, [control('elec.x', LEVER)])
  const stops = (message: RegExp, args?: string[]) => {
    const { status, stdout, stderr } = run(args)
    assert.deepEqual([status, stdout], [1, ''])
    assert.match(stderr, message)
    assert.doesNotMatch(stderr, /\n\s+at /)
  }

  save('docs/verification/a350-900.json', { ...report('a350-900', []), mode: 'mock' })
  stops(/^docs\/verification\/a350-900\.json: this report is not from the real simulator \(mode "mock"\)/)
  save('docs/verification/a350-900.json', '{')
  stops(/^docs\/verification\/a350-900\.json: /)
  rmSync(join(dir, 'docs/verification'), { recursive: true })

  stops(/--chek/, ['--chek'])
  assert.equal(doc(), EMPTY)

  // Another family's document is not written either.
  save('config/aircraft/a320/aircraft.json', { ...single, family: 'a320', variants: [variant('A320')] })
  save('config/aircraft/a320/controls.json', { controls: [control('elec.x', LEVER)] })
  save('docs/A320.md', EMPTY)
  save(DOC, '# A350\n')
  stops(/^docs\/A350\.md: add these two lines/)
  stops(/^docs\/A350\.md: add these two lines/, ['--check'])
  rmSync(join(dir, DOC))
  stops(/^docs\/A350\.md: add these two lines .*create the file/)
  assert.equal(doc('docs/A320.md'), EMPTY)
  save(DOC, EMPTY)
  assert.equal(run().stdout, 'docs/A320.md: updated\ndocs/A350.md: updated\n')
  save(DOC, EMPTY)
  assert.deepEqual(run(['--check']), { status: 1, stdout: `docs/A320.md: up to date\n${OUTDATED}`, stderr: '' })

  save('config/aircraft/a350/controls.json', { controls: [control('elec.x'), control('elec.x')] })
  stops(/^a350: elec\.x: defined twice\n$/)
  rmSync(join(dir, 'config'), { recursive: true })
  stops(/^No aircraft in config\/aircraft\./, ['--check'])
})

test('Biome has nothing to change in a written document', (t) => {
  const long = 'Works only while the engines run, the ground crew is away and the parking brake is set. '.repeat(4)
  const { dir, doc, run } = workspace(t, [
    control('elec.x', { ...LEVER, label: 'BAT 1', note: NASTY }),
    control('elec.y', { ...BUTTON, label: 'TEMP °C → 机', note: long }),
    control('elec.z', { ...NOTHING, label: '__Z__ _z_ ~z~ #1 1. - +' }),
    control('apu.start', { ...KORRY, panel: 'APU', label: NASTY }),
  ])
  copyFileSync(join(root, 'biome.json'), join(dir, 'biome.json'))
  assert.equal(run().status, 0)
  const written = doc()
  const biome = run(['check', DOC], join(root, 'node_modules/@biomejs/biome/bin/biome'))
  assert.equal(biome.status, 0, biome.stdout + biome.stderr)
  assert.match(biome.stdout + biome.stderr, /Checked 1 file/)
  assert.equal(run().stdout, `${DOC}: up to date\n`)
  assert.equal(doc(), written)
})
