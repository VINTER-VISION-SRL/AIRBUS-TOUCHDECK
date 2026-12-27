import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkBoard } from '../../src/core/board.ts'
import type { Board } from '../../src/shared/board.ts'
import type { ControlDef } from '../../src/shared/protocol.ts'
import { aircraftOf, control, openTablet, SIZES, type Tablet, until, useBrowser } from './harness.ts'

useBrowser()

/** A made-up panel. At 1024 x 768 one mm of it is a little less than 5 px. */
const board: Board = {
  size: [200, 140],
  plates: [{ at: [0, 0, 200, 140] }, { at: [10, 6, 100, 16], colour: 'black' }],
  texts: [
    { at: [150, 8], text: 'SPD', when: ['spd_mach', 'SPD'] },
    { at: [170, 8], text: 'MACH', when: ['spd_mach', 'MACH'] },
    { at: [28, 43], text: '100' },
    { at: [52, 43], text: '1000' },
  ],
  controls: [
    { id: 'alt', at: [35, 14], size: [34, 11], look: 'window', digits: 5 },
    { id: 'vs', at: [85, 14], size: [34, 11], look: 'window', digits: 5 },
    { id: 'alt', at: [40, 64], size: [30, 30], look: 'fcu', ring: 'step' },
    { id: 'ap', at: [80, 50], size: [14, 14], look: 'key', text: 'AP1', bars: 'green' },
    { id: 'warn', at: [105, 50], size: [16, 14], look: 'korry', legends: [['MASTER\nWARN', 'red']] },
    { id: 'mode', at: [140, 55], size: [20, 20], look: 'knob', angles: { A: -60, B: -20, C: 20, D: 60 }, names: false },
    { id: 'agent', at: [175, 50], size: [14, 14], look: 'key', text: 'AGENT', guard: 'red' },
    { id: 'master', at: [175, 82], size: [10, 16], look: 'toggle', states: ['ON', 'OFF'] },
    { id: 'nav', at: [30, 115], size: [16, 10], look: 'toggle', across: true, states: ['1', 'OFF', '2'] },
    { id: 'wiper', at: [55, 115], size: [10, 16], look: 'toggle', states: ['OFF', 'SLOW', 'FAST'] },
    { id: 'spd_mach', at: [80, 115], size: [12, 12], look: 'key', round: true, state: 'MACH', led: true },
    { id: 'side', at: [105, 115], size: [12, 12], look: 'key', text: 'L', state: 'LEFT', led: true },
    { id: 'side', at: [125, 115], size: [12, 12], look: 'key', text: 'R', state: 'RIGHT', led: true },
    { id: 'vol', at: [150, 115], size: [16, 16], look: 'dial', push: 'vol_on' },
    { id: 'lost', at: [180, 115], size: [12, 12], look: 'key', text: 'LOST' },
    { id: 'khz', at: [60, 92], size: [20, 20], look: 'dial', ring: 'mhz' },
    { id: 'pitch', at: [85, 85], size: [10, 24], look: 'wheel' },
    { id: 'flaps', at: [105, 85], size: [6, 24], look: 'lever', handle: [12, 6], stops: { 0: -10, 1: -4, FULL: 10 } },
    { id: 'thrust', at: [125, 85], size: [6, 24], look: 'lever', handle: [12, 6], stops: { 0: 10, 100: -10 } },
    { id: 'fuel', at: [145, 85], size: [6, 20], look: 'lever', handle: [12, 10], stops: { ON: -6, OFF: 6 } },
    { id: 'up', at: [161, 85], size: [10, 10], look: 'toggle', pair: 'down' },
  ],
}
const feet = { unit: 'ft', min: 0, max: 49_000, step: 100, stepFrom: { id: 'step', at: { 100: 100, 1000: 1000 } } }
const controls: ControlDef[] = [
  control('alt', { type: 'rotary', ops: ['set', 'push', 'pull'], value: feet, lights: ['DASHES', 'DOT'] }),
  control('step', { type: 'selector', states: ['100', '1000'] }),
  control('vs', { type: 'display', ops: [], capability: 'READ', value: { unit: 'ft/min', min: -6000, max: 6000 } }),
  control('ap', { ops: ['press'], lights: ['ON'] }),
  control('warn', { ops: ['press'], lights: ['MASTER WARN'] }),
  control('mode', { type: 'selector', states: ['A', 'B', 'C', 'D'] }),
  control('agent', { ops: ['press'], guard: true, capability: 'WRITE' }),
  control('master', { type: 'toggle', states: ['OFF', 'ON'], guard: true }),
  control('nav', { type: 'toggle', states: ['1', 'OFF', '2'] }),
  // The data names the positions from the bottom to the top, and the panel draws them from the top to the bottom.
  control('wiper', { type: 'toggle', states: ['FAST', 'SLOW', 'OFF'] }),
  control('spd_mach', { type: 'toggle', states: ['SPD', 'MACH'], ops: ['press'] }),
  control('side', { type: 'selector', states: ['LEFT', 'RIGHT'] }),
  control('vol', { type: 'rotary', value: { unit: '%', min: 0, max: 100, step: 5 } }),
  control('vol_on', { ops: ['press'], states: ['OFF', 'ON'] }),
  control('khz', { type: 'rotary', ops: ['inc', 'dec'], capability: 'WRITE' }),
  control('mhz', { type: 'rotary', ops: ['inc', 'dec'], capability: 'WRITE' }),
  control('pitch', { type: 'rotary', value: { min: -100, max: 100 } }),
  control('flaps', { type: 'lever', states: ['0', '1', 'FULL'] }),
  control('thrust', { type: 'lever', value: { unit: '%', min: 0, max: 100 } }),
  control('fuel', { type: 'toggle', states: ['OFF', 'ON'], guard: true }),
  control('up', { type: 'button', ops: ['press', 'release'], capability: 'WRITE' }),
  control('down', { type: 'button', ops: ['press', 'release'], capability: 'WRITE' }),
]
const view = aircraftOf(controls, [{ section: 'fcu', title: 'Board', board }])

