import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { dense } from './aircraft.ts'
import { aircraftOf, control, demo, openTablet, positionsOf, SIZES, type Tablet, until, useBrowser } from './harness.ts'

const view = await demo()

useBrowser()

const open = async (aircraft = view) => {
  const tablet = await openTablet()
  await tablet.ready(aircraft, positionsOf(aircraft))
  return tablet
}
const section = (tablet: Tablet) => tablet.page.locator('.rail [aria-current]').innerText()
const title = (tablet: Tablet) => tablet.page.locator('.tabs [aria-current], .tabs h1').innerText()
/** The page that fills the pager once it stands still, or nothing while it moves. */
const onScreen = (tablet: Tablet) =>
  tablet.page.locator('.pager').evaluate((pager) => {
    const index = pager.scrollLeft / pager.clientWidth
    return Number.isInteger(index) ? pager.children[index]?.getAttribute('aria-label') : null
  })
/**
 * The finger rests before it lifts, so that the distance decides and not the speed, which is random on a busy computer.
 * More than half a page turns it, and a page that is too long does not roll on.
 */
const swipe = async (tablet: Tablet, from: { x: number; y: number }, dx: number, dy = 0) => {
  // A finger does not wait for the page. One that rests on a knob for too long turns it.
  const sent = [tablet.point('touchStart', from)]
  for (let i = 1; i <= 10; i++) {
    await setTimeout(10)
    sent.push(tablet.point('touchMove', { x: from.x + (dx * i) / 10, y: from.y + (dy * i) / 10 }))
  }
  await Promise.all(sent)
  await setTimeout(100)
  await tablet.point('touchEnd')
}
const arrives = async (tablet: Tablet, name: string) => {
  await until(async () => (await onScreen(tablet)) === name, `the page ${name}`)
  assert.equal(await title(tablet), name)
}
/** How far down the only page of an aircraft is. */
const scrolled = (tablet: Tablet) => tablet.page.locator('.page').evaluate((page) => page.scrollTop)
/** Resolves when a page comes to rest the next time. */
const comesToRest = (tablet: Tablet) =>
  tablet.page.evaluate(
    () => new Promise<void>((done) => document.addEventListener('scrollend', () => done(), { capture: true })),
  )
/** Waits until the last step of a page was 150 ms ago. Without news of the end, a finger only stops it for 100 ms. */
const rests = (tablet: Tablet) =>
  tablet.page.evaluate(
    () =>
      new Promise<void>((done) => {
        let timer = window.setTimeout(done, 150)
        const again = () => {
          window.clearTimeout(timer)
          timer = window.setTimeout(done, 150)
        }
        document.addEventListener('scroll', again, { capture: true })
      }),
  )

test('the rail goes to the first page of a section, and tabs stand for its pages', async () => {
  const tablet = await open()
  const rail = tablet.page.locator('.rail button')
  assert.deepEqual(await tablet.page.locator('.rail button:enabled').allInnerTexts(), ['OVHD', 'FCU', 'PED', 'MCDU'])
  assert.equal(await section(tablet), 'OVHD')
  assert.deepEqual(await tablet.page.locator('.tabs button').allInnerTexts(), ['Elec', 'Lights'])

  await tablet.page.getByRole('button', { name: 'Lights', exact: true }).tap()
  await arrives(tablet, 'Lights')
  await rail.filter({ hasText: 'PED' }).tap()
  await arrives(tablet, 'Pedestal')
  assert.equal(await section(tablet), 'PED')
  assert.equal(await tablet.page.locator('.tabs button').count(), 0, 'a single page needs no tabs')
  const grey = await tablet.at('.rail button:disabled >> nth=0')
  await tablet.page.touchscreen.tap(grey.x, grey.y)
  assert.equal(await title(tablet), 'Pedestal', 'this aircraft has no page for a grey section')
  await rail.filter({ hasText: 'OVHD' }).tap()
  await arrives(tablet, 'Elec')
  assert.deepEqual(tablet.sent, [])
  await tablet.close()
})

const titles = Array.from({ length: 12 }, (_, i) => `SYSTEMS ${i + 1}`)
const manyTabs = aircraftOf(
  titles.map((panel, i) => control(`c${i}`, { panel })),
  titles.map((title) => ({ section: 'overhead', title, panels: [title] })),
)

