/** The first phase of the flight guide, from the finger on the tablet to the simulated aircraft and back. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Locator } from 'playwright-core'
import { isAutomatic } from '../../src/shared/guide.ts'
import { until, useBrowser } from '../ui/harness.ts'
import { aircraft, type Control, openTablet, startServer, startSimulator, type Tablet } from './harness.ts'

useBrowser()

/** Puts a control of the card in this position, as a person does. */
async function put(tablet: Tablet, el: Locator, { def }: Control, position: string) {
  const { id, states = [], type, guard } = def
  // A long page takes no tap while it rolls.
  await el.evaluate(async (el) => {
    el.scrollIntoView({ block: 'center' })
    await new Promise((done) => setTimeout(done, 300))
  })
  const { page } = tablet
  if (guard)
    await tablet.tap(page.locator('.card:visible .guard', { has: page.locator(`[data-id="${id}"]`) }).locator('.cover'))
  if (type === 'selector') return tablet.tap(el.getByRole('radio', { name: position, exact: true }))
  if (type === 'lever') return tablet.tap(el.locator('.slot'), 0.5, (states.indexOf(position) + 0.5) / states.length)
  return tablet.tap(el.locator('.bat'))
}

test('A320neo: the guide leads through its first phase, and the aircraft gives the ticks', async (t) => {
  const a320 = aircraft.find(({ key }) => key === 'a320neo')
  const [phase, second] = a320?.guide?.phases ?? []
  assert.ok(a320 && phase && second)
  const simulator = await startSimulator(t)
  simulator.load(a320.key)
  const wanted = phase.steps.flatMap(({ controls = [] }) => controls.flatMap(({ id, is }) => (is ? [{ id, is }] : [])))
  const controlOf = (id: string) => a320.controls.get(id) as Control
  const isRight = ({ id, is }: (typeof wanted)[number]) => is.includes(String(controlOf(id).state(simulator.get).value))
  // Whoever flew last left everything in a wrong position.
  for (const { id, is } of wanted)
    simulator.move(id, controlOf(id).def.states?.find((state) => !is.includes(state)) ?? '')
  assert.ok(!wanted.some(isRight))

  const tablet = await openTablet(t, await startServer(t, simulator))
  const { page } = tablet
  await tablet.says('READY')
  await page.getByRole('button', { name: /^GUIDE/ }).tap()
  const card = page.locator('.card:visible')
  const marks = () => page.locator('.step').evaluateAll((all) => all.map((el) => el.getAttribute('data-mark')))
  const done: string[] = []
  for (const step of phase.steps) {
    await card.getByRole('heading', { name: step.do }).waitFor()
    // The guide itself has moved nothing.
    for (const one of step.controls ?? []) {
      if (!one.is) continue
      assert.ok(!isRight({ ...one, is: one.is }), one.id)
      assert.deepEqual(await marks(), [...done, ...phase.steps.slice(done.length).map(() => null)])
      await put(tablet, card.locator(`[data-id="${one.id}"]`), controlOf(one.id), one.is[0] ?? '')
      await until(() => isRight({ ...one, is: one.is ?? [] }), `${one.id} at ${one.is}`)
    }
    if (!isAutomatic(step)) await card.getByRole('button', { name: 'Done' }).tap()
    done.push(isAutomatic(step) ? 'auto' : 'hand')
    await until(async () => (await marks())[done.length - 1] === done.at(-1), `the tick of "${step.do}"`)
  }

  const next = page.getByRole('button', { name: `Next: ${second.title}` })
  assert.equal(await next.textContent(), `Next: ${second.title}`)
  await next.tap()
  await card.getByRole('heading', { name: second.steps[0]?.do ?? '' }).waitFor()
  const phases = page.getByLabel('Phase of the flight').locator('option')
  assert.deepEqual((await phases.allTextContents()).slice(0, 2), [`✓ 1. ${phase.title}`, `2. ${second.title}`])
})