const part = (id: string, look: string, more = '') => `.board [data-id="${id}"][data-look="${look}"]${more}`
const open = async (values: Parameters<Tablet['ready']>[1] = {}, size?: { width: number; height: number }) => {
  const tablet = await openTablet(size)
  await tablet.ready(view, values)
  tablet.onCommand = ({ n, id }) => tablet.answer(n, id)
  return tablet
}
/** Waits for one more command and returns it in short. */
const next = async (tablet: Tablet, act: () => Promise<unknown>) => {
  const before = tablet.commands().length
  await act()
  await until(() => tablet.commands().length > before, 'a command')
  const { id, op, value, count } = tablet.commands()[before] ?? {}
  return [id, op, value ?? count]
}
const text = (tablet: Tablet, id: string) => tablet.page.locator(part(id, 'window', ' .figures')).textContent()

test('the made-up panel keeps the rules for panels', () => {
  const { controls: parts = [], ...rest } = board
  const known = { ...rest, controls: parts.filter(({ id }) => id !== 'lost') }
  const raw = controls.map(
    ({ id, states }) => [id, states ? { states: Object.fromEntries(states.map((name, i) => [name, i])) } : {}] as const,
  )
  assert.deepEqual(checkBoard(known, new Map(raw)).mistakes, [])
})

test('a panel keeps its shape, fills the page and has its parts where the file says', async () => {
  for (const size of Object.values(SIZES)) {
    const tablet = await open({}, size)
    const box = (selector: string) =>
      tablet.page
        .locator(selector)
        .first()
        .evaluate((el) => {
          const { x, y, width, height } = el.getBoundingClientRect()
          return { x, y, width, height }
        })
    const page = await box('.page')
    const area = await box('.board')
    const mm = area.width / 200
    assert(Math.abs(area.height / 140 - mm) < 0.01, 'one mm is as high as it is wide')
    assert(Math.abs(Math.min(page.width - area.width, page.height - area.height)) < 1, 'it fills the page')
    assert(area.x >= page.x - 1 && area.y >= page.y - 1)
    for (const [id, look, x, y, width] of [
      ['ap', 'key', 80, 50, 14],
      ['alt', 'window', 35, 14, 34],
      ['mode', 'knob', 140, 55, 20],
    ] as const) {
      const shape = await box(`${part(id, look, ' svg')} :is(.dark, .glass)`)
      assert(Math.abs(shape.x + shape.width / 2 - area.x - x * mm) < 1, `${id}: ${shape.x}`)
      assert(Math.abs(shape.y + shape.height / 2 - area.y - y * mm) < 1, `${id}: ${shape.y}`)
      assert(Math.abs(shape.width - width * mm) < 1, `${id}: ${shape.width} px wide`)
    }
    await tablet.close()
  }
})

