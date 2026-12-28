import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeAircraft, loadAircraft } from '../../src/core/aircraft.ts'
import { idsOf, placeOn } from '../../src/shared/board.ts'
import type { AircraftView, ControlDef } from '../../src/shared/protocol.ts'
import { openTablet, positionsOf, until, useBrowser } from './harness.ts'

/** The families whose pages are finished. The pages of the others are still as the converter made them. */
const FINISHED = ['A320']
const SIZES = [
  { width: 1024, height: 768 },
  { width: 1180, height: 820 },
  { width: 1280, height: 800 },
]
const MIN_TEXT = 16
const MIN_TARGET = 44
/** The drawn panels have as many words as the real ones, so they may be as small as this. */
const MIN_PRINT = 11

/** Longer than the answers of TouchDeck. */
const REFUSED = {
  error: 'NO_RESPONSE',
  message: 'The simulator did not answer within 2 seconds. Look at the switch in the cockpit, and then try again.',
} as const

const { aircraft, problems } = await loadAircraft('config/aircraft')
const finished = aircraft.filter(({ family }) => FINISHED.includes(family))

useBrowser()

/** Runs in the page. Every page is laid out all the time, so one look is enough. */
function faults({ text, target, print }: { text: number; target: number; print: number }): string[] {
  const found: string[] = []
  for (const page of document.querySelectorAll<HTMLElement>('.page')) {
    const say = (what: string) => found.push(`${page.ariaLabel}: ${what}`)
    const drawn = page.querySelector('.board')
    const size = Number.parseFloat(getComputedStyle(page).fontSize)
    if (page.scrollHeight > page.clientHeight + 1) say(`${page.scrollHeight - page.clientHeight} px too high`)
    if (page.scrollWidth > page.clientWidth + 1) say(`${page.scrollWidth - page.clientWidth} px too wide`)
    if (!drawn && size < text) say(`the text is ${size.toFixed(1)} px high`)
    for (const el of drawn?.querySelectorAll('text, .op') ?? []) {
      const { a = 1, b = 0 } = el instanceof SVGGraphicsElement ? (el.getScreenCTM() ?? {}) : {}
      const px = Number.parseFloat(getComputedStyle(el).fontSize) * Math.hypot(a, b)
      if (px < print - 0.05) say(`${el.textContent} is ${px.toFixed(1)} px high`)
    }
    for (const el of page.querySelectorAll('button, [role="slider"], [role="radio"], .hit')) {
      // The positions of a drawn knob are for screen readers. A finger turns the knob itself.
      if (!el.checkVisibility() || getComputedStyle(el).pointerEvents === 'none') continue
      const { width, height } = el.getBoundingClientRect()
      if (Math.min(width, height) < target - 0.5)
        say(`${el.ariaLabel ?? el.textContent} is ${width.toFixed()} x ${height.toFixed()} px`)
    }
  }
  return found
}

test('the light of the ground spoilers is on when they are armed, and a tap arms and disarms them', async () => {
  const one = finished.find(({ key }) => key === 'a320neo')
  assert(one)
  const id = 'fctl.spoilers_arm'
  const tablet = await openTablet()
  tablet.onCommand = ({ n }) => tablet.answer(n, id)
  await tablet.ready(describeAircraft(one, false), {})
  for (const [now, next] of [
    ['ARMED', 'DISARMED'],
    ['DISARMED', 'ARMED'],
  ] as const) {
    tablet.state({ [id]: { value: now } })
    await tablet.page.locator(`[data-id="${id}"]${now === 'ARMED' ? '[data-on]' : ':not([data-on])'}`).waitFor()
    await tablet.control(id).evaluate((el) => (el as HTMLElement).click())
    await until(() => tablet.commands().at(-1)?.value === next, `a command for ${next}`)
  }
  await tablet.close()
})

test('the aircraft files can be read, and the finished ones are among them', () => {
  assert.deepEqual(problems, [])
  assert(finished.length > 0)
})

