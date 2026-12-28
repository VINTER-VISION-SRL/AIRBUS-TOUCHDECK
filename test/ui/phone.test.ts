import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeAircraft, loadAircraft } from '../../src/core/aircraft.ts'
import { openTablet, positionsOf, type Tablet, until, useBrowser } from './harness.ts'

/** What Safari shows of an iPhone, upright and on its side. */
const PHONES = [
  { width: 393, height: 660 },
  { width: 375, height: 667 },
  { width: 852, height: 340 },
]

const { aircraft } = await loadAircraft('config/aircraft')
const found = aircraft.find(({ key }) => key === 'a320neo')
assert(found)
const view = describeAircraft(found, false)

useBrowser()

const open = async (size: { width: number; height: number }) => {
  const tablet = await openTablet(size)
  await tablet.ready(view, positionsOf(view))
  tablet.onCommand = ({ n, id }) => tablet.answer(n, id)
  return tablet
}

/**
 * Runs in the page. Scrolls to each control of the page on screen as a finger can, that is only where something scrolls,
 * and returns what still cannot be seen in full.
 */
function unreachable(): string[] {
  const pager = document.querySelector('.pager') as HTMLElement
  const page = pager.children[Math.round(pager.scrollLeft / pager.clientWidth)] as HTMLElement
  const found: string[] = []
  const say = (what: string) => found.push(`${page.ariaLabel}: ${what}`)
  const root = document.scrollingElement as Element
  if (root.scrollWidth > innerWidth) say(`the document is ${root.scrollWidth} px wide`)
  for (const el of [
    ...document.querySelectorAll('.rail button, .tabs > *, .aircraft, .night'),
    ...page.querySelectorAll('.zoom'),
  ]) {
    if (!el.checkVisibility()) continue
    const nav = el.closest('.tabs')
    if (nav) el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const { left, right, top, bottom, width, height } = el.getBoundingClientRect()
    const name = el.textContent || el.ariaLabel
    if (left < -0.5 || right > innerWidth + 0.5 || top < 0 || bottom > innerHeight + 0.5) say(`${name} is off screen`)
    if (el.matches('button') && Math.min(width, height) < 43.5) say(`${name} is ${width} x ${height} px`)
  }
  const controls = page.querySelectorAll<HTMLElement>('button, select, .hit, .readout, .board [data-id]')
  for (const el of controls) {
    if (!el.checkVisibility() || el.matches('.name[role="radio"]:not(.arc *, .switch *)')) continue
    for (let box = el.parentElement; box && box !== pager; box = box.parentElement) {
      const style = getComputedStyle(box)
      const scrolls = [style.overflowX, style.overflowY].map((how) => how === 'auto' || how === 'scroll')
      const inner = el.getBoundingClientRect()
      const outer = box.getBoundingClientRect()
      if (scrolls[0]) box.scrollLeft += Math.min(inner.left - outer.left, Math.max(0, inner.right - outer.right))
      if (scrolls[1]) box.scrollTop += Math.min(inner.top - outer.top, Math.max(0, inner.bottom - outer.bottom))
    }
    const { left, right, top, bottom, width, height } = el.getBoundingClientRect()
    const box = (el.closest('.pan') ?? page) as HTMLElement
    const frame = box.getBoundingClientRect()
    // A long lever may be taller than the screen. Then one end at a time is all there is, where it scrolls.
    const big = box.matches('[data-scrolls]')
    const wide = big && width > frame.width
    const tall = big && height > frame.height
    if (
      (!wide && (left < frame.left - 1 || right > frame.right + 1)) ||
      (!tall && (top < frame.top - 1 || bottom > frame.bottom + 1))
    )
      say(`${el.ariaLabel ?? el.textContent} cannot be reached`)
  }
  return found
}

/** Opens every page with the navigation, as a user does. */
async function everyPage(tablet: Tablet, look: () => Promise<void>) {
  const { page } = tablet
  for (const section of await page.locator('.rail button:enabled').all()) {
    await section.click()
    const tabs = await page.locator('.tabs button').all()
    for (const tab of tabs.length ? tabs : [undefined]) {
      await tab?.click()
      await look()
    }
  }
}

for (const size of PHONES)
  test(`on a phone of ${size.width} x ${size.height} everything of every page can be reached`, async () => {
    const tablet = await open(size)
    const found: string[] = []
    let pages = 0
    await everyPage(tablet, async () => {
      pages++
      found.push(...(await tablet.page.evaluate(unreachable)))
    })
    assert.equal(pages, view.pages.length + (view.guide ? 1 : 0))
    assert.deepEqual(found, [])
    await tablet.close()
  })

test('a big panel pans under a finger without operating anything, and then its keys work', async () => {
  const tablet = await open(PHONES[0] as (typeof PHONES)[number])
  const { page } = tablet
  await page.locator('.rail button:has-text("FCU")').click()
  const pan = page.locator('.page[aria-label] .pan[data-scrolls]').first()
  const own = page.locator('.page').filter({ has: page.locator('.board [data-id="fcu.ap1"]') })
  const inner = own.locator('.pan')
  await until(async () => (await pan.count()) > 0 && (await inner.getAttribute('data-scrolls')) !== null)
  const place = () => inner.evaluate(({ scrollLeft, scrollTop }) => [scrollLeft, scrollTop])
  // From a key and from a knob, in all directions.
  for (const id of ['fcu.ap1', 'fcu.hdg']) {
    const part = own.locator(`[data-id="${id}"]`).first()
    await part.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }))
    const box = await part.boundingBox()
    assert(box, `${id} is on the panel`)
    const before = await place()
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await tablet.drag(from, 90, 0)
    await tablet.drag(from, 0, 90)
    await until(async () => String(await place()) !== String(before), 'the panel to move')
    await page.clock.runFor(2_000)
  }
  assert.deepEqual(tablet.commands(), [])

  const key = own.locator('[data-id="fcu.ap1"]')
  await key.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }))
  const box = await key.boundingBox()
  assert(box && Math.min(box.width, box.height) >= 43.5, 'the key is as large as a finger')
  // A busy computer reports the scroll late, and a tap on a panel that has just moved operates nothing, as it should.
  // The page's clock stands still here, and with it requestAnimationFrame.
  await inner.evaluate(async (el) => {
    for (let still = 0, last = ''; still < 10; ) {
      await new Promise((drawn) => new IntersectionObserver(drawn).observe(el))
      const now = `${el.scrollLeft} ${el.scrollTop}`
      still = now === last ? still + 1 : 0
      last = now
    }
  })
  await page.clock.runFor(2_000)
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
  await until(() => tablet.commands().length === 1)
  assert.equal(tablet.commands()[0]?.id, 'fcu.ap1')

  // The button shows the whole panel again.
  await own.locator('.zoom').click()
  assert.equal(await inner.getAttribute('data-scrolls'), null)
  assert(await inner.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight))
  await tablet.close()
})

test('on a tablet a panel always fits and has no button for it', async () => {
  const tablet = await open({ width: 1024, height: 768 })
  assert.equal(await tablet.page.locator('.zoom:visible').count(), 0)
  assert.equal(await tablet.page.locator('.pan[data-scrolls]').count(), 0)
  await tablet.close()
})