test('the altitude knob has five places: a click down, a click up, PUSH, PULL, and the ring around it', async () => {
  const tablet = await open({ alt: { value: 12_000 }, step: { value: '100' } })
  const knob = part('alt', 'fcu')
  assert.deepEqual(await next(tablet, () => tablet.tap(knob, 0.9)), ['alt', 'set', 12_100])
  tablet.state({ alt: 12_100 })
  await until(async () => (await text(tablet, 'alt')) === '12100', 'the new altitude')
  assert.deepEqual(await next(tablet, () => tablet.tap(knob, 0.1)), ['alt', 'set', 12_000])
  assert.deepEqual(await next(tablet, () => tablet.tap(knob, 0.5, 0.2)), ['alt', 'push', undefined])
  assert.deepEqual(await next(tablet, () => tablet.tap(knob, 0.5, 0.8)), ['alt', 'pull', undefined])
  const ring = part('step', 'ring')
  assert.deepEqual(await next(tablet, () => tablet.tap(ring, 0.75)), ['step', 'set', '1000'])
  tablet.state({ alt: 12_000, step: '1000' })
  await until(async () => (await text(tablet, 'alt')) === '12000', 'the altitude before')
  assert.deepEqual(await next(tablet, () => tablet.tap(knob, 0.9)), ['alt', 'set', 13_000])
  assert.deepEqual(await next(tablet, () => tablet.tap(ring, 0.25)), ['step', 'set', '100'])
  await tablet.close()
})

test('a drag turns the knob, also from its middle, and the window shows what is asked for as not reached', async () => {
  const tablet = await open({ alt: { value: 12_000 }, step: { value: '100' } })
  await tablet.freeze()
  await tablet.drag(await tablet.at(part('alt', 'fcu')), 0, -3 * 14 - 2)
  await tablet.page.clock.resume()
  await until(() => tablet.commands().at(-1)?.value === 12_300, 'three clicks')
  assert(tablet.commands().every(({ op }) => op === 'set'))
  const window = tablet.page.locator(part('alt', 'window'))
  assert.equal(await text(tablet, 'alt'), '12300')
  assert.equal(await window.getAttribute('data-asked'), '')
  tablet.state({ alt: 12_300 })
  await until(async () => (await window.getAttribute('data-asked')) === null, 'the altitude is reached')
  await tablet.close()
})

test('a window has leading zeros, a sign, dashes and the dot, and dashes while nothing is known', async () => {
  const tablet = await open()
  assert.equal(await text(tablet, 'alt'), '-----')
  tablet.state({ alt: { value: 500, lit: ['DOT'] }, vs: { value: -1200 } })
  await until(async () => (await text(tablet, 'alt')) === '00500', 'the altitude')
  assert.equal(await text(tablet, 'vs'), '−1200')
  assert(await tablet.page.locator(part('alt', 'window', ' .lamp')).isVisible())
  tablet.state({ alt: { value: 500, lit: ['DASHES'] }, vs: { value: 700 } })
  await until(async () => (await text(tablet, 'alt')) === '-----', 'dashes')
  assert.equal(await text(tablet, 'vs'), '+0700')
  assert(!(await tablet.page.locator(part('alt', 'window', ' .lamp')).isVisible()))
  await tablet.close()
})

test('a text for one position of a switch shows only then', async () => {
  const tablet = await open()
  const shown = () =>
    tablet.page
      .locator('.board > svg text')
      .filter({ hasText: /^(SPD|MACH)$/ })
      .evaluateAll((all) =>
        all.filter((el) => getComputedStyle(el).visibility === 'visible').map((el) => el.textContent),
      )
  assert.deepEqual(await shown(), ['SPD', 'MACH'], 'both while nothing is known')
  tablet.state({ spd_mach: 'MACH' })
  await until(async () => (await shown()).join() === 'MACH', 'only MACH')
  await tablet.close()
})