test('in a row of tabs that is too long, the open tab shows its neighbours', async () => {
  const tablet = await open(manyTabs)
  for (const title of titles) {
    await tablet.page.getByRole('button', { name: title, exact: true }).tap()
    await tablet.page.locator('.tabs [aria-current]').getByText(title, { exact: true }).waitFor()
    const hidden = await tablet.page.evaluate(() => {
      const row = document.querySelector('.tabs')?.getBoundingClientRect() ?? new DOMRect()
      const open = document.querySelector('.tabs [aria-current]')
      return [open?.previousElementSibling, open, open?.nextElementSibling].flatMap((tab) => {
        const { left, right } = tab?.getBoundingClientRect() ?? row
        // The last 32 pixels of the row fade out.
        return tab && (left < row.left - 1 || right > row.right - 31) ? [tab.textContent] : []
      })
    })
    assert.deepEqual(hidden, [], `${title} is open`)
  }
  await tablet.close()
})

test('arrows say on which side of a long row there are more tabs', async () => {
  const tablet = await open(manyTabs)
  const row = tablet.page.locator('.tabs')
  const arrows = (names: string) =>
    until(async () => {
      const all = await row.evaluate((el) => ['before', 'after'].filter((side) => el.hasAttribute(`data-${side}`)))
      return all.join(' and ') === names
    }, `an arrow ${names}`)
  await arrows('after')
  await row.evaluate((el) => el.scrollTo({ left: 100, behavior: 'instant' }))
  await arrows('before and after')
  await row.evaluate((el) => el.scrollTo({ left: el.scrollWidth, behavior: 'instant' }))
  await arrows('before')
  await tablet.close()
})

test('a swipe that starts on a pushbutton turns the page and operates nothing', async () => {
  const next = control('next', { section: 'pedestal' })
  const tablet = await open(aircraftOf([...dense().controls, next]))
  await swipe(tablet, await tablet.at('[data-id="p3.k5"] .cap'), -600)
  await arrives(tablet, 'pedestal')
  assert.deepEqual(tablet.commands(), [])
  await tablet.close()
})

test('a swipe past the last page of a section enters the next one, and back', async () => {
  const tablet = await open()
  await tablet.page.getByRole('button', { name: 'Lights', exact: true }).tap()
  await arrives(tablet, 'Lights')
  await swipe(tablet, await tablet.at('.pager', 0.9, 0.95), -600)
  await arrives(tablet, 'FCU')
  assert.equal(await section(tablet), 'FCU')
  await swipe(tablet, await tablet.at('.pager', 0.1, 0.95), 600)
  await arrives(tablet, 'Lights')
  assert.equal(await section(tablet), 'OVHD')
  assert.deepEqual(await tablet.page.locator('.tabs button').allInnerTexts(), ['Elec', 'Lights'])
  await tablet.close()
})

test('a finger that goes sideways on a dial, a knob or a lever neither turns the page nor operates it', async () => {
  const tablet = await open()
  for (const [button, name, part] of [
    ['.tabs button >> text=Lights', 'Lights', '[data-id="adirs.ir1"] .dial'],
    ['.rail button >> text=FCU', 'FCU', '[data-id="fcu.spd"] .knob'],
    ['.rail button >> text=PED', 'Pedestal', '[data-id="ped.flaps"] .slot'],
  ] as const) {
    await tablet.page.locator(button).tap()
    await arrives(tablet, name)
    await tablet.drag(await tablet.at(part), -400, 20)
    await tablet.page.waitForTimeout(300)
    await arrives(tablet, name)
  }
  assert.deepEqual(tablet.commands(), [])
  await tablet.close()
})

