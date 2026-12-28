import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeAircraft, loadAircraft } from '../../src/core/aircraft.ts'
import type { Guide } from '../../src/shared/guide.ts'
import type { AircraftView } from '../../src/shared/protocol.ts'
import { aircraftOf, control, openTablet, positionsOf, until, useBrowser } from './harness.ts'

const GUIDE: Guide = {
  credit: 'The order of the steps is from a test.',
  phases: [
    {
      title: 'Start',
      steps: [
        { do: 'Switch the battery on', to: 'ON', why: 'It feeds the aircraft.', controls: [{ id: 'bat', is: ['ON'] }] },
        { do: 'Look outside', why: 'Somebody may stand there.', how: 'Use the window.' },
        { do: 'Set the pump to auto', to: 'AUTO', why: 'It works alone.', controls: [{ id: 'pump', is: ['AUTO'] }] },
      ],
    },
    {
      title: 'Stop',
      steps: [
        { do: 'Set the brake', to: 'ON', why: 'It holds the aircraft.', controls: [{ id: 'brake', is: ['ON'] }] },
        { do: 'Switch the battery off', to: 'OFF', why: 'It is empty.', controls: [{ id: 'bat', is: ['OFF'] }] },
      ],
    },
  ],
}
const VIEW: AircraftView = {
  ...aircraftOf([
    control('bat', { type: 'toggle', states: ['OFF', 'ON'] }),
    control('pump', { type: 'toggle', states: ['OFF', 'AUTO'] }),
    control('brake', { type: 'toggle', states: ['OFF', 'ON'], section: 'pedestal' }),
  ]),
  guide: GUIDE,
}
const OFF = { bat: 'OFF', pump: 'OFF', brake: 'OFF' }
const { aircraft } = loadAircraft('config/aircraft')
const a320 = aircraft.find(({ guide }) => guide)
assert.ok(a320)
const REAL = describeAircraft(a320, false)

useBrowser()

type Values = Parameters<Awaited<ReturnType<typeof openTablet>>['ready']>[1]

async function openGuide(values: Values = OFF, size?: { width: number; height: number }, view = VIEW) {
  const tablet = await openTablet(size)
  const { page } = tablet
  const tab = page.getByRole('button', { name: /^GUIDE/ })
  const card = page.locator('.card:visible')
  await tablet.ready(view, values)
  await tab.tap()
  await card.waitFor()
  return {
    ...tablet,
    tab,
    card,
    /** Who ticked each step of the phase. */
    marks: () => page.locator('.step').evaluateAll((all) => all.map((el) => el.getAttribute('data-mark') ?? '')),
    title: () => card.locator('h2').textContent(),
    said: () => card.locator('.said').textContent(),
    count: () => page.locator('.count').textContent(),
    button: (name: string | RegExp) => page.locator('.guide').getByRole('button', { name }),
    phase: () => page.getByLabel('Phase of the flight').locator('option:checked').textContent(),
    phases: () => page.getByLabel('Phase of the flight').locator('option').allTextContents(),
  }
}

/** The page shows a report a moment after it came. */
const comes = async <T>(what: () => Promise<T>, wanted: T) => {
  await until(async () => JSON.stringify(await what()) === JSON.stringify(wanted), JSON.stringify(wanted)).catch(
    () => {},
  )
  assert.deepEqual(await what(), wanted)
}

test('only the report of the simulator ticks a switch, and it opens again when the switch goes back', async () => {
  const tablet = await openGuide()
  assert.equal(await tablet.title(), 'Switch the battery on')
  await tablet.card.locator('[data-id="bat"] .bat').tap()
  await until(() => tablet.commands().length === 1, 'the command')
  assert.deepEqual(tablet.commands()[0]?.id, 'bat')
  assert.deepEqual(await tablet.marks(), ['', '', ''])
  tablet.state({ bat: 'ON' })
  await comes(tablet.marks, ['auto', '', ''])
  await comes(tablet.title, 'Look outside')
  tablet.state({ bat: 'OFF' })
  await comes(tablet.marks, ['', '', ''])
  // The user reads this card, so it stays.
  assert.equal(await tablet.title(), 'Look outside')
  assert.equal(await tablet.count(), '0 of 3 done')
  await tablet.close()
})