test('lights come only from the simulator, and what it does not tell has a mark', async () => {
  const tablet = await open()
  const legend = tablet.page.locator(part('warn', 'korry', ' .legend'))
  const strip = () =>
    tablet.page
      .locator(part('ap', 'key', ' .strip'))
      .first()
      .evaluate((el) => getComputedStyle(el).fill)
  const marked = (id: string, look: string) => tablet.page.locator(part(id, look, ' .unknown')).isVisible()
  const dark = await strip()
  assert.equal(await legend.getAttribute('data-lit'), null)
  assert(await marked('warn', 'korry'))
  assert(await marked('mode', 'knob'))
  assert(await marked('agent', 'key'), 'the simulator never tells about this one')
  await next(tablet, () => tablet.tap(part('ap', 'key')))
  assert.equal(await strip(), dark, 'a tap lights nothing')
  tablet.state({ warn: { value: null, lit: ['MASTER WARN'] }, ap: { value: null, lit: ['ON'] }, mode: 'B' })
  await until(async () => (await legend.getAttribute('data-lit')) === '', 'the red light')
  assert.notEqual(await strip(), dark)
  assert(!(await marked('warn', 'korry')))
  assert(!(await marked('mode', 'knob')))
  await tablet.close()
})

test('a selector steps to the side of the tap, or goes where the finger points', async () => {
  const tablet = await open({ mode: { value: 'B' } })
  const knob = part('mode', 'knob')
  assert.deepEqual(await next(tablet, () => tablet.tap(knob, 0.8)), ['mode', 'set', 'C'])
  assert.deepEqual(await next(tablet, () => tablet.tap(knob, 0.2)), ['mode', 'set', 'B'])
  const angle = () => tablet.page.locator(knob).evaluate((el) => getComputedStyle(el).getPropertyValue('--angle'))
  assert.equal(await angle(), '-20deg', 'it moves only when the simulator says so')
  tablet.state({ mode: 'D' })
  await until(async () => (await angle()) === '60deg', 'the last position')
  await tablet.close()
})

test('a toggle moves toward the tap, in the order of the panel', async () => {
  const tablet = await open({ nav: { value: 'OFF' }, wiper: { value: 'SLOW' } })
  assert.deepEqual(await next(tablet, () => tablet.tap(part('nav', 'toggle'), 0.9)), ['nav', 'set', '2'])
  assert.deepEqual(await next(tablet, () => tablet.tap(part('nav', 'toggle'), 0.1)), ['nav', 'set', 'OFF'])
  assert.deepEqual(await next(tablet, () => tablet.tap(part('wiper', 'toggle'), 0.5, 0.1)), ['wiper', 'set', 'OFF'])
  assert.deepEqual(await next(tablet, () => tablet.tap(part('wiper', 'toggle'), 0.5, 0.9)), ['wiper', 'set', 'SLOW'])
  await tablet.close()
})

test('a toggle with an unknown position goes to the one under the finger', async () => {
  const tablet = await open()
  assert.deepEqual(await next(tablet, () => tablet.tap(part('nav', 'toggle'), 0.5)), ['nav', 'set', 'OFF'])
  assert.deepEqual(await next(tablet, () => tablet.tap(part('wiper', 'toggle'), 0.5, 0.9)), ['wiper', 'set', 'FAST'])
  await tablet.close()
})

test('two keys of one selector: each asks for its own position and lights when it is reached', async () => {
  const tablet = await open({ side: { value: 'LEFT' } })
  const [left, right] = [
    tablet.page.getByRole('button', { name: 'SIDE, LEFT' }),
    tablet.page.getByRole('button', { name: 'SIDE, RIGHT' }),
  ]
  assert.equal(await left.getAttribute('data-on'), '')
  assert.deepEqual(await next(tablet, () => right.tap()), ['side', 'set', 'RIGHT'])
  assert.equal(await right.getAttribute('data-on'), null)
  tablet.state({ side: 'RIGHT' })
  await until(async () => (await right.getAttribute('data-on')) === '', 'the right key')
  assert.equal(await left.getAttribute('data-on'), null)
  assert.equal(await right.getAttribute('aria-pressed'), 'true')
  await tablet.close()
})

