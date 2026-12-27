import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ControlDef, ControlState } from '../../src/shared/protocol.ts'
import { dense, mcdus, variety } from './aircraft.ts'
import { demo, openTablet, positionsOf, SIZES, useBrowser } from './harness.ts'

const views = {
  'demo-1': await demo('demo-1'),
  'demo-2': await demo('demo-2'),
  dense: dense(),
  variety: variety(),
  mcdus: mcdus(),
  'mcdus side by side': mcdus(true),
}

useBrowser()

/** Runs in the page. Says what is cut off, lies on top of something else or is too small for a finger. */
function faults(): string[] {
  const found: string[] = []
  type Box = { left: number; right: number; top: number; bottom: number }
  const inside = (a: Box, b: Box) =>
    a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1
  const overlap = (a: Box, b: Box) =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
  const box = (el: Element) => el.getBoundingClientRect()
  const visible = (el: Element) =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    // The cover of a guarded switch hides the switch.
    !el.closest('.guard:not([data-open]) .control')

  /** Every line of text with the space its letters take, which is less than the height of the line. */
  const lines = (root: Element) => {
    const all: { text: string; el: Element; at: Box }[] = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement
      const text = node.textContent?.trim()
      // The cell of a decimal point lies over its neighbours on purpose. The point itself does not.
      if (!el || !text || !visible(el) || el.matches('.point')) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const half = Number.parseFloat(getComputedStyle(el).fontSize) * 0.36
      // A long row of tabs scrolls sideways, details and messages up and down, so parts of them may be out of sight.
      const scrollers = [...document.querySelectorAll('.tabs, .log, .details, .overlay')].filter((s) => s.contains(el))
      for (const { left, right, top, bottom } of range.getClientRects()) {
        const middle = (top + bottom) / 2
        const at = { left, right, top: middle - half, bottom: middle + half }
        if (right - left > 1 && scrollers.every((s) => inside(at, box(s)))) all.push({ text, el, at })
      }
    }
    return all
  }

  for (const root of document.querySelectorAll('.page, .rail, .bar, .mock, .overlay, .details, .toasts')) {
    if (!visible(root)) continue
    const where = root.getAttribute('aria-label') ?? root.className
    if (root.scrollWidth > root.clientWidth) found.push(`${where}: wider than its place`)
    const texts = lines(root)
    for (const { text, el, at } of texts) {
      const around = el.closest('.key, .cap, .digits, .control, .glass, .panel, button') ?? root
      if (!inside(at, box(around))) found.push(`${where}: "${text}" sticks out of ${around.className || 'its button'}`)
      const size = Number.parseFloat(getComputedStyle(el).fontSize)
      // The real unit is small, so its page is, too.
      if (root.matches('.page') && size < (el.closest('.panel:has(.mcdu)') ? 11 : 14))
        found.push(`${where}: "${text}" is only ${size.toFixed(1)} px high`)
    }
    texts.forEach((a, i) => {
      for (const b of texts.slice(i + 1)) {
        if (a.el !== b.el && overlap(a.at, b.at)) found.push(`${where}: "${a.text}" and "${b.text}" overlap`)
      }
    })
    const controls = [...root.querySelectorAll('.control')]
    controls.forEach((control, i) => {
      const panel = control.closest('.panel')
      if (panel && !inside(box(control), box(panel))) found.push(`${where}: ${control.ariaLabel} leaves its panel`)
      for (const other of controls.slice(i + 1))
        if (overlap(box(control), box(other))) found.push(`${where}: ${control.ariaLabel} and ${other.ariaLabel}`)
    })
    for (const panel of root.querySelectorAll('.controls')) {
      const caps = [...panel.querySelectorAll('.cap')].map((el) => ({ at: box(el), name: el.parentElement?.ariaLabel }))
      caps.forEach((a, i) => {
        for (const b of caps.slice(i + 1))
          if (a.at.bottom > b.at.top && b.at.bottom > a.at.top && Math.abs(a.at.bottom - b.at.bottom) > 1)
            found.push(`${where}: the caps of ${a.name} and ${b.name} are not on one line`)
      })
    }
    for (const cover of root.querySelectorAll('.cover')) {
      const around = box(cover)
      const own = [...(cover.parentElement?.querySelectorAll('.control > *') ?? [])]
      for (const part of own.filter((el) => el.clientHeight > 0 && !el.contains(cover))) {
        const wrong = part.matches('.label, .word') ? overlap(box(part), around) : !inside(box(part), around)
        if (wrong) found.push(`${where}: ${cover.ariaLabel} and its ${part.className}`)
      }
    }
    for (const target of root.querySelectorAll('button, select, [role="slider"], [role="radio"]')) {
      const { width, height } = box(target)
      if (!(target.ariaLabel ?? target.textContent)?.trim()) found.push(`${where}: a ${target.className} has no name`)
      if (visible(target) && Math.min(width, height) < (target.closest('.mcdu') ? 43.9 : 47.9))
        found.push(`${where}: ${target.className} "${target.textContent}" is ${width | 0} × ${height | 0} px`)
    }
    // The halves of a knob are keys: above and below for a number, left and right for a position.
    for (const knob of root.querySelectorAll('.knob, .dial')) {
      const half = (knob.matches('.dial') ? box(knob).width : box(knob).height) / 2
      const name = knob.closest('.control')?.ariaLabel
      if (visible(knob) && half < 47.9) found.push(`${where}: half of the knob of ${name} is ${half | 0} px`)
    }
  }
  return found
}

