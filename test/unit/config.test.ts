import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildFamily, loadAircraft } from '../../src/core/aircraft.ts'
import type { RawControl } from '../../src/core/mapping.ts'
import { kindOf } from '../../src/core/verify.ts'

// Rules for every aircraft in config/aircraft. A new aircraft is checked as soon as its folder is there.
const dir = join(import.meta.dirname, '../../config/aircraft')
const { aircraft, problems } = loadAircraft(dir)
const matching = (title: string, path: string) => aircraft.filter((a) => a.matches({ title, path })).map((a) => a.key)

const families = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory())
const texts = families.flatMap(({ name }) =>
  readdirSync(join(dir, name), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.json'))
    .map((file) => readFileSync(join(dir, name, file), 'utf8')),
)
const found = (pattern: RegExp) => texts.flatMap((text) => [...text.matchAll(pattern)].map((m) => m[0]))

const controls: RawControl[] = families.flatMap(({ name }) => {
  const { controls, mcdu } = JSON.parse(readFileSync(join(dir, name, 'controls.json'), 'utf8'))
  const keyboard = mcdu ? [{ ...mcdu, id: 'mcdu keys', write: mcdu.units }] : []
  return [...controls, ...keyboard].map((c) => ({ ...c, id: `${name} ${c.id}` }))
})
const works = (c: RawControl) => c.read !== undefined || c.write !== undefined || c.lights !== undefined
const ids = (list: RawControl[]) => list.map((c) => c.id)

test('every aircraft loads', () => {
  assert.deepEqual(problems, [])
  assert.ok(families.length > 0)
})

test('every drawn panel has a page', () => {
  for (const { name } of families) {
    // With "base" the pages and drawings are those of another folder.
    const { base, pages = [] } = JSON.parse(readFileSync(join(dir, name, 'aircraft.json'), 'utf8')) as {
      base?: string
      pages?: { board?: string }[]
    }
    if (base) continue
    const boards = join(dir, name, 'boards')
    const files = existsSync(boards) ? readdirSync(boards) : []
    assert.deepEqual(pages.flatMap(({ board }) => (board ? [`${board}.json`] : [])).sort(), files.sort(), name)
  }
})

test('an aircraft is recognised by its path alone, wherever it is installed', () => {
  for (const { key, example } of aircraft)
    for (const path of [example.path, example.path.toLowerCase(), `D:\\Community\\some-package\\${example.path}`])
      assert.deepEqual(matching('', path), [key], path)
})

test('other aircraft are not taken for one of ours, whatever their title says', () => {
  const others = [
    'Asobo_A320_NEO\\aircraft.cfg',
    'FlyByWire_A320_NEO\\aircraft.cfg',
    'FNX_32X\\presets\\fnx\\FNX_321_CFM_SL\\config\\aircraft.cfg',
    'microsoft-a330\\presets\\inibuilds\\a330-300\\config\\aircraft.cfg',
    'inibuilds-a380\\presets\\inibuilds\\a380-800_rr_basic\\config\\aircraft.cfg',
    'flybywire_a380x\\presets\\flybywire\\flybywire_a380_842\\config\\aircraft.cfg',
  ]
  for (const path of others)
    for (const { example } of aircraft)
      assert.deepEqual(matching(example.title, `SimObjects\\Airplanes\\${path}`), [], `${example.title} at ${path}`)
})

test('no control needs a command that cannot be sent from outside the simulator', () => {
  assert.deepEqual(found(/\bH:\w+|\(>?[ABHKL]:[^"]*/g), [])
  // The simulator offers an input event by its base name. These endings belong to its other names.
  assert.deepEqual(found(/\bB:[\w{}]+_(Set|Inc|Dec|Toggle|Push|Pull|Press|Release|On|Off)\b/g), [])
})

test('the files hold no link, no path of a computer and no words of a preset', () => {
  assert.deepEqual(found(/https?:|www\.|\b[a-z]:(\\|\/)|\/(users|home|tmp|private)\/|appdata|scratch|\.work\b/gi), [])
  // A source is a short code: only names of the simulator have spaces, and they are in capitals.
  const words = /\s\S*[a-z]|^hubhop:.*[\s:]/
  const sources = controls.flatMap((c) => c.sources ?? [])
  assert.deepEqual(
    sources.filter((s) => words.test(s)),
    [],
  )
})

test('what works names its source, what does not or may not work says why', () => {
  assert.deepEqual(ids(controls.filter((c) => works(c) && !c.sources?.length)), [])
  assert.deepEqual(ids(controls.filter((c) => (!works(c) || c.confidence === 'low') && !c.note)), [])
})

test('the guided check leaves alone what sounds risky, whatever ids an aircraft uses', () => {
  const risky =
    /\b(fire|evac)|\/ .*\b(l\/g|gear|park(ing)? br(ake|k)|chocks?|push ?back|eng(ine)?\b.*\bmaster|fuel control|cut ?off|thr(ust)? lever|throttles?|reversers?|idg|drive|jettison|ditching|rat|agent)\b/i
  const names = aircraft.flatMap(({ key, controls }) =>
    [...controls.values()]
      .filter((control) => ['move', 'press'].includes(kindOf(control)))
      .map(({ def }) => `${key} ${def.id}: ${def.panel} / ${def.label}`),
  )
  const touched = names.filter((name) => risky.test(name))
  assert.deepEqual(touched, [], 'say in the "risk" of such a control why the check must not touch it')
})

test('what can end a flight or cannot be undone is under a guard', () => {
  const dangerous =
    /^\S+ (eng\.(master|man_start)|fire\.\w*(_pb|agent)|elec\.idg|hyd\.rat_|emer\.man_on|press\.ditching|oxy\.mask|cargo\.\w*agent|fuel\.jettison|gear\.grav_ext|evac\.command)/
  const list = controls.filter((c) => dangerous.test(c.id) && c.write !== undefined)
  for (const name of ['a320', 'a340', 'a350'])
    assert.match(ids(list).join('\n'), new RegExp(`^${name} eng.master`, 'm'))
  assert.deepEqual(ids(list.filter((c) => !c.guard)), [])
})

test('only the Fenix has its MCDU text from the Fenix, and no other source is accepted', () => {
  const fenix = aircraft.filter((a) => a.mcduText !== undefined)
  assert.deepEqual(
    fenix.map((a) => [a.key, a.mcduText]),
    [['fenix-a320', 'fenix']],
  )
  const file = { family: 'A320', variants: [], pages: [], mcduText: 'other' as 'fenix' }
  assert.throws(() => buildFamily(file, { controls: [] }), /"mcduText" must be "fenix"/)
})

test('the Fenix is recognised by its own folders only', () => {
  for (const engine of ['CFM', 'CFM_SL', 'IAE', 'IAE_SL'])
    assert.deepEqual(matching('', `SimObjects\\Airplanes\\FNX_320_${engine}\\aircraft.cfg`), ['fenix-a320'], engine)
  for (const other of ['FNX_319_CFM', 'FNX_321_CFM', 'FNX_320_CFMX'])
    assert.deepEqual(matching('FenixA320 CFM SL', `SimObjects\\Airplanes\\${other}\\aircraft.cfg`), [], other)
})
