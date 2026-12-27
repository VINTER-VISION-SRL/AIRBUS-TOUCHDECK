import type { Screens } from '../shared/mcdu.ts'
import { h, memory } from './dom.ts'

type Source = NonNullable<Screens['windows']>[number]
type Part = { x: number; y: number; width: number; height: number }

const HOW_TO = `To see this screen here, pop it out on the PC:
1. Hold the right Alt key and click the screen of this MCDU in the cockpit.
2. Leave the new window open. Other windows may cover it, but do not minimise it.
3. Tap here and choose the window. If it shows other displays, too, you can frame this one.
No new window? Hold right Alt first, beside the screen. Then move onto the screen and click.`
const CHOOSE = `Tap here and choose the window that shows this MCDU.
Not there? On the PC, hold the right Alt key and click the screen of this MCDU in the cockpit.`
const DARK = 'The screen is dark. Is the MCDU on, and bright enough (BRT)?'
const SILENT = 'The PC does not answer. Trying again …'

/** The simulator needs a moment to show what a key has done. For so long the pictures follow each other fast. */
const BUSY_MS = 5_000

/** The window that each unit shows, as `<id> <title>`, or NONE when the user wants none of them. */
const NONE = '-'
const chosen = [memory.get('mcdu1') ?? '', memory.get('mcdu2') ?? '']
/** The part of its window that each unit shows: `<x> <y> <width> <height>` as fractions of the picture. Empty for all. */
const frames = [memory.get('mcdu1frame') ?? '', memory.get('mcdu2frame') ?? '']
function choose(unit: number, choice: string, frame = '') {
  chosen[unit - 1] = choice
  frames[unit - 1] = frame
  memory.set(`mcdu${unit}`, choice)
  memory.set(`mcdu${unit}frame`, frame)
}
const idOf = (choice = '') => /^\d+/.exec(choice)?.[0]

/**
 * Finds the window of a unit: the one it had last, else one with the same title, because the next flight has new windows,
 * else the next one that is called MCDU. Only a unit that shows a part of its window shares it with the other one.
 */
function findWindow(unit: number, windows: Source[]) {
  const found = chosen.map((choice) => windows.find(({ id }) => id === idOf(choice)))
  chosen.forEach((choice, i) => {
    if (found[i] || choice === NONE) return
    const rank = ({ title }: Source) => [choice.endsWith(` ${title}`), /MCDU/i.test(title)].indexOf(true)
    const [next] = windows
      .filter((one) => rank(one) >= 0 && (frames[i] || !found.includes(one)))
      .sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title))
    if (!next) return
    found[i] = next
    choose(i + 1, `${next.id} ${next.title}`, frames[i])
  })
  return found[unit - 1]
}

/** Where a picture is lit, and whether that is the whole display: something large that is lit up to its corners. */
function litPart({ data, width, height }: ImageData): (Part & { whole: boolean }) | undefined {
  const lit = (x: number, y: number) => {
    const at = 4 * (y * width + x)
    return (data[at] ?? 0) + (data[at + 1] ?? 0) + (data[at + 2] ?? 0) > 24
  }
  let [left, top, right, bottom] = [width, height, -1, -1]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (lit(x, y)) {
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = y
      }
  if (right < 0) return
  const part = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }
  // Its corners may be round.
  const inset = Math.ceil(part.width / 40)
  const corners = [left + inset, right - inset].flatMap((x) => [lit(x, top + inset), lit(x, bottom - inset)])
  return { ...part, whole: part.width > width / 2 && part.height > height / 2 && corners.every(Boolean) }
}

/** 14 lines with 24 characters, like the real one. */
const mockScreen = (unit: number) =>
  [
    `MCDU ${unit}   MOCK`.padStart(18),
    ...[1, 2, 3, 4, 5, 6].flatMap((line) => ['', `<LINE ${line}          LINE ${line}>`]),
    'NOT A REAL MCDU'.padStart(20),
  ].join('\n')

const get = (path: string, etag = '') =>
  fetch(path, {
    cache: 'no-store',
    headers: etag ? { 'if-none-match': etag } : {},
    signal: AbortSignal.timeout(10_000),
  })