test('the tick shows for a moment, and then the next open step comes', async () => {
  const tablet = await openGuide()
  await tablet.freeze()
  tablet.state({ bat: 'ON', pump: 'AUTO' })
  await comes(tablet.marks, ['auto', '', 'auto'])
  await tablet.pass(700)
  assert.equal(await tablet.title(), 'Switch the battery on')
  assert.equal(await tablet.said(), 'Done. The aircraft reports it.')
  await tablet.pass(200)
  assert.equal(await tablet.title(), 'Look outside')
  await tablet.button('Done').tap()
  await tablet.pass(1_000)
  // Nothing is open any more.
  assert.equal(await tablet.title(), 'Look outside')
  assert.equal(await tablet.count(), '3 of 3 done')
  assert.deepEqual(tablet.commands(), [])
  await tablet.close()
})

test('a finished step that the user opens stays open', async () => {
  const tablet = await openGuide({ ...OFF, bat: 'ON' })
  assert.equal(await tablet.title(), 'Look outside')
  await tablet.page.locator('.step').first().tap()
  assert.equal(await tablet.title(), 'Switch the battery on')
  await tablet.freeze()
  tablet.state({ bat: 'ON', pump: 'AUTO' })
  await comes(tablet.marks, ['auto', '', 'auto'])
  await tablet.pass(2_000)
  assert.equal(await tablet.title(), 'Switch the battery on')
  await tablet.close()
})

test('without data a step stays open and says so, and it can be skipped', async () => {
  const tablet = await openGuide({ ...OFF, bat: null })
  assert.match((await tablet.said()) ?? '', /^TouchDeck cannot see this switch now\./)
  assert.deepEqual(await tablet.marks(), ['', '', ''])
  await tablet.button('Skip').tap()
  await comes(tablet.title, 'Look outside')
  await tablet.button('Done').tap()
  await comes(tablet.title, 'Set the pump to auto')
  tablet.state({ pump: 'AUTO' })
  await comes(tablet.marks, ['skip', 'hand', 'auto'])
  assert.equal(await tablet.count(), '2 of 3 done, 1 skipped')
  // Colour alone would not tell them apart.
  const looks = await tablet.page.locator('.step').evaluateAll((all) =>
    all.map((el) => {
      const { backgroundColor, borderStyle } = getComputedStyle(el.querySelector('.tick') as Element)
      return `${backgroundColor} ${borderStyle} ${el.querySelector('.who')?.textContent}`
    }),
  )
  assert.equal(new Set(looks).size, 3, looks.join('\n'))
  // The next tap takes a skip back.
  await tablet.page.locator('.step').first().tap()
  await tablet.button('Undo').tap()
  await comes(tablet.marks, ['', 'hand', 'auto'])
  await tablet.close()
})

test('the next phase is always possible, and a finished phase keeps its ticks', async () => {
  const tablet = await openGuide({ ...OFF, bat: 'ON' })
  const next = tablet.button(/^Next: Stop/)
  assert.match((await next.textContent()) ?? '', /2 steps still open$/)
  assert.equal(await next.getAttribute('data-ready'), null)
  await tablet.button('Done').tap()
  tablet.state({ pump: 'AUTO' })
  await comes(() => next.textContent(), 'Next: Stop')
  assert.notEqual(await next.getAttribute('data-ready'), null)
  await next.tap()
  assert.equal(await tablet.title(), 'Set the brake')
  assert.deepEqual(await tablet.phases(), ['✓ 1. Start', '2. Stop'])
  tablet.state({ bat: 'OFF', pump: 'OFF' })
  await comes(tablet.marks, ['', 'auto'])
  await tablet.button('Previous phase').tap()
  await comes(tablet.marks, ['auto', 'hand', 'auto'])
  await tablet.button('Do this phase again').tap()
  await comes(tablet.marks, ['', '', ''])
  assert.deepEqual(await tablet.phases(), ['1. Start', '2. Stop'])
  await tablet.close()
})

test('"Show me where" turns to the panel and marks the control, and presses nothing', async () => {
  const tablet = await openGuide()
  await tablet.page.getByLabel('Phase of the flight').selectOption({ label: '2. Stop' })
  await tablet.freeze()
  await tablet.button('Show me where').tap()
  await tablet.pass(1_000)
  const marked = tablet.page.locator('[data-where]')
  assert.equal(await marked.count(), 1)
  assert.equal(await marked.getAttribute('data-id'), 'brake')
  const { x, right, outline } = await marked.evaluate((el) => {
    const { x, right } = el.getBoundingClientRect()
    return { x, right, outline: Number.parseFloat(getComputedStyle(el).outlineWidth) }
  })
  assert.ok(x >= 0 && right <= (tablet.page.viewportSize()?.width ?? 0), `${x} to ${right}`)
  assert.ok(outline >= 3, `${outline} px`)
  assert.equal(await tablet.tab.getAttribute('aria-current'), null)
  await tablet.pass(6_000)
  assert.equal(await marked.count(), 0)
  assert.deepEqual(tablet.commands(), [])
  await tablet.close()
})

