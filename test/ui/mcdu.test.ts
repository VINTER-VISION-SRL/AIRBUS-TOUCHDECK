import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MCDU_KEYS, mcdus } from './aircraft.ts'
import {
  aircraftOf,
  api,
  control,
  openTablet,
  png,
  positionsOf,
  SIZES,
  type Tablet,
  until,
  useBrowser,
} from './harness.ts'

useBrowser()

const view = mcdus()
const open = async (mcdu = api.mcdu, pictures = api.pictures, aircraft = view) => {
  const tablet = await openTablet()
  Object.assign(api, { mcdu, pictures })
  await tablet.ready(aircraft, positionsOf(aircraft))
  return tablet
}
/** What a popped-out window looks like: a black border, and inside it a display with this brightness. */
const display = (grey: number) => png(60, 50, (x, y) => (x >= 5 && x < 55 && y >= 5 && y < 45 ? grey : 0))
/** The size of the picture on the screen of a unit, and how bright it is in the corner and in the middle. */
const shown = (tablet: Tablet, unit = 1) =>
  tablet.page.evaluate((name) => {
    const canvas = document.querySelector<HTMLCanvasElement>(`canvas[aria-label="Screen of MCDU ${name}"]`)
    const at = (x: number, y: number) => canvas?.getContext('2d')?.getImageData(x, y, 1, 1).data[0]
    return canvas && `${canvas.width} × ${canvas.height}: ${at(0, 0)} ${at(canvas.width >> 1, canvas.height >> 1)}`
  }, unit)
const shows = (tablet: Tablet, picture: string | null, unit = 1) =>
  until(async () => (await shown(tablet, unit)) === picture, `${picture} on MCDU ${unit}`)
const glass = (tablet: Tablet, unit = 1) => tablet.page.locator('.glass').nth(unit - 1)
const ids = (tablet: Tablet) => tablet.commands().map(({ id }) => id)
/** The control that has the focus, and what frame is around it. */
const focus = (tablet: Tablet) =>
  tablet.page.evaluate(() => {
    const el = document.activeElement as HTMLElement
    return `${el.dataset.id}: ${getComputedStyle(el).outlineStyle}`
  })