/**
 * Asks which part of a window a unit shows, because the A320neo has all its displays in one picture. The answer is a
 * frame like in `frames`, or undefined when the user has changed their mind.
 */
const askFrame = (unit: number, id: string) =>
  new Promise<string | undefined>((done) => {
    const words = h('p', {}, `Draw a frame around the screen of MCDU ${unit}. Black edges do not matter.`)
    const picture = h('img', { src: `/api/mcdu/${id}`, alt: 'The window on the PC' })
    const line = h('div', { class: 'frame', hidden: true })
    const sheet = h('div', { class: 'sheet' }, picture, line)
    const use = h('button', { value: 'part', disabled: true }, 'Use this part')
    const buttons = h('footer', {}, use, h('button', { value: 'all' }, 'Use all of it'), h('button', {}, 'Cancel'))
    const form = h('form', { method: 'dialog' }, words, h('div', { class: 'room' }, sheet), buttons)
    const dialog = h('dialog', { class: 'framing' }, form)
    picture.addEventListener('load', () =>
      sheet.style.setProperty('--shape', `${picture.naturalWidth / picture.naturalHeight}`),
    )
    picture.addEventListener('error', () => {
      words.textContent = 'The PC has no picture of this window. Is it minimised or closed?'
    })

    let frame = ''
    let start = { x: 0, y: 0 }
    const at = ({ clientX, clientY }: PointerEvent) => {
      const box = sheet.getBoundingClientRect()
      const within = (value: number) => Math.min(1, Math.max(0, value))
      return { x: within((clientX - box.x) / box.width), y: within((clientY - box.y) / box.height) }
    }
    sheet.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary) return
      sheet.setPointerCapture(event.pointerId)
      start = at(event)
    })
    sheet.addEventListener('pointermove', (event) => {
      if (!sheet.hasPointerCapture(event.pointerId)) return
      const end = at(event)
      const [left, top] = [Math.min(start.x, end.x), Math.min(start.y, end.y)]
      const [width, height] = [Math.abs(start.x - end.x), Math.abs(start.y - end.y)]
      frame = [left, top, width, height].map((one) => one.toFixed(4)).join(' ')
      use.disabled = Math.min(width, height) < 0.03
      line.hidden = false
      const percent = (one: number) => `${100 * one}%`
      Object.assign(line.style, {
        left: percent(left),
        top: percent(top),
        width: percent(width),
        height: percent(height),
      })
    })

    // What is typed here is not meant for the MCDU.
    dialog.addEventListener('keydown', (event) => event.stopPropagation())
    dialog.addEventListener('close', () => {
      dialog.remove()
      const answers: Record<string, string> = { part: frame, all: '' }
      done(answers[dialog.returnValue])
    })
    document.body.append(dialog)
    dialog.showModal()
  })

/**
 * The screen of a unit: pictures of the window that the simulator has opened for it on the PC, without the border.
 * It asks for them only while it can be seen. `wake` asks for the next one at once.
 */
