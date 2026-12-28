import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { describeAircraft, loadAircraft } from '../../src/core/aircraft.ts'
import { checkGuide } from '../../src/core/guide.ts'
import {
  again,
  finish,
  type GuidePhase,
  type GuideStep,
  isAutomatic,
  markOf,
  type Progress,
  readProgress,
  reported,
  tap,
} from '../../src/shared/guide.ts'

const dir = join(import.meta.dirname, '../../config/aircraft')
const { aircraft, problems } = loadAircraft(dir)
const guided = aircraft.filter(({ guide }) => guide)

test('the A320neo and the Fenix A320 have a guide, and the tablet gets it', () => {
  assert.deepEqual(
    guided.map(({ key }) => key),
    ['a320neo', 'fenix-a320'],
  )
  for (const one of aircraft) assert.equal('guide' in describeAircraft(one, false), guided.includes(one), one.key)
})

// What the loader leaves out would be missing without a word on the tablet.
test('every control, position and page of the guide exists, and what it waits for can be read', () => {
  assert.deepEqual(
    problems.filter((problem) => JSON.stringify(problem).includes('guide.json')),
    [],
  )
})

for (const { key, guide, controls } of guided) {
  const phases = guide?.phases ?? []
  const steps = phases.flatMap((phase) =>
    phase.steps.map((step) => ({ phase, step, name: `${phase.title}: ${step.do}` })),
  )

  test(`${key}: every step has a name of its own, a reason and short sentences`, () => {
    assert.equal(new Set(phases.map(({ title }) => title)).size, phases.length)
    assert.equal(new Set(steps.map(({ name }) => name)).size, steps.length)
    for (const { step, name } of steps) {
      assert.ok(step.do && step.do.length <= 60, name)
      assert.ok(step.why && step.why.length <= 110, name)
      assert.ok((step.how ?? '').length <= 200, name)
      assert.ok((step.to ?? '').length <= 24, name)
    }
  })

  test(`${key}: every phase can get all its ticks`, () => {
    for (const phase of phases) {
      // A phase that wants two positions of one switch would open one step again with the other.
      const wanted = new Map<string, string[]>()
      for (const { id, is } of phase.steps.flatMap(({ controls = [] }) => controls)) {
        if (!is) continue
        const both = is.filter((position) => wanted.get(id)?.includes(position) ?? true)
        assert.ok(both.length, `${phase.title}: ${id} at ${is} and at ${wanted.get(id)}`)
        wanted.set(id, both)
      }
      const positionOf = (id: string) => wanted.get(id)?.[0] ?? null
      let progress: Progress = readProgress(null)
      for (const step of phase.steps) if (!isAutomatic(step)) progress = tap(progress, phase, step)
      for (const step of phase.steps)
        assert.equal(
          markOf(progress, phase, step, positionOf),
          isAutomatic(step) ? 'auto' : 'hand',
          `${phase.title}: ${step.do}`,
        )
    }
  })

  test(`${key}: TouchDeck can move every switch that the guide waits for`, () => {
    for (const { step, name } of steps)
      for (const { id, is } of step.controls ?? [])
        if (is) assert.ok(controls.get(id)?.def.ops.length || step.how, `${name}: ${id}`)
  })
}

test('a step of the Fenix waits for all that the A320neo step waits for, or it is ticked by hand', () => {
  const [neo, fenix] = guided.map(({ guide }) => guide?.phases.flatMap(({ steps }) => steps) ?? [])
  const waits = (step?: GuideStep) => step?.controls?.filter(({ is }) => is) ?? []
  assert.equal(neo?.length, fenix?.length)
  neo?.forEach((step, i) => {
    const found = waits(fenix?.[i])
    if (found.length) assert.deepEqual(found, waits(step), step.do)
  })
})

test('a wrong control or page is left out and reported, and the step stays', () => {
  const [a320] = guided
  assert.ok(a320)
  const controls = [{ id: 'brk.park', is: ['ON'] }, { id: 'brk.pork' }, { id: 'brk.park', is: ['UP'] }]
  const more = { id: 'eng.thr1', is: ['IDLE'] }
  const { guide, mistakes, unread } = checkGuide(
    {
      credit: 'Nobody.',
      phases: [{ title: 'T', steps: [{ do: 'D', why: 'W.', controls: [...controls, more], panel: 'overhead/Attic' }] }],
    },
    a320.pages,
    (id) => a320.controls.get(id)?.def,
  )
  assert.deepEqual(guide.phases[0]?.steps, [{ do: 'D', why: 'W.', controls: [{ id: 'brk.park' }, { id: 'eng.thr1' }] }])
  assert.deepEqual(mistakes, [
    'phase "T", step "D": unknown control "brk.pork"',
    'phase "T", step "D": "brk.park" has no position "UP"',
    'phase "T", step "D": unknown page "overhead/Attic"',
  ])
  assert.deepEqual(unread, ['phase "T", step "D": "eng.thr1" cannot be read'])
})