test('the light of a key can belong to one of two positions, and a tap still goes back and forth', async () => {
  const tablet = await open({ spd_mach: { value: 'SPD' } })
  const key = part('spd_mach', 'key')
  assert.equal(await tablet.page.locator(`${key}[data-on]`).count(), 0)
  assert.deepEqual(await next(tablet, () => tablet.tap(key)), ['spd_mach', 'press', undefined])
  tablet.state({ spd_mach: { value: 'MACH' } })
  await tablet.page.locator(`${key}[data-on]`).waitFor()
  assert.deepEqual(await next(tablet, () => tablet.tap(key)), ['spd_mach', 'press', undefined])
  await tablet.close()
})

test('a small knob operates the control in its middle with a tap, and turns with a drag', async () => {
  const tablet = await open({ vol: { value: 50 } })
  assert.deepEqual(await next(tablet, () => tablet.tap(part('vol', 'dial'))), ['vol_on', 'press', undefined])
  await tablet.freeze()
  await tablet.drag(await tablet.at(part('vol', 'dial')), 0, -2 * 14 - 2)
  await tablet.page.clock.resume()
  await until(() => tablet.commands().at(-1)?.value === 60, 'two clicks')
  await tablet.close()
})

test('a lever goes where the finger lets go, and passing a detent sends nothing', async () => {
  const tablet = await open({ flaps: { value: '0' }, thrust: { value: 25 } })
  const head = (id: string) =>
    tablet.page.locator(part(id, 'lever')).evaluate((el) => Number((el as HTMLElement).style.getPropertyValue('--at')))
  // The stops of the panel count, also when they are not evenly spaced.
  assert.deepEqual([await head('flaps'), await head('thrust')], [-10, 5])
  const flaps = part('flaps', 'lever', ' [role="slider"]')
  const { height } = (await tablet.page.locator(flaps).boundingBox()) ?? { height: 0 }
  const down = async () => tablet.drag(await tablet.at(flaps, 0.5, 0.1), 0, 0.8 * height, 8)
  assert.deepEqual(await next(tablet, down), ['flaps', 'set', 'FULL'])
  assert.equal(tablet.commands().length, 1)
  tablet.state({ flaps: { value: 'FULL' } })
  await until(async () => (await head('flaps')) === 10, 'the head at FULL')
  assert.deepEqual(await next(tablet, () => tablet.tap(flaps, 0.5, 0.36)), ['flaps', 'set', '1'])
  const thrust = part('thrust', 'lever', ' [role="slider"]')
  assert.deepEqual(await next(tablet, () => tablet.tap(thrust, 0.5, 0.02)), ['thrust', 'set', 100])
  assert.deepEqual(await next(tablet, () => tablet.tap(thrust, 0.5, 0.98)), ['thrust', 'set', 0])
  await tablet.close()
})

test('a double knob turns its outer part above and its inner part below', async () => {
  const tablet = await open()
  const outer = part('mhz', 'dial', ' [role="slider"]')
  const inner = part('khz', 'dial', ' [role="slider"]')
  assert.deepEqual(await next(tablet, () => tablet.tap(outer, 0.2, 0.5)), ['mhz', 'dec', 1])
  assert.deepEqual(await next(tablet, () => tablet.tap(inner, 0.8, 0.5)), ['khz', 'inc', 1])
  await tablet.close()
})

test('a switch that springs back holds one control above and the other one below', async () => {
  const tablet = await open()
  for (const [id, look] of [
    ['up', 'toggle'],
    ['down', 'push'],
  ] as const) {
    const before = tablet.commands().length
    await tablet.tap(part(id, look), 0.5, 0.5)
    await until(() => tablet.commands().length === before + 2, 'press and release')
    assert.deepEqual(
      tablet
        .commands()
        .slice(before)
        .map(({ id, op }) => [id, op]),
      [
        [id, 'press'],
        [id, 'release'],
      ],
    )
  }
  await tablet.close()
})

test('a trim wheel rolls forward for nose down', async () => {
  const tablet = await open({ pitch: { value: 0 } })
  const wheel = part('pitch', 'wheel', ' [role="slider"]')
  assert.deepEqual(await next(tablet, () => tablet.tap(wheel, 0.5, 0.2)), ['pitch', 'set', -1])
  tablet.state({ pitch: { value: -1 } })
  assert.deepEqual(await next(tablet, () => tablet.tap(wheel, 0.5, 0.8)), ['pitch', 'set', 0])
  tablet.state({ pitch: { value: 0 } })
  const [, , value] = await next(tablet, async () => tablet.drag(await tablet.at(wheel, 0.5, 0.5), 0, -30, 3))
  assert(Number(value) < 0, `${value} after rolling forward`)
  await tablet.close()
})