export function mcduScreen(unit: number): { el: HTMLElement; wake: () => void } {
  const canvas = h('canvas', { role: 'img', 'aria-label': `Screen of MCDU ${unit}` })
  const pen = canvas.getContext('2d', { willReadFrequently: true })
  const words = h('p')
  const mock = h('pre', {}, mockScreen(unit))
  const pick = h('button', {
    type: 'button',
    class: 'pick',
    'aria-label': `Choose the window of MCDU ${unit}`,
    hidden: true,
  })
  const el = h('div', { class: 'glass' }, words, pick)

  let windows: Source[] = []
  /** The window of this unit was there when the PC was asked last. */
  let listed = false
  /** Names the picture that is shown. */
  let etag = ''
  /** Where the display was in the last picture that has shown all of it, for each window and size. */
  const parts = new Map<string, Part>()

  const show = (what: HTMLElement) => {
    if (el.firstChild !== what) el.firstChild?.replaceWith(what)
  }
  const say = (text: string) => {
    if (words.textContent !== text) words.textContent = text
    show(words)
    etag = ''
  }

  /** Asks which windows there are. Like `ask`, it returns how long to wait before the next question. */
  const list = async () => {
    const answer: Screens = await (await get('/api/mcdu')).json()
    windows = answer.windows ?? []
    pick.hidden = !windows.length
    listed = !!findWindow(unit, windows)
    if (answer.mock) {
      show(mock)
      return 60_000
    }
    if (listed) return 0
    say(answer.problem ?? (windows.length ? CHOOSE : HOW_TO))
    return 1_000
  }
  const draw = (id: string, picture: ImageBitmap) => {
    const frame = frames[unit - 1] || '0 0 1 1'
    const [x = 0, y = 0, width = 1, height = 1] = frame
      .split(' ')
      .map((one, i) => Math.round(Number(one) * (i % 2 ? picture.height : picture.width)))
    Object.assign(canvas, { width, height })
    pen?.drawImage(picture, -x, -y)
    const lit = pen && litPart(pen.getImageData(0, 0, width, height))
    const key = `${id} ${picture.width} ${picture.height} ${frame}`
    if (lit?.whole) parts.set(key, lit)
    const known = parts.get(key)
    if (!lit && !known) return say(DARK)
    // A display that was lit before is shown dark: the real one does that, too, for a moment before a new page.
    const part = known ?? { x: 0, y: 0, width, height }
    Object.assign(canvas, { width: part.width, height: part.height })
    pen?.drawImage(picture, -x - part.x, -y - part.y)
    show(canvas)
  }
  const ask = async () => {
    if (!listed || !idOf(chosen[unit - 1])) {
      const wait = await list()
      if (wait) return wait
    }
    const id = idOf(chosen[unit - 1]) ?? ''
    const answer = await get(`/api/mcdu/${id}`, etag)
    if (answer.headers.get('content-type') === 'image/png') {
      etag = answer.headers.get('etag') ?? ''
      const picture = await createImageBitmap(await answer.blob())
      draw(id, picture)
      picture.close()
    } else if (answer.status !== 304) {
      say(((await answer.json()) as Screens).problem ?? SILENT)
      listed = false
      return 1_000
    }
    return performance.now() - pressed < BUSY_MS ? 100 : 500
  }

  let pressed = Number.NEGATIVE_INFINITY
  let endPause = () => {}
  const pause = (ms: number) =>
    new Promise<void>((done) => {
      const timer = setTimeout(done, ms)
      endPause = () => {
        clearTimeout(timer)
        done()
      }
    })
  const wake = () => {
    pressed = performance.now()
    endPause()
  }

  let seen = false
  let running = false
  const run = async () => {
    if (running) return
    running = true
    while (seen) {
      const wait = document.hidden
        ? 1_000
        : await ask().catch(() => {
            say(SILENT)
            listed = false
            return 2_000
          })
      await pause(wait)
    }
    running = false
  }
  new IntersectionObserver((entries) => {
    seen = entries.at(-1)?.isIntersecting ?? false
    if (seen) run()
  }).observe(el)

  pick.addEventListener('click', async () => {
    await list().catch(() => {})
    const option = (source?: Source) => {
      const button = h(
        'button',
        { type: 'button', 'aria-pressed': String(!!source && source.id === idOf(chosen[unit - 1])) },
        ...(source
          ? [h('img', { src: `/api/mcdu/${source.id}`, alt: '' }), source.title || 'Window without a name']
          : ['None of these']),
      )
      button.addEventListener('click', async () => {
        choice.remove()
        const frame = source && (await askFrame(unit, source.id))
        if (source && frame === undefined) return
        // The other unit looks for another one then, unless one of them shows only a part.
        const other = 3 - unit
        if (source && !frame && !frames[other - 1] && source.id === idOf(chosen[other - 1])) choose(other, '')
        choose(unit, source ? `${source.id} ${source.title}` : NONE, frame)
        etag = ''
        wake()
      })
      return button
    }
    const choice = h(
      'div',
      { class: 'windows', role: 'group', 'aria-label': `Windows for MCDU ${unit}` },
      ...windows.map(option),
      option(),
    )
    el.querySelector('.windows')?.remove()
    if (windows.length) el.append(choice)
  })

  return { el, wake }
}