const middle = async (tablet: Tablet, key: string) => {
  const box = await tablet.page.locator(`.page:not([inert]) [data-key="${key}"]`).first().boundingBox()
  assert(box, key)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test('the keys stand where they are on the real unit, whatever order they come in', async () => {
  const tablet = await openTablet()
  const keys = [...MCDU_KEYS, 'BRT', 'NOTEPAD'].reverse().map((label) =>
    control(`mcdu1.${label.toLowerCase()}`, {
      section: 'mcdu',
      panel: 'MCDU 1',
      label,
      type: 'button',
      capability: 'WRITE',
      ops: ['press'],
    }),
  )
  await tablet.ready(aircraftOf(keys))
  const at = (key: string) => middle(tablet, key)
  const near = (a: number, b: number) => Math.abs(a - b) < 2

  const [l1, l2, r1, a, b, z, one, two, four, up, left, down, dir, fpln, brt] = await Promise.all(
    ['L1', 'L2', 'R1', 'A', 'B', 'Z', '1', '2', '4', 'UP', 'LEFT', 'DOWN', 'DIR', 'FPLN', 'BRT'].map(at),
  )
  assert(l1 && l2 && r1 && a && b && z && one && two && four && up && left && down && dir && fpln && brt)
  assert(near(l1.y, r1.y) && l1.x < r1.x && l1.y < l2.y && near(l1.x, l2.x), 'line keys at both sides of the screen')
  assert(near(a.y, b.y) && a.x < b.x && a.y < z.y, 'letters in rows')
  assert(near(one.y, two.y) && one.x < two.x && one.y < four.y && near(one.x, four.x), 'numbers in rows of three')
  assert(near(up.y, left.y) && left.x < up.x && down.y > up.y && near(down.x, up.x), 'arrows in pairs')
  assert(dir.y < fpln.y && near(dir.x, fpln.x) && near(dir.y, brt.y) && brt.x > dir.x, 'functions in two rows')
  assert(l1.y < dir.y && fpln.y < up.y && up.y < one.y && one.x < a.x, 'from top to bottom like the real one')

  assert.equal(await tablet.page.locator('.mcdu [data-key]').count(), MCDU_KEYS.length + 1)
  assert.equal(await tablet.control('mcdu1.notepad').innerText(), 'NOTEPAD', 'an unknown key is kept')
  assert.equal(await tablet.control('mcdu1.lsk1l').getAttribute('data-key'), 'L1')
  await tablet.close()
})

test('a key sends one press', async () => {
  const tablet = await open()
  await tablet.tap('[data-id="mcdu1.lsk1l"]')
  await tablet.tap('[data-id="mcdu1.dir"]')
  await tablet.tap('[data-id="mcdu1.a"]')
  await until(() => tablet.commands().length === 3)
  assert.deepEqual(tablet.commands(), [
    { id: 'mcdu1.lsk1l', op: 'press' },
    { id: 'mcdu1.dir', op: 'press' },
    { id: 'mcdu1.a', op: 'press' },
  ])
  assert.equal(await focus(tablet), 'mcdu1.a: none', 'a finger needs no frame around the focus')
  await tablet.close()
})

test('a key without a known function is crossed out, and the legend says what that means', async () => {
  const tablet = await open()
  const legend = (unit: number) => tablet.page.locator('legend', { hasText: `MCDU ${unit}` }).innerText()
  assert.match(await legend(1), /no feedback$/i)
  assert.match(await legend(2), /keys: no feedback, crossed out: unsupported$/i)

  await tablet.page.getByRole('button', { name: 'MCDU 2', exact: true }).tap()
  const crossed = (id: string) =>
    tablet
      .control(id)
      .locator('.cap')
      .evaluate((cap) => getComputedStyle(cap).backgroundImage.includes('gradient'))
  assert.equal(await crossed('mcdu2.airport'), true)
  assert.equal(await tablet.control('mcdu2.dim').innerText(), 'DIM', 'the legend has said the rest')
  assert.equal(await crossed('mcdu2.dir'), false)
  assert.match((await tablet.control('mcdu2.airport').getAttribute('aria-label')) ?? '', /unsupported/i)
  await tablet.tap('[data-id="mcdu2.airport"]')
  await tablet.page.getByText('AIRPORT: TouchDeck cannot operate this control').waitFor()
  assert.deepEqual(tablet.commands(), [])
  await tablet.close()
})

test('a physical keyboard types into the unit on screen', async () => {
  const tablet = await open()
  const { keyboard } = tablet.page
  await keyboard.type('kL7./ -')
  for (const key of ['Backspace', 'ArrowUp', 'ArrowRight']) await keyboard.press(key)
  const typed = ['k', 'l', '7', 'dot', 'slash', 'sp', 'plusminus', 'clr', 'up', 'right']
  await until(() => tablet.commands().length === typed.length)
  assert.deepEqual(
    ids(tablet),
    typed.map((key) => `mcdu1.${key}`),
  )
  await tablet.page.getByRole('button', { name: 'MCDU 2', exact: true }).tap()
  await keyboard.press('a')
  await until(() => tablet.commands().length === typed.length + 1)
  assert.equal(ids(tablet).at(-1), 'mcdu2.a', 'also while the tab that was tapped has the focus')

  await keyboard.press('Control+b')
  await keyboard.press('Alt+b')
  await tablet.page.waitForTimeout(100)
  assert.equal(tablet.commands().length, typed.length + 1, 'shortcuts of the browser are not typed')

  await tablet.page.getByRole('button', { name: 'READY' }).tap()
  await keyboard.press('b')
  const words = tablet.page.locator('.details').getByText('Aircraft', { exact: true }).first()
  await words.click()
  await keyboard.press('b')
  await tablet.page.waitForTimeout(100)
  assert.equal(tablet.commands().length, typed.length + 1, 'nor is what is typed after a click into the details')
  await tablet.tap('[data-id="mcdu2.a"]')
  await keyboard.press('Space')
  await until(() => ids(tablet).at(-1) === 'mcdu2.sp', 'what is typed after a tap on a key beside them')
  assert.equal(await focus(tablet), 'mcdu2.a: solid', 'a keyboard needs a frame around the focus')
  await words.click()
  await keyboard.press('Escape')
  await tablet.page.locator('.details').waitFor({ state: 'hidden' })
  await keyboard.press('b')
  await until(() => ids(tablet).at(-1) === 'mcdu2.b')
  await tablet.close()
})

test('typing does nothing on a page without a keyboard unit or while the aircraft is not ready', async () => {
  const tablet = await openTablet()
  const korry = control('k', { panel: 'ELEC', label: 'A', states: ['OFF', 'ON'] })
  await tablet.ready(aircraftOf([korry, ...view.controls]), { k: 'OFF' })
  await tablet.page.keyboard.type('a1')
  await tablet.page.locator('.rail button', { hasText: 'MCDU' }).tap()
  tablet.status('RECONNECTING', 'The link broke.')
  await tablet.page.getByText('The link broke.').waitFor()
  await tablet.page.keyboard.type('a1')
  await tablet.page.waitForTimeout(100)
  assert.deepEqual(tablet.commands(), [])
  await tablet.close()
})

test('both units stand side by side, and each line key stands level with its line on the screen', async () => {
  for (const [device, size] of Object.entries(SIZES).slice(0, 4)) {
    const tablet = await openTablet(size)
    const together = mcdus(true)
    await tablet.ready(together, positionsOf(together))
    const units = await tablet.page.locator('.mcdu').evaluateAll((all) =>
      all.map((unit) => {
        const { x, y, width } = unit.getBoundingClientRect()
        const screen = unit.querySelector('.glass')?.getBoundingClientRect() ?? new DOMRect()
        // Below the title there are 13 lines. The first key belongs to the second of them, the next to the fourth …
        const off = ['L', 'R'].flatMap((side) =>
          [1, 2, 3, 4, 5, 6].map((line) => {
            const key = unit.querySelector(`[data-key="${side}${line}"] .cap`)?.getBoundingClientRect() ?? new DOMRect()
            return key.y + key.height / 2 - screen.y - (screen.height * (2 * line + 0.5)) / 14
          }),
        )
        return { x, y, width, off: Math.max(...off.map(Math.abs)) }
      }),
    )
    const [one, two] = units
    assert(one && two)
    assert.equal(one.y, two.y, device)
    assert(Math.abs(one.width - two.width) < 1 && one.x + one.width < two.x, device)
    for (const { off } of units) assert(off < 3, `${device}: a line key is ${off} px beside its line`)
    await tablet.close()
  }
})

test('both units fit on a small tablet, also below the stripes of the mock simulator', async () => {
  const tablet = await openTablet(SIZES['iPad 9.7"'])
  const together = mcdus(true)
  tablet.hello({ mode: 'mock' })
  tablet.aircraft(together, positionsOf(together))
  tablet.status('AIRCRAFT_READY', 'Ready.')
  await tablet.page.locator('.aircraft[data-ready]').waitFor()
  await tablet.page.evaluate(() => document.fonts.ready)
  assert(await tablet.page.locator('.mock').isVisible())
  const [tooHigh, smallest] = await tablet.page.locator('.page:has(.mcdu)').evaluate((page) => {
    const keys = [...page.querySelectorAll('.pad .button')].map((key) => key.getBoundingClientRect().height)
    return [page.scrollHeight - page.clientHeight, Math.min(...keys)]
  })
  assert.equal(tooHigh, 0, 'the page does not scroll')
  assert(smallest && smallest > 43.9, `a key is only ${smallest} px high`)
  await tablet.close()
})

test('the lamps of the unit light up', async () => {
  const tablet = await open()
  const lit = (id: string) => tablet.control(`mcdu1.lamp_${id}`).locator('[data-lit]').count()
  tablet.state({
    'mcdu1.lamp_mcdu_menu': { value: null, lit: ['MCDU MENU'] },
    'mcdu1.lamp_fail': { value: null, lit: [] },
  })
  await until(async () => (await lit('mcdu_menu')) === 1 && (await lit('fail')) === 0)
  await tablet.close()
})

test('without a window the screen says how to get one, or what the PC says about it', async () => {
  const tablet = await open()
  await glass(tablet).getByText('Hold the right Alt key and click the screen of this MCDU').waitFor()
  assert.equal(await shown(tablet), null)
  api.mcdu = { problem: 'The pictures do not work.' }
  await glass(tablet).getByText('The pictures do not work.', { exact: true }).waitFor()
  api.mcdu = { windows: [{ id: '7', title: 'MCDU' }] }
  await glass(tablet).getByText('The window was closed.', { exact: true }).waitFor()
  api.pictures = { 7: display(0) }
  await glass(tablet).getByText('The screen is dark.').waitFor()
  api.pictures = { 7: display(30) }
  await shows(tablet, '50 × 40: 30 30')
  assert.equal(await glass(tablet).innerText(), '')
  await tablet.close()
})

test('the screen shows the display without the border of its window, also while hardly anything on it is lit', async () => {
  const tablet = await open({ windows: [{ id: '7', title: 'MCDU' }] }, { 7: display(30) })
  await shows(tablet, '50 × 40: 30 30')
  const { width, height } = (await glass(tablet).locator('canvas').boundingBox()) ?? { width: 0, height: 0 }
  const around = await glass(tablet).boundingBox()
  assert(around && Math.abs(around.height - height) < 1, 'from the top to the bottom')
  assert(width <= around.width && width > 0.9 * Math.min(around.width, 1.25 * height), 'and about as wide')

  const word = png(60, 50, (x, y) => (x > 20 && x < 40 && y > 20 && y < 30 ? 200 : 0))
  api.pictures = { 7: word }
  await shows(tablet, '50 × 40: 0 200')
  // Switched off, the real one is just dark.
  api.pictures = { 7: display(0) }
  await shows(tablet, '50 × 40: 0 0')
  await tablet.close()

  const second = await open({ windows: [{ id: '7', title: 'MCDU' }] }, { 7: word })
  await shows(second, '60 × 50: 0 200')
  await second.close()
})

test('after a key the next picture comes at once, and nothing is asked for a page out of sight', async () => {
  const tablet = await open({ windows: [{ id: '7', title: 'MCDU' }] }, { 7: display(30) })
  await shows(tablet, '50 × 40: 30 30')
  await tablet.freeze()
  await tablet.pass(500)
  const settled = async () => {
    for (let count = -1; count !== api.asked.length; await new Promise((done) => setTimeout(done, 150)))
      count = api.asked.length
    return api.asked.length
  }
  const before = await settled()
  await tablet.pass(300)
  assert.equal(await settled(), before, 'the PC has other work to do')
  await tablet.pass(250)
  assert.equal(await settled(), before + 1)
  await tablet.tap('[data-id="mcdu1.dir"]')
  assert.equal(await settled(), before + 2, 'at once')
  for (const step of [3, 4, 5]) {
    await tablet.pass(101)
    assert.equal(await settled(), before + step, 'and soon again, because the simulator needs a moment')
  }

  await tablet.page.getByRole('button', { name: 'MCDU 2', exact: true }).tap()
  await tablet.pass(2_000)
  await glass(tablet, 2).getByText('choose the window that shows').waitFor()
  await settled()
  api.asked = []
  for (let i = 0; i < 5; i++) {
    await tablet.pass(1_100)
    await settled()
  }
  assert(api.asked.length > 2)
  assert.deepEqual([...new Set(api.asked)], ['/api/mcdu'], 'only the unit on this page asks')
  await tablet.close()
})

test('of several windows each unit shows one, which the user can change and the tablet remembers', async () => {
  const windows = [
    { id: '7', title: 'MCDU F/O' },
    { id: '8', title: 'Checklist' },
    { id: '9', title: 'MCDU Cpt' },
  ]
  const tablet = await open({ windows }, { 7: display(70), 8: display(80), 9: display(90) }, mcdus(true))
  const both = async (one: number | null, two: number | null) => {
    for (const [i, grey] of [one, two].entries())
      await shows(tablet, grey === null ? null : `50 × 40: ${grey} ${grey}`, i + 1)
  }
  const choose = async (unit: number, name: string) => {
    await glass(tablet, unit).getByRole('button', { name: 'Choose the window' }).tap()
    await glass(tablet, unit).getByRole('button', { name, exact: true }).tap()
    if (name !== 'None of these') await tablet.page.getByRole('button', { name: 'Use all of it' }).tap()
  }
  await both(90, 70)
  await choose(2, 'MCDU Cpt')
  await both(70, 90)
  assert.equal(await tablet.page.locator('.glass img').count(), 0, 'the choice is gone')
  await choose(1, 'Checklist')
  await both(80, 90)
  await tablet.page.reload()
  await tablet.ready(mcdus(true))
  await both(80, 90)

  // The next flight: Windows gives new numbers.
  api.pictures = { 17: display(70), 18: display(80), 19: display(90) }
  api.mcdu = { windows: windows.map(({ id, title }) => ({ id: `1${id}`, title })) }
  await both(80, 90)

  await choose(1, 'None of these')
  await both(null, 90)
  await glass(tablet).getByText('Tap here and choose').waitFor()
  await tablet.close()
})

test('of a window with all displays each unit shows the part that the user has framed, also in the next flight', async () => {
  const displays = (one: number, two: number) =>
    png(200, 100, (x, y) => (y < 20 || y >= 60 || x % 100 < 20 || x % 100 >= 70 ? 0 : x < 100 ? one : two))
  const tablet = await open({ windows: [{ id: '7', title: '' }] }, { 7: displays(70, 90) }, mcdus(true))
  const { page } = tablet
  const both = async (one: number, two: number) => {
    await shows(tablet, `50 × 40: ${one} ${one}`, 1)
    await shows(tablet, `50 × 40: ${two} ${two}`, 2)
  }
  const chooseWindow = async (unit: number) => {
    await glass(tablet, unit).getByRole('button', { name: 'Choose the window' }).tap()
    await glass(tablet, unit).getByRole('button', { name: 'Window without a name' }).tap()
  }
  const frame = async (unit: number, [left, top, right, bottom]: [number, number, number, number]) => {
    await chooseWindow(unit)
    const use = page.getByRole('button', { name: 'Use this part' })
    assert(await use.isDisabled(), 'there is no frame yet')
    const picture = page.getByRole('img', { name: 'The window on the PC' })
    await page.locator('.sheet[style*="--shape"]').waitFor()
    const box = await picture.boundingBox()
    assert(box && Math.abs(box.width / box.height - 2) < 0.05, 'and not distorted')
    await page.mouse.move(box.x + left * box.width, box.y + top * box.height)
    await page.mouse.down()
    await page.mouse.move(box.x + right * box.width, box.y + bottom * box.height, { steps: 3 })
    await page.mouse.up()
    await use.tap()
  }

  await glass(tablet).getByText('Tap here and choose').waitFor()
  await chooseWindow(1)
  await page.keyboard.press('a')
  await page.getByRole('button', { name: 'Cancel' }).tap()
  await glass(tablet).getByText('Tap here and choose').waitFor()
  assert.deepEqual(ids(tablet), [], 'what is typed there does not go to the MCDU')

  await frame(1, [0.05, 0.1, 0.45, 0.7])
  await shows(tablet, '50 × 40: 70 70')
  assert.equal(await shown(tablet, 2), null, 'the other unit does not take the window by itself')
  await frame(2, [0.95, 0.7, 0.55, 0.1])
  await both(70, 90)
  await page.reload()
  await tablet.ready(mcdus(true))
  await both(70, 90)
  api.pictures = { 17: displays(75, 95) }
  api.mcdu = { windows: [{ id: '17', title: '' }] }
  await both(75, 95)
  await tablet.close()
})

test('the mock simulator has a screen of its own, which nobody can take for the real one', async () => {
  const tablet = await open({ mock: true })
  await glass(tablet).getByText('NOT A REAL MCDU').waitFor()
  assert.match(await glass(tablet).innerText(), /MCDU 1 +MOCK\s+<LINE 1 .* LINE 6>\s+NOT A REAL MCDU/s)
  assert.deepEqual([...new Set(api.asked)], ['/api/mcdu'])
  await tablet.close()
})

test('with two units on the page, a physical keyboard types into the one that was touched last', async () => {
  const tablet = await open(undefined, undefined, mcdus(true))
  await tablet.page.keyboard.press('a')
  await tablet.tap('[data-id="mcdu2.b"]')
  await tablet.page.keyboard.press('c')
  await tablet.tap('[data-id="mcdu1.d"]')
  await tablet.page.keyboard.press('e')
  await until(() => tablet.commands().length === 5)
  assert.deepEqual(ids(tablet), ['mcdu1.a', 'mcdu2.b', 'mcdu2.c', 'mcdu1.d', 'mcdu1.e'])
  await tablet.close()
})