test('a guard has to be opened first, also when the panel draws no cover', async () => {
  const tablet = await open({ master: { value: 'ON' }, fuel: { value: 'ON' } })
  for (const [id, look, sent] of [
    ['agent', 'key', ['press', undefined]],
    ['master', 'toggle', ['set', 'OFF']],
    ['fuel', 'lever', ['set', 'OFF']],
  ] as const) {
    const guard = `.board .guard:has(${part(id, look).replace('.board ', '')})`
    const before = tablet.commands().length
    await tablet.tap(guard, 0.5, 0.8)
    await until(async () => (await tablet.page.locator(guard).getAttribute('data-open')) === '', 'the open guard')
    assert.equal(tablet.commands().length, before)
    const control = tablet.page.locator(part(id, look))
    await until(() => control.evaluate((el) => !(el as HTMLElement).inert), 'the time of a double tap')
    assert.deepEqual(await next(tablet, () => tablet.tap(guard, 0.5, 0.8)), [id, ...sent])
  }
  await tablet.close()
})

test('every part can be used with a keyboard and has a name', async () => {
  const tablet = await open({ alt: { value: 12_000 }, mode: { value: 'B' }, step: { value: '100' } })
  const { page } = tablet
  await page.getByRole('slider', { name: 'ALT', exact: true }).focus()
  assert.deepEqual(await next(tablet, () => page.keyboard.press('ArrowUp')), ['alt', 'set', 12_100])
  await page.getByRole('radiogroup', { name: 'MODE' }).getByRole('radio', { checked: true }).focus()
  assert.deepEqual(await next(tablet, () => page.keyboard.press('ArrowRight')), ['mode', 'set', 'C'])
  await page.getByRole('radiogroup', { name: 'STEP' }).getByRole('radio', { name: '1000' }).focus()
  assert.deepEqual(await next(tablet, () => page.keyboard.press('Space')), ['step', 'set', '1000'])
  await page.getByRole('button', { name: /^WARN/ }).focus()
  assert.deepEqual(await next(tablet, () => page.keyboard.press('Enter')), ['warn', 'press', undefined])
  await tablet.close()
})

test('a list has what no board has, and what a board only shows although it can be operated', async () => {
  const size: [number, number] = [20, 20]
  const all = [
    control('key'),
    control('lamp', { type: 'display', ops: [], capability: 'READ' }),
    control('freq'),
    control('other'),
    control('done', { panel: 'DONE' }),
  ]
  const small: Board = {
    size: [100, 100],
    controls: [
      { id: 'key', at: [20, 20], size, look: 'key' },
      { id: 'done', at: [80, 80], size, look: 'key' },
      { id: 'lamp', at: [50, 20], size, look: 'light' },
      { id: 'freq', at: [80, 20], size, look: 'window' },
    ],
  }
  const pages = [
    { section: 'overhead' as const, title: 'Board', board: small },
    { section: 'overhead' as const, title: 'List', panels: ['PANEL'] },
    { section: 'overhead' as const, title: 'Empty', panels: ['DONE'] },
  ]
  const tablet = await openTablet()
  await tablet.ready(aircraftOf(all, pages))
  const ids = (el: Element[]) => el.map((each) => (each as HTMLElement).dataset.id)
  const listed = await tablet.page.locator('.page:not(:has(.board)) [data-id]').evaluateAll(ids)
  assert.deepEqual(listed, ['freq', 'other'])
  assert.equal(await tablet.page.locator('.page').count(), 2, 'a list with nothing in it is no page')
  await tablet.close()
})

test('a control that the server left out is drawn, but nothing happens there', async () => {
  const tablet = await open()
  const under = await tablet.page.locator('.board > svg text', { hasText: 'LOST' }).evaluate((el) => {
    const { x, y } = el.getBoundingClientRect()
    return document.elementFromPoint(x, y)?.className
  })
  assert.equal(under, 'board')
  await tablet.close()
})