test('a tap counts at once, also while a swipe still rolls out, and the page it opens stays', async () => {
  const keys = (['overhead', 'fcu', 'pedestal'] as const).flatMap((section) =>
    Array.from({ length: 60 }, (_, i) => control(`${section}.${i}`, { section, type: 'button', ops: ['press'] })),
  )
  const tablet = await open(aircraftOf(keys))
  const pages = () => tablet.commands().map(({ id }) => id.split('.')[0])
  const rail = await tablet.at('.rail button >> text=OVHD')
  const middle = { x: (await tablet.at('.pager')).x, y: (await tablet.at('[data-id="overhead.20"] .cap')).y }
  const from = await tablet.at('.pager', 0.9, 0.95)
  const tap = ({ x, y }: { x: number; y: number }) => tablet.page.touchscreen.tap(x, y)

  await swipe(tablet, from, -600)
  await tap(middle)
  await arrives(tablet, 'fcu')
  await swipe(tablet, from, -600)
  await tap(rail)
  await tap(middle)
  // Longer than any swipe rolls.
  await setTimeout(1_000)
  await arrives(tablet, 'overhead')
  assert.deepEqual(pages(), ['fcu', 'overhead'])

  const fcu = await tablet.at('.rail button >> text=FCU')
  await tablet.point('touchStart', middle, 0)
  await tablet.point('touchStart', fcu, 1)
  await tablet.point('touchEnd', fcu, 1)
  await arrives(tablet, 'fcu')
  await tablet.point('touchEnd', middle, 0)
  await setTimeout(100)
  assert.equal(pages().length, 2, 'a finger that has rested on a key does not press it when its page is gone')
  await tablet.close()
})

test('every control answers one hand while the other one turns the page', async () => {
  const both = aircraftOf([
    control('key', { type: 'button', ops: ['press'] }),
    control('hold', { type: 'button', ops: ['press', 'release'] }),
    control('flaps', { type: 'lever', states: ['0', '1', '2', 'FULL'] }),
    control('knob', { type: 'rotary', value: { min: 0, max: 100, step: 5 } }),
    control('dial', { type: 'selector', states: ['A', 'B', 'C', 'D'] }),
    control('other', { section: 'fcu', type: 'button', ops: ['press'] }),
  ])
  const tablet = await openTablet()
  await tablet.ready(both, { ...positionsOf(both), flaps: { value: '0' }, knob: { value: 50 }, dial: { value: 'A' } })
  const from = await tablet.at('.pager', 0.8, 0.9)
  await tablet.point('touchStart', from, 0)
  for (let i = 1; i <= 5; i++) await tablet.point('touchMove', { x: from.x - 10 * i, y: from.y }, 0)
  await until(() => tablet.page.locator('.pager').evaluate((pager) => pager.scrollLeft > 0), 'the page to follow')
  for (const [id, part] of [
    ['key', '.cap'],
    ['hold', '.cap'],
    ['flaps', '.slot'],
    ['knob', '.knob'],
    ['dial', '.dial'],
  ]) {
    const at = await tablet.at(`[data-id="${id}"] ${part}`, 0.7, 0.9)
    await tablet.point('touchStart', at, 1)
    await tablet.point('touchEnd', at, 1)
    await until(() => tablet.commands().some((command) => command.id === id), `a command from ${id}`)
  }
  await until(() => tablet.commands().length >= 6)
  assert.deepEqual(tablet.commands(), [
    { id: 'key', op: 'press' },
    { id: 'hold', op: 'press' },
    { id: 'hold', op: 'release' },
    { id: 'flaps', op: 'set', value: 'FULL' },
    { id: 'knob', op: 'set', value: 45 },
    { id: 'dial', op: 'set', value: 'B' },
  ])
  await tablet.close()
})

/** An aircraft with a single page, too long for every tablet. */
const long = aircraftOf([
  control('key', { type: 'button', ops: ['press'] }),
  control('flaps', { type: 'lever', states: ['0', '1', '2', 'FULL'] }),
  ...Array.from({ length: 60 }, (_, i) =>
    control(`knob${i}`, { type: 'rotary', value: { min: 0, max: 100, step: 5 } }),
  ),
])

test('a finger on a row of tabs that still rolls only stops it', async () => {
  const tablet = await open(manyTabs)
  const at = await tablet.at('.tabs', 0.7)
  // The clock of the page stands still, so that a busy computer cannot bring the finger too late.
  await tablet.freeze()
  const rest = comesToRest(tablet)
  await tablet.drag(at, -200, 0, 3)
  const row = tablet.page.locator('.tabs')
  await until(async () => (await row.evaluate((el) => el.scrollLeft)) > 0, 'the tabs to roll')
  await tablet.page.touchscreen.tap(at.x, at.y)
  await rest
  assert.equal(await title(tablet), 'SYSTEMS 1')
  await tablet.close()
})

