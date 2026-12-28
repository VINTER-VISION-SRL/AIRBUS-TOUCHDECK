import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OpenScreen } from '../../src/shared/mcdu.ts'
import type { McduText } from '../../src/shared/mcdu-text.ts'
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
const open = async (
  mcdu = api.mcdu,
  pictures = api.pictures,
  aircraft = view,
  size?: { width: number; height: number },
) => {
  const tablet = await openTablet(size)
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

/** Takes what the tablet wants from the PC, and answers with what the PC says next. */
const wishes = async (tablet: Tablet) => {
  const wanted: OpenScreen[] = []
  await tablet.page.route('**/api/mcdu/open', (route) => {
    wanted.push(route.request().postDataJSON())
    return route.fulfill({ json: api.mcdu })
  })
  return wanted
}

test('the page asks for each screen by itself, but only once', async () => {
  const tablet = await open({ windows: [] }, { 7: display(30) }, mcdus(true))
  const wanted = await wishes(tablet)
  const button = (unit: number) => glass(tablet, unit).getByRole('button', { name: 'Show the screen' })
  await glass(tablet).getByText('The simulator is not ready.', { exact: true }).waitFor()
  assert.deepEqual([await glass(tablet).getByRole('button').count(), wanted], [1, []])

  // Another tablet has asked for the first one already.
  const text = 'The PC looks for the screen.\nDo not touch the mouse of the PC.'
  api.mcdu = { ready: true, windows: [], jobs: { mcdu1: { running: true, text } } }
  await glass(tablet).getByText('Do not touch the mouse of the PC.').waitFor()
  assert.equal(await glass(tablet).getByRole('button').count(), 0)
  await until(async () => wanted.length > 0, 'the wish for the second screen')
  const failed = { running: false, text: 'TouchDeck did not find the screen.' }
  api.mcdu = { ready: true, windows: [{ id: '7', title: '' }], units: { mcdu1: '7' }, jobs: { mcdu2: failed } }
  await shows(tablet, '50 × 40: 30 30')
  assert.equal(await glass(tablet).innerText(), '')
  await glass(tablet, 2).getByText(failed.text, { exact: true }).waitFor()
  await tablet.pass(5_000)
  assert.deepEqual(wanted, [{ unit: 'mcdu2' }], 'no second try')
  await button(2).tap()
  await until(async () => wanted.length > 1, 'the wish of the user')
  await tablet.close()
})

test('the page does not ask for the screen of a unit without power', async () => {
  const tablet = await open({ ready: true, cold: true, windows: [] }, {}, mcdus(true))
  const wanted = await wishes(tablet)
  await glass(tablet).getByText('MCDU 1 has no power.', { exact: true }).waitFor()
  await tablet.pass(5_000)
  assert.deepEqual([await glass(tablet).getByRole('button').count(), wanted], [1, []])
  await tablet.close()
})

test('a screen that the PC does not find is tapped in a picture of the cockpit', async () => {
  const text = 'TouchDeck did not find the screen.'
  const tablet = await open({ jobs: { mcdu1: { running: false, text, cockpit: 3 } } }, {}, mcdus(true))
  const { page } = tablet
  const wanted = await wishes(tablet)
  const cockpit = png(400, 200, () => 90)
  await page.route('**/api/mcdu/cockpit?3', (route) => route.fulfill({ contentType: 'image/png', body: cockpit }))
  const button = (name: string) => page.getByRole('button', { name })
  const picture = page.getByRole('img', { name: 'The cockpit on the PC' })

  await glass(tablet).getByText(text, { exact: true }).waitFor()
  await button('Tap the screen of MCDU 1 in the cockpit').waitFor()
  assert.equal(await picture.count(), 0, 'somebody else has asked for the screen')
  await button('Show the screen of MCDU 1').tap()
  await picture.waitFor()
  await page.keyboard.press('a')
  await button('Cancel').tap()
  await picture.waitFor({ state: 'detached' })
  assert.deepEqual([ids(tablet), wanted], [[], [{ unit: 'mcdu1' }]], 'what is typed there does not go to the MCDU')

  await button('Tap the screen of MCDU 1 in the cockpit').tap()
  await until(async () => ((await picture.boundingBox())?.width ?? 0) > 300, 'the picture')
  const box = await picture.boundingBox()
  assert(box && Math.abs(box.width / box.height - 2) < 0.02, 'and it is not distorted')
  await page.touchscreen.tap(box.x + 0.25 * box.width, box.y + 0.75 * box.height)
  await until(async () => wanted.length > 1, 'the place')
  const { x = 0, y = 0, ...rest } = wanted[1] ?? {}
  assert(Math.abs(x - 0.25) < 0.01 && Math.abs(y - 0.75) < 0.01, `${x} ${y}`)
  assert.deepEqual(rest, { unit: 'mcdu1' })
  await tablet.close()
})

test('the user can also choose the window, and each unit shows the one that the PC has for it', async () => {
  const windows = [
    { id: '7', title: 'MCDU F/O' },
    { id: '8', title: '' },
  ]
  const tablet = await open({ windows, units: { mcdu1: '7' } }, { 7: display(70), 8: display(80) }, mcdus(true))
  const wanted = await wishes(tablet)
  const button = (unit: number, name: string) => glass(tablet, unit).getByRole('button', { name })
  await shows(tablet, '50 × 40: 70 70')
  await button(2, 'Choose a window').tap()
  await glass(tablet, 2).getByRole('button', { name: 'None of these', pressed: true }).waitFor()
  api.mcdu = { windows, units: { mcdu1: '7', mcdu2: '8' } }
  await button(2, 'Window without a name').tap()
  await shows(tablet, '50 × 40: 80 80', 2)
  await shows(tablet, '50 × 40: 70 70')
  assert.equal(await tablet.page.locator('.glass img').count(), 0, 'the choice is gone')

  await button(1, 'Choose the window').tap()
  await glass(tablet).getByRole('button', { name: 'MCDU F/O', pressed: true }).waitFor()
  api.mcdu = { windows, units: { mcdu2: '8' } }
  await button(1, 'None of these').tap()
  await button(1, 'Show the screen').waitFor()
  assert.deepEqual(wanted, [
    { unit: 'mcdu2', window: '8' },
    { unit: 'mcdu1', window: '' },
  ])
  // Another tablet has changed it.
  api.mcdu = { windows, units: { mcdu1: '8', mcdu2: '7' } }
  await shows(tablet, '50 × 40: 80 80')
  await tablet.pass(5_000)
  await shows(tablet, '50 × 40: 70 70', 2)
  await tablet.close()
})

test('the screen says in words why there is no picture', async () => {
  const tablet = await open({ units: { mcdu1: '7' } }, {})
  await glass(tablet).getByText('The window was closed.', { exact: true }).waitFor()
  api.mcdu = { problem: 'The pictures do not work.' }
  await glass(tablet).getByText('The pictures do not work.', { exact: true }).waitFor()
  assert.equal(await glass(tablet).getByRole('button').count(), 0)
  api.mcdu = { units: { mcdu1: '7' } }
  api.pictures = { 7: display(0) }
  await glass(tablet).getByText('The screen of MCDU 1 is dark.').waitFor()
  await glass(tablet).getByRole('button', { name: 'Choose a window' }).waitFor()
  api.pictures = { 7: display(30) }
  await shows(tablet, '50 × 40: 30 30')
  await tablet.close()
})

test('the screen shows the display without the border of its window, also while hardly anything on it is lit', async () => {
  const tablet = await open({ units: { mcdu1: '7' } }, { 7: display(30) })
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

  const second = await open({ units: { mcdu1: '7' } }, { 7: word })
  await shows(second, '60 × 50: 0 200')
  await second.close()
})

test('after a key the next picture comes at once, and nothing is asked for a page out of sight', async () => {
  const tablet = await open({ units: { mcdu1: '7' } }, { 7: display(30) })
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
  await glass(tablet, 2).getByRole('button', { name: 'Show the screen' }).waitFor()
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

test('the mock simulator has a screen of its own, which follows the keys', async () => {
  const mock = { mcdu1: 'DEMO MENU 1', mcdu2: 'DEMO MENU 2' }
  const tablet = await open({ mock })
  await glass(tablet).getByText('DEMO MENU 1').waitFor()
  mock.mcdu1 = 'DEMO INIT 1'
  await glass(tablet).getByText('DEMO INIT 1').waitFor()
  assert.deepEqual([...new Set(api.asked)], ['/api/mcdu'])
  await tablet.close()
})

/** How the characters on the screen of the first unit stand in their 24 columns and 14 rows. */
const characters = (tablet: Tablet) =>
  tablet.page.evaluate(() => {
    const box = (element: Element) => element.getBoundingClientRect()
    const glass = box(document.querySelector('.glass') as Element)
    const screen = document.querySelector('.glass pre') as Element
    const { left, right, top, bottom, width, height } = box(screen)
    const rows = [...screen.children].map((row) => [...row.children])
    const wrong = rows.flatMap((row, y) =>
      row.filter((cell, x) => {
        const at = box(cell)
        const across = (at.left + at.right) / 2 - left - ((x + 0.5) * width) / 24
        const down = (at.top + at.bottom) / 2 - top - ((y + 0.5) * height) / 14
        return Math.abs(across) > 1 || Math.abs(down) > height / 28 || at.width > (width / 24) * 1.7
      }),
    )
    const look = (x: number, y: number) => {
      const { color, fontSize } = getComputedStyle(rows[y]?.[x] as Element)
      return { color, size: Number.parseFloat(fontSize) / (height / 14) }
    }
    return {
      columns: [...new Set(rows.map((row) => row.length))],
      rows: rows.length,
      wrong: wrong.map((cell) => cell.textContent),
      inside: left > glass.left - 1 && right < glass.right + 1 && top > glass.top - 1 && bottom < glass.bottom + 1,
      small: look(0, 1).size < look(0, 2).size,
      colours: [look(0, 1).color, look(0, 2).color],
    }
  })

test('an aircraft that hands out its screens as text needs no window', async () => {
  const blank = (): McduText => Array.from({ length: 14 }, () => [{ text: ' '.repeat(24), colour: 'white' }])
  const page = (title: string): McduText => [
    [{ text: title.padEnd(24), colour: 'white' }],
    [{ text: '☐☐☐☐ FROM→TO ←↑↓Δ°'.padEnd(24), colour: 'white', small: true }],
    [
      { text: '☐☐☐☐/☐☐☐☐'.padEnd(12), colour: 'amber' },
      { text: 'ALIGN IRS →'.padStart(12), colour: 'cyan' },
    ],
    ...blank().slice(3),
  ]
  for (const size of [SIZES['iPad 9.7"'], { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const text: Record<string, McduText> = { mcdu1: page('INIT A') }
    const tablet = await open({ text }, api.pictures, view, size)
    const reads = (words: string) => glass(tablet).getByText(words).waitFor()
    await reads('INIT A')
    assert.deepEqual(await characters(tablet), {
      columns: [24],
      rows: 14,
      wrong: [],
      inside: true,
      small: true,
      colours: ['rgb(247, 247, 240)', 'rgb(255, 176, 46)'],
    })
    text.mcdu1 = page('PERF TAKE OFF')
    await reads('PERF TAKE OFF')
    text.mcdu1 = blank()
    await reads('The screen of MCDU 1 is dark.')
    delete text.mcdu1
    await reads('MCDU 1 has not sent its screen yet.')
    assert.deepEqual([...new Set(api.asked)], ['/api/mcdu'])
    await tablet.close()
  }
})

/** What is wrong with the place of the units that are in sight now, and how many units these are. */
const placed = (tablet: Tablet) =>
  tablet.page.evaluate(() => {
    const box = (element: Element) => element.getBoundingClientRect()
    const inside = ({ left, top, right, bottom }: DOMRect) =>
      left > -0.5 && top > -0.5 && right < innerWidth + 0.5 && bottom < innerHeight + 0.5
    const units = [...document.querySelectorAll('.mcdu')].filter((unit) => {
      const { left, right } = box(unit)
      return left > -0.5 && right < innerWidth + 0.5
    })
    const wrong = units.flatMap((unit) => {
      const parts = [...unit.querySelectorAll('button, .glass')].filter((part) => part.checkVisibility())
      const bad = parts.flatMap((part) => {
        const place = box(part)
        const top = document.elementFromPoint(place.x + place.width / 2, place.y + place.height / 2)
        const name = part.getAttribute('aria-label') ?? part.textContent ?? part.className
        return inside(place) ? (part.contains(top) ? [] : [`${name} is covered`]) : [`${name} is out of sight`]
      })
      const [glass, name] = [unit.querySelector('.glass'), unit.closest('.panel')?.querySelector('legend')].map(
        (part) => part && box(part),
      )
      if (!glass || !name) bad.push('no screen or no name')
      else if (name.bottom > glass.top + 0.5 && name.right > glass.left && name.left < glass.right)
        bad.push('name on the screen')
      for (let up: Element | null = unit; up; up = up.parentElement)
        if (/auto|scroll/.test(getComputedStyle(up).overflowY) && up.scrollHeight > up.clientHeight + 1)
          bad.push('scrolls')
      return bad
    })
    return { units: units.length, wrong }
  })

test('the screen and every key are in sight without scrolling, on tablets and phones', async () => {
  const sizes = [
    ...[
      [1180, 820],
      [1024, 768],
      [1180, 700],
      [1024, 650],
      [820, 1080],
      [768, 930],
    ],
    ...[
      [393, 660],
      [375, 667],
      [852, 340],
    ],
  ]
  for (const [width = 0, height = 0] of sizes) {
    const text = 'TouchDeck did not find the screen.'
    const failed = { running: false, text, cockpit: 3 }
    const mcdu = { ready: true, windows: [{ id: '7', title: '' }], jobs: { mcdu1: failed, mcdu2: failed } }
    const tablet = await open(mcdu, {}, mcdus(true), { width, height })
    await glass(tablet).getByText(text, { exact: true }).waitFor()
    const first = await placed(tablet)
    assert.deepEqual(first.wrong, [], `${width} × ${height}`)
    if (first.units === 1) {
      await tablet.page.getByRole('button', { name: 'Show MCDU 2' }).tap({ timeout: 5_000 })
      const back = tablet.page.getByRole('button', { name: 'Show MCDU 1' })
      await until(async () => ((await back.boundingBox())?.x ?? -1) > width / 2, `MCDU 2 at ${width} × ${height}`)
      assert.deepEqual(await placed(tablet), { units: 1, wrong: [] }, `MCDU 2 at ${width} × ${height}`)
    }
    await tablet.close()
  }
})

test('a finger that moves over the screen presses the arrow keys', async () => {
  const mcdu = { ready: true, windows: [{ id: '7', title: '' }], units: { mcdu1: '7' } }
  const tablet = await open(mcdu, { 7: display(90) }, mcdus(true))
  await until(async () => (await shown(tablet)) !== null, 'a picture on MCDU 1')
  const place = await glass(tablet).boundingBox()
  assert(place)
  const finger = await tablet.page.context().newCDPSession(tablet.page)
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number }[]) =>
    finger.send('Input.dispatchTouchEvent', { type, touchPoints })
  for (const [right = 0, down = 0] of [
    [0, -60],
    [0, 60],
    [-60, 0],
    [60, 0],
    [5, 5],
  ]) {
    const at = (part: number) => [
      { x: place.x + place.width / 2 + right * part, y: place.y + place.height / 2 + down * part },
    ]
    await touch('touchStart', at(0))
    for (const part of [0.3, 0.6, 1]) await touch('touchMove', at(part))
    await touch('touchEnd', [])
  }
  await until(() => tablet.commands().length === 4, 'four arrow keys')
  assert.deepEqual(ids(tablet), ['mcdu1.up', 'mcdu1.down', 'mcdu1.right', 'mcdu1.left'])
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