test('the phase and the ticks survive a reload, until the user starts over', async () => {
  const tablet = await openGuide({ ...OFF, bat: 'ON' })
  await tablet.button('Done').tap()
  await tablet.button(/^Next: Stop/).tap()
  await tablet.button('Skip').tap()
  await comes(tablet.marks, ['skip', ''])
  await tablet.page.reload()
  await tablet.connected()
  await tablet.ready(VIEW, OFF)
  await tablet.tab.tap()
  await comes(tablet.marks, ['skip', 'auto'])
  assert.deepEqual(await tablet.phases(), ['✓ 1. Start', '2. Stop'])
  await tablet.button('Previous phase').tap()
  await comes(tablet.marks, ['auto', 'hand', ''])
  await tablet.button('Start over').tap()
  // One tap could be a mistake.
  assert.deepEqual(await tablet.marks(), ['auto', 'hand', ''])
  await tablet.button('Clear all ticks? Tap again').tap()
  await comes(tablet.marks, ['', '', ''])
  assert.deepEqual(await tablet.phases(), ['1. Start', '2. Stop'])
  await tablet.close()
})

test('a finger rolls the page up and down, and turns it only sideways', async () => {
  const tablet = await openGuide(positionsOf(REAL), { width: 390, height: 844 }, REAL)
  const place = () =>
    tablet.page.evaluate(() => ({
      top: document.querySelector('.guide')?.scrollTop ?? 0,
      left: document.querySelector('.pager')?.scrollLeft ?? 0,
    }))
  const { left } = await place()
  await tablet.drag(await tablet.at('.card:not([hidden]) p:not([class])', 0.1), 280, 0)
  await until(async () => (await place()).left <= left - 390, 'the page before')
  await tablet.tab.tap()
  await until(async () => (await place()).left === left, 'the guide')
  await tablet.drag(await tablet.at('.card:not([hidden]) p:not([class])'), 0, -200)
  await until(async () => (await place()).top > 100, 'the page to roll')
  assert.equal((await place()).left, left)
  assert.deepEqual(tablet.commands(), [])
  await tablet.close()
})

/** Runs in the page: what is cut off, too small to read or too small for a finger on the open card and around it. */
function faults(): string[] {
  const page = document.querySelector<HTMLElement>('.guide')
  if (!page) return ['no page']
  const found = page.scrollWidth > page.clientWidth ? [`${page.scrollWidth - page.clientWidth} px too wide`] : []
  const edge = page.getBoundingClientRect()
  for (const el of page.querySelectorAll<HTMLElement>('*')) {
    if (!el.checkVisibility()) continue
    const name = `${el.tagName}.${el.getAttribute('class')} "${(el.ariaLabel ?? el.textContent ?? '').slice(0, 30)}"`
    const { left, right, width, height } = el.getBoundingClientRect()
    if (left < edge.left - 1 || right > edge.right + 1) found.push(`${name} goes from ${left} to ${right}`)
    if (el.matches('button, select, [role="slider"], [role="radio"]') && getComputedStyle(el).pointerEvents !== 'none')
      if (Math.min(width, height) < 43.5) found.push(`${name} is ${width.toFixed()} x ${height.toFixed()} px`)
    const words = [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())
    if (words && Number.parseFloat(getComputedStyle(el).fontSize) < 14) found.push(`${name} is too small to read`)
    if (words && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline')
      found.push(`${name} needs ${el.scrollWidth} px and has ${el.clientWidth}`)
  }
  return found
}

for (const size of [
  { width: 1180, height: 820 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
])
  test(`A320neo: nothing of the guide is cut off on ${size.width} x ${size.height}`, async () => {
    const tablet = await openGuide(positionsOf(REAL), size, REAL)
    const found = new Set<string>()
    let steps = 0
    for (const [n, phase] of (REAL.guide?.phases ?? []).entries()) {
      assert.equal(await tablet.phase(), `${n + 1}. ${phase.title}`)
      for (const i of phase.steps.keys()) {
        await tablet.page
          .locator('.step')
          .nth(i)
          .evaluate((el) => (el as HTMLElement).click())
        for (const fault of await tablet.page.evaluate(faults)) found.add(`${phase.title} ${i + 1}: ${fault}`)
        steps++
      }
      const next = tablet.page.getByRole('button', { name: 'Next phase' })
      if (await next.isEnabled()) await next.evaluate((el) => (el as HTMLElement).click())
    }
    assert.ok(steps > 100, `${steps} steps`)
    assert.deepEqual([...found].slice(0, 12), [], `${found.size} faults`)
    await tablet.close()
  })