for (const one of finished) {
  const view: AircraftView = describeAircraft(one, false)

  test(`${view.name}: every page fits without scrolling, with large text and room for a finger`, async () => {
    await Promise.all(
      SIZES.map(async (size) => {
        const tablet = await openTablet(size)
        await tablet.ready(view, positionsOf(view))
        assert.equal(await tablet.page.locator('.page').count(), view.pages.length + (view.guide ? 1 : 0))
        const found = await tablet.page.evaluate(faults, { text: MIN_TEXT, target: MIN_TARGET, print: MIN_PRINT })
        assert.deepEqual(found, [], `${size.width} x ${size.height}`)
        await tablet.close()
      }),
    )
  })

  test(`${view.name}: no two controls in a panel have the same name`, () => {
    const seen = new Set<string>()
    const twice = view.controls.filter(({ section, panel, label }) => {
      const name = `${section}, ${panel}: ${label}`
      return seen.has(name) || !seen.add(name)
    })
    assert.deepEqual(
      twice.map(({ id, panel, label }) => `${panel}: ${label} (${id})`),
      [],
    )
  })

  test(`${view.name}: every control is on one page, and every page shows something`, () => {
    const places = view.pages.flatMap(({ section, panels = [] }) => panels.map((panel) => `${section}, ${panel}`))
    assert.deepEqual([...new Set(places)], places, 'a panel is on two pages')
    const drawn = placeOn(view.pages.flatMap(({ board }) => board ?? []))
    const left = view.controls.filter(({ id, ops }) => !drawn(id, ops.length > 0))
    const place = ({ section, panel }: ControlDef) => `${section}, ${panel}`
    for (const panel of places)
      assert(
        left.some((def) => place(def) === panel),
        `nothing is in ${panel}`,
      )
    const lost = left.filter((def) => !places.includes(place(def)))
    assert.deepEqual(lost, [])
  })
}

test('what has a guard takes no finger before the guard is open, wherever it stands', async () => {
  const one = finished.find(({ key }) => key === 'a320neo')
  assert(one)
  const view = describeAircraft(one, false)
  const guarded = view.controls.filter(({ guard, ops }) => guard && ops.length).map(({ id }) => id)
  const tablet = await openTablet()
  await tablet.ready(view, positionsOf(view))
  const places = tablet.page.locator('[data-id]:not([data-look="window"], [data-look="light"])')
  const found = await places.evaluateAll((all) =>
    all.map((el) => [el.getAttribute('data-id') ?? '', !!el.closest('[inert]')] as const),
  )
  const open = found.filter(([id, closed]) => guarded.includes(id) && !closed)
  assert.deepEqual(open, [])
  // One tap must not cut an engine or empty a fire bottle, although the panel draws no cover there.
  for (const id of ['eng.master1', 'eng.master2', 'fire.eng1_agent1', 'fire.eng2_agent2', 'fire.apu_agent'])
    assert(
      found.some(([each, closed]) => each === id && closed),
      `${id} has a guard`,
    )
  await tablet.close()
})

test('a message covers no control and leaves the buttons in the bar free', async () => {
  const [one] = finished
  assert(one)
  const view = describeAircraft(one, false)
  const [first] = view.pages
  const ids = first?.board && idsOf(first.board)
  const key = view.controls.find(
    (c) =>
      c.section === first?.section && (ids ?? first.panels)?.includes(ids ? c.id : c.panel) && c.ops.length && !c.guard,
  )
  assert(key)
  for (const size of [...SIZES, { width: 960, height: 600 }]) {
    const tablet = await openTablet(size)
    await tablet.ready(view, positionsOf(view))
    tablet.onCommand = ({ n, id }) => tablet.answer(n, id, REFUSED)
    await tablet.tap(`.page [data-id="${key.id}"]`)
    const message = tablet.page.locator('.toasts button')
    await message.waitFor()
    assert(await message.evaluate((el) => el.scrollHeight <= el.clientHeight), 'all of the text is visible')
    const covered = await tablet.page.evaluate(() => {
      const message = document.querySelector('.toasts button')?.getBoundingClientRect() ?? new DOMRect()
      return [...document.querySelectorAll('.pager, .rail, .bar > button')].flatMap((el) => {
        const { left, right, top, bottom } = el.getBoundingClientRect()
        const width = Math.min(right, message.right) - Math.max(left, message.left)
        const height = Math.min(bottom, message.bottom) - Math.max(top, message.top)
        return width > 1 && height > 1 ? [`${el.className} by ${width.toFixed()} x ${height.toFixed()} px`] : []
      })
    })
    assert.deepEqual(covered, [], `${size.width} x ${size.height}`)
    await tablet.close()
  }
})