/** Runs in the page. Where everything stands that a finger can aim at. */
function places() {
  return [...document.querySelectorAll('.page .control, .page .control :is(button, [role])')].map((el) => {
    const page = el.closest('.page') ?? el
    const from = page.getBoundingClientRect()
    const { x, y, width, height } = el.getBoundingClientRect()
    return {
      name: `${el.closest('[data-id]')?.getAttribute('data-id')} ${el.className}`,
      box: [x - from.x + page.scrollLeft, y - from.y + page.scrollTop, width, height],
    }
  })
}

for (const [device, size] of Object.entries(SIZES)) {
  test(`nothing is cut off or too small on ${device}, ${size.width} × ${size.height}`, async () => {
    const tablet = await openTablet(size)
    for (const [name, view] of Object.entries(views)) {
      await tablet.ready(view, positionsOf(view))
      assert.equal(await tablet.page.locator('.control').count(), view.controls.length, `${name} is shown completely`)
      await tablet.page.evaluate(() => document.fonts.ready)
      assert.deepEqual(await tablet.page.evaluate(faults), [], name)
      const tall = await tablet.page
        .locator('.page')
        .evaluateAll((pages) => pages.filter((el) => el.scrollHeight > el.clientHeight).map((el) => el.ariaLabel))
      // Smaller tablets may scroll up and down, but the text never gets smaller than that.
      if (size.height >= 768) assert.deepEqual(tall, [], `${name} fits without scrolling`)
    }
    await tablet.close()
  })

  // A lever that moves away under the finger would send a place that nobody aimed at.
  test(`nothing moves on ${device}, whatever is reported or asked for`, async () => {
    const tablet = await openTablet(size)
    const { page } = tablet
    for (const [name, view] of Object.entries(views)) {
      await tablet.ready(view, positionsOf(view))
      const before = await page.evaluate(places)
      const still = async (when: string) => {
        const now = await page.evaluate(places)
        const moved = now.filter(({ box }, i) => box.some((n, side) => Math.abs(n - (before[i]?.box[side] ?? 0)) > 1))
        assert.deepEqual(moved, [], `${name}, ${when}`)
      }
      const report = (state: (def: ControlDef) => ControlState) =>
        tablet.state(Object.fromEntries(view.controls.map((def) => [def.id, state(def)])))

      report(() => ({ value: null }))
      await still('nothing reported')
      for (let i = 0; i < 8; i++) {
        report(({ states, value = {}, lights }) => ({
          value: states?.[i % states.length] ?? (i % 2 ? (value.max ?? 1) : (value.min ?? 0)),
          ...(lights ? { lit: i % 2 ? lights : [] } : {}),
        }))
        await still(`position ${i}`)
      }
      for (const [key, end] of [
        ['ArrowUp', 'max'],
        ['ArrowDown', 'min'],
      ] as const) {
        report(({ states, value: { min = 0, max = 100, step = 1 } = {} }) => ({
          value: states?.[0] ?? (end === 'max' ? max - step : min + step),
        }))
        await page.evaluate((key) => {
          for (const el of document.querySelectorAll('.control [role="slider"]'))
            for (let i = 0; i < 25; i++) el.dispatchEvent(new KeyboardEvent('keydown', { key }))
        }, key)
        await still(`${end} asked for`)
      }
      await page.evaluate(() => {
        for (const el of document.querySelectorAll<HTMLElement>('.page button, .page [role="radio"]')) el.click()
      })
      await page.locator('.control[data-waiting]').first().waitFor({ state: 'attached' })
      await still('everything pressed and not answered')
    }
    await tablet.close()
  })
}

test('messages and details fit on every tablet, with the longest names there are', async () => {
  const simulator = 'Microsoft Flight Simulator 2024 (1.4.20.0), SimConnect 12.2'
  const detected = {
    title: 'A320neo V2 with a very long livery name of a virtual airline (D-AXYZ)',
    path: 'SimObjects\\Airplanes\\Some_Company_Aircraft_A320neo\\presets\\some-company\\config\\aircraft.cfg',
  }
  const aircraft = Array.from({ length: 9 }, (_, i) => ({ key: `aircraft-${i}`, name: `Airliner 9${i}0-1000 neo` }))
  for (const [device, size] of Object.entries(SIZES)) {
    const tablet = await openTablet(size)
    const { page } = tablet
    tablet.hello({ mode: 'mock', aircraft })
    tablet.status('AIRCRAFT_UNSUPPORTED', 'TouchDeck has no layout for this aircraft yet.', { simulator, detected })
    await page.locator('.overlay .choices button').nth(8).waitFor()
    assert.deepEqual(await page.evaluate(faults), [], `list of aircraft on ${device}`)

    const view = { ...views.variety, name: 'Airliner 980-1000 neo of a long name', manual: true }
    tablet.aircraft(view, positionsOf(view))
    tablet.status('AIRCRAFT_READY', 'Ready.', { simulator, detected })
    await page.locator('.aircraft[data-ready]').waitFor()
    await tablet.tap('[data-id="korry.dead"]')
    await tablet.tap('[data-id="korry.read"]')
    await page.locator('.toasts button').nth(1).waitFor()
    assert.deepEqual(await page.evaluate(faults), [], `messages on ${device}`)

    await page.locator('.aircraft').tap()
    const data = { path: detected.path, id: 'a'.repeat(64) }
    tablet.say({ type: 'log', entries: [{ t: 0, level: 'warn', area: 'simulator', msg: detected.path, data }] })
    await page.locator('.log li').waitFor()
    assert.deepEqual(await page.evaluate(faults), [], `details on ${device}`)
    await tablet.close()
  }
})