test('a finger on a long page that still rolls only stops it', async () => {
  for (const part of ['[data-id="key"] .cap', '[data-id="knob1"] .knob']) {
    const tablet = await open(long)
    const { x } = await tablet.at(part)
    const { y } = await tablet.at('.page', 0.5, 0.9)
    const page = tablet.page.locator('.page')
    /** A tap, and how many commands there are in all a moment later. */
    const tap = async (commands: number, when: string) => {
      await tablet.page.touchscreen.tap(x, y)
      await tablet.pass(200)
      await until(() => tablet.commands().length >= commands, `a command from ${part} ${when}`)
      assert.equal(tablet.commands().length, commands, `commands from ${part} ${when}`)
    }
    // So tall that the finger is on it wherever the page has rolled to.
    await tablet.page.locator(part).evaluate((el) => (el as HTMLElement).style.setProperty('height', '20000px'))
    await tablet.freeze()
    const rest = comesToRest(tablet)
    await tablet.drag({ x, y }, 0, -600, 3)
    await until(async () => (await scrolled(tablet)) > 0, 'the page to roll')
    await tap(0, 'while the page rolls')
    await rest

    const tells = (type: string) => page.evaluate((el, type) => el.dispatchEvent(new Event(type)), type)
    await tells('scroll')
    await tablet.pass(900)
    await tap(0, 'on a busy tablet, which hears nothing of its rolling page for most of a second')
    await tap(1, 'on a page that has not moved for more than a second')
    await tells('scroll')
    await tells('scrollend')
    await tap(1, 'from the finger that stops the page, if the browser tells the end first')
    await tells('scroll')
    await tells('scrollend')
    await tablet.pass(1)
    await tap(2, 'from the next finger')

    // An older Safari never tells the end.
    await tablet.page.evaluate(() => Reflect.deleteProperty(window, 'onscrollend'))
    await tells('scroll')
    await tablet.pass(90)
    await tap(2, 'right after a step in an older browser')
    await tap(3, 'a moment later')
    await tablet.close()
  }
})

test('a tap counts as soon as a long page stands still', async () => {
  const tablet = await open(aircraftOf([control('key', { type: 'button', ops: ['press'] })]))
  const { x } = await tablet.at('.cap')
  const { y } = await tablet.at('.page', 0.5, 0.9)
  await tablet.page.locator('.cap').evaluate((el) => (el as HTMLElement).style.setProperty('height', '3000px'))
  const taps = async (count: number, where: string, finger = 0) => {
    await tablet.point('touchStart', { x, y: y - 300 }, finger)
    await tablet.point('touchEnd', { x, y: y - 300 }, finger)
    await until(() => tablet.commands().length === count, `a command from a tap ${where}`)
  }

  const rest = comesToRest(tablet)
  await tablet.drag({ x, y }, 0, -150, 3)
  await rest
  await taps(1, 'on a page that has just rolled out')

  const before = await scrolled(tablet)
  await tablet.point('touchStart', { x, y })
  for (let i = 1; i <= 10; i++) await tablet.point('touchMove', { x, y: y - 15 * i })
  await until(async () => (await scrolled(tablet)) > before, 'the page to follow the finger')
  await rests(tablet)
  await taps(2, 'while the other hand holds the page', 1)
  await tablet.point('touchEnd')

  await tablet.drag({ x, y }, 0, -600, 3)
  const end = await tablet.page.locator('.page').evaluate((page) => page.scrollHeight - page.clientHeight)
  await until(async () => (await scrolled(tablet)) > end - 1, 'the end of the page')
  await rests(tablet)
  await taps(3, 'at the end of the page')
  await tablet.close()
})

test('a page that is too long scrolls under a finger on a knob or a lever, and a tap still operates them', async () => {
  const tablet = await openTablet(SIZES['Android 8"'])
  await tablet.ready(long, { ...positionsOf(long), flaps: { value: 'FULL' } })
  for (const part of ['[data-id="flaps"] .slot', '[data-id="knob1"] .knob']) {
    await swipe(tablet, await tablet.at(part), 0, -100)
    await until(async () => (await scrolled(tablet)) > 50, `scrolling from ${part}`)
    // Back with the finger too. After a jump by script Chrome can move the page once more, with the next tap.
    await swipe(tablet, await tablet.at(part), 0, 200)
    await until(async () => (await scrolled(tablet)) === 0, 'the page to come back')
    // For a moment after a page has moved, a finger only stops it.
    await rests(tablet)
  }
  assert.deepEqual(tablet.commands(), [], 'nothing was operated')
  await tablet.tap('[data-id="flaps"] .slot', 0.5, 0.05)
  await tablet.tap('[data-id="knob1"] .knob', 0.5, 0.1)
  await until(() => tablet.commands().length === 2)
  assert.deepEqual(
    tablet.commands().map(({ id, op, value }) => [id, op, value]),
    [
      ['flaps', 'set', '0'],
      ['knob1', 'set', 55],
    ],
  )
  await tablet.close()
})