test('an aircraft with a mistake in its guide can still be flown', (t) => {
  const copy = mkdtempSync(join(tmpdir(), 'touchdeck-guide-'))
  t.after(() => rmSync(copy, { recursive: true }))
  cpSync(join(dir, 'a320'), join(copy, 'a320'), { recursive: true })
  const load = (text: string) => {
    writeFileSync(join(copy, 'a320/guide.json'), text)
    const { aircraft, problems } = loadAircraft(copy)
    assert.equal(aircraft.length, 1)
    return { guide: aircraft[0]?.guide, said: JSON.stringify(problems) }
  }
  const step = { do: 'D', why: 'W.', controls: [{ id: 'brk.pork' }] }
  const { guide, said } = load(JSON.stringify({ credit: 'Nobody.', phases: [{ title: 'T', steps: [step] }] }))
  assert.deepEqual(guide?.phases[0]?.steps, [{ do: 'D', why: 'W.' }])
  assert.match(said, /guide\.json.*brk\.pork|brk\.pork.*guide\.json/)
  for (const text of ['{"credit', '{}', '[]', 'null']) {
    const { guide, said } = load(text)
    assert.equal(guide, undefined, text)
    assert.match(said, /guide\.json/, text)
  }
})

const both = {
  do: 'Two pumps',
  why: 'W.',
  controls: [
    { id: 'one', is: ['ON', 'AUTO'] },
    { id: 'two', is: ['ON'] },
  ],
}
const look = { do: 'Look', why: 'W.', controls: [{ id: 'one' }] }
const PHASE: GuidePhase = { title: 'Pumps', steps: [both, look] }
const at = (one: string | null, two: string | null) => (id: string) => (id === 'one' ? one : two)
const marks = (progress: Progress, positionOf: ReturnType<typeof at>) =>
  PHASE.steps.map((step) => markOf(progress, PHASE, step, positionOf))

test('a step is done only when the simulator reports every one of its positions', () => {
  assert.equal(reported(both, at('AUTO', 'ON')), true)
  assert.equal(reported(both, at('ON', 'OFF')), false)
  // No data is not the same as a wrong position.
  assert.equal(reported(both, at('ON', null)), null)
  assert.equal(reported(look, at('ON', 'ON')), null)
  assert.deepEqual([both, look].map(isAutomatic), [true, false])
})

test('a tick of the aircraft goes when the switch goes back, a tick or a skip of the user stays', () => {
  let progress = readProgress(null)
  assert.deepEqual(marks(progress, at('ON', 'ON')), ['auto', undefined])
  assert.deepEqual(marks(progress, at('ON', 'OFF')), [undefined, undefined])
  for (const step of PHASE.steps) progress = tap(progress, PHASE, step)
  assert.deepEqual(marks(progress, at('ON', 'OFF')), ['skip', 'hand'])
  // The aircraft knows better.
  assert.deepEqual(marks(progress, at('ON', 'ON')), ['auto', 'hand'])
  for (const step of PHASE.steps) progress = tap(progress, PHASE, step)
  assert.deepEqual(marks(progress, at('ON', 'OFF')), [undefined, undefined])
})

test('a finished phase keeps its ticks until the user does it again', () => {
  let progress = finish(tap(readProgress(null), PHASE, look), PHASE, at('ON', 'ON'))
  assert.deepEqual(progress.finished, ['Pumps'])
  assert.deepEqual(finish(progress, PHASE, at('ON', 'ON')).finished, ['Pumps'])
  assert.deepEqual(marks(progress, at('OFF', 'OFF')), ['auto', 'hand'])
  progress = again(progress, PHASE)
  assert.deepEqual(progress, readProgress(null))
  assert.deepEqual(marks(progress, at('OFF', 'OFF')), [undefined, undefined])
})

test('what a tablet kept is read again, and what cannot be read starts a new flight', () => {
  const progress = { ...tap(readProgress(null), PHASE, look), phase: 'Pumps' }
  assert.deepEqual(readProgress(JSON.stringify(progress)), progress)
  for (const text of [null, '', 'null', '{"phase"']) assert.deepEqual(readProgress(text).finished, [], String(text))
})