test('a mouse holds a button and turns a selector, also on a page that scrolls', async () => {
  const view = aircraftOf([
    control('hold', { type: 'button', ops: ['press', 'release'] }),
    control('dial', { type: 'selector', states: ['A', 'B', 'C', 'D'] }),
    ...long.controls,
  ])
  const tablet = await openTablet()
  await tablet.ready(view, { ...positionsOf(view), dial: { value: 'D' } })
  const { mouse } = tablet.page
  for (const part of ['[data-id="hold"] .cap', '[data-id="dial"] .dial']) {
    const from = await tablet.at(part, 0.5, 0.05)
    const to = await tablet.at(part, 0.5, 0.95)
    await mouse.move(from.x, from.y)
    await mouse.down()
    await mouse.move(to.x, to.y)
    await mouse.up()
  }
  await until(() => tablet.commands().some(({ id }) => id === 'dial'))
  assert.deepEqual(tablet.commands(), [
    { id: 'hold', op: 'press' },
    { id: 'hold', op: 'release' },
    { id: 'dial', op: 'set', value: 'A' },
  ])
  await tablet.close()
})

test('the tablet comes back to its page when the browser loads it again', async () => {
  const tablet = await open()
  await tablet.page.locator('.tabs button', { hasText: 'Lights' }).tap()
  await arrives(tablet, 'Lights')
  await tablet.page.reload()
  await tablet.ready(view, positionsOf(view))
  await arrives(tablet, 'Lights')
  await tablet.close()
})

test('pages can be turned while nothing can be operated, and a turned tablet stays on its page', async () => {
  const tablet = await open()
  tablet.status('RECONNECTING', 'The link to the simulator broke. Trying again…')
  await tablet.page.getByText('Trying again').waitFor()
  await tablet.page.locator('.rail button', { hasText: 'PED' }).tap()
  await arrives(tablet, 'Pedestal')
  await tablet.page.setViewportSize({ width: 1366, height: 1024 })
  await arrives(tablet, 'Pedestal')
  await tablet.page.setViewportSize({ width: 960, height: 600 })
  await arrives(tablet, 'Pedestal')
  // Chrome also snaps back by itself, which would hide that the app does not.
  await tablet.page.locator('.pager').evaluate((el) => el.style.setProperty('scroll-snap-type', 'none'))
  await tablet.page.setViewportSize({ width: 1180, height: 820 })
  await arrives(tablet, 'Pedestal')
  await tablet.close()
})

test('a scroll event that comes late does not turn the page when the width has just changed', async () => {
  const tablet = await open()
  await tablet.page.locator('.rail button', { hasText: 'PED' }).tap()
  await arrives(tablet, 'Pedestal')
  await tablet.page.locator('.pager').evaluate((pager) => {
    pager.style.scrollSnapType = 'none'
    pager.style.width = `${pager.clientWidth * 1.5}px`
    pager.dispatchEvent(new Event('scroll'))
  })
  await tablet.page.waitForTimeout(300)
  await arrives(tablet, 'Pedestal')
  await tablet.close()
})

test('a new aircraft opens in the section that was on screen, or on the first page', async () => {
  const tablet = await open()
  await tablet.page.locator('.rail button', { hasText: 'PED' }).tap()
  await arrives(tablet, 'Pedestal')
  const other = await demo('demo-2')
  tablet.aircraft(other, positionsOf(other))
  await tablet.page.getByText('Demo Two', { exact: true }).waitFor()
  await arrives(tablet, 'Pedestal')
  const pages = other.pages.filter((page) => page.section !== 'pedestal')
  tablet.aircraft({ ...other, name: 'Demo Three', pages }, positionsOf(other))
  await tablet.page.getByText('Demo Three', { exact: true }).waitFor()
  await arrives(tablet, 'Elec')
  assert.equal(await section(tablet), 'OVHD')
  await tablet.close()
})
