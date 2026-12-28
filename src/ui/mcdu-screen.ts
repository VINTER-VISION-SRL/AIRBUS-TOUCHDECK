import type { OpenScreen, Screens } from '../shared/mcdu.ts'
import type { McduText } from '../shared/mcdu-text.ts'
import { h } from './dom.ts'

type Source = NonNullable<Screens['windows']>[number]
type Part = { x: number; y: number; width: number; height: number }

const SILENT = 'The PC does not answer. Trying again …'

/** The simulator needs a moment to show what a key has done. For so long the pictures follow each other fast. */
const BUSY_MS = 5_000
/** So often the page asks which window a unit has, because another tablet can change it. */
const LIST_MS = 5_000
/** Somebody who only passes by on the way to another page does not want this screen. */
const STAY_MS = 600

/** The units whose screens this page has asked for. By itself it asks only once, whatever comes of it. */
const tried = new Set<string>()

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

const get = (path: string, etag = '') =>
  fetch(path, {
    cache: 'no-store',
    headers: etag ? { 'if-none-match': etag } : {},
    signal: AbortSignal.timeout(10_000),
  })

const send = (request: OpenScreen) =>
  fetch('/api/mcdu/open', { method: 'POST', body: JSON.stringify(request), signal: AbortSignal.timeout(10_000) })

/** Shows the cockpit as it is on the PC. The answer is the place where the user taps the screen, if they do. */
const askPlace = (unit: string, title: string, cockpit: number) =>
  new Promise<{ x: number; y: number } | undefined>((done) => {
    const side = unit.endsWith('1') ? ', the left one' : unit.endsWith('2') ? ', the right one' : ''
    const words = h('p', {}, `Tap the screen of ${title}${side}.`)
    const picture = h('img', { src: `/api/mcdu/cockpit?${cockpit}`, alt: 'The cockpit on the PC' })
    const cancel = h('footer', {}, h('button', { class: 'cancel' }, 'Cancel'))
    const form = h('form', { method: 'dialog' }, words, h('div', { class: 'room' }, picture), cancel)
    const dialog = h('dialog', { class: 'cockpit' }, form)
    let place: { x: number; y: number } | undefined
    picture.addEventListener('click', ({ offsetX, offsetY }) => {
      if (!picture.naturalWidth) return
      place = { x: Math.min(1, offsetX / picture.clientWidth), y: Math.min(1, offsetY / picture.clientHeight) }
      dialog.close()
    })
    picture.addEventListener('error', () => {
      words.textContent = 'The PC does not have this picture any more.'
    })
    // What is typed here is not meant for an MCDU.
    dialog.addEventListener('keydown', (event) => event.stopPropagation())
    dialog.addEventListener('close', () => {
      dialog.remove()
      done(place)
    })
    document.body.append(dialog)
    dialog.showModal()
  })

/** The real screen of a display, by its id and its name for the user: pictures of the window that the PC has opened for it,
 *  without the border. It asks for them only while it can be seen. `wake` asks for the next one at once. */
export function mcduScreen(unit: string, title: string): { el: HTMLElement; wake: () => void } {
  const canvas = h('canvas', { role: 'img', 'aria-label': `Screen of ${title}` })
  const pen = canvas.getContext('2d', { willReadFrequently: true })
  const mock = h('pre')
  const lines = h('pre')
  let printed = ''
  const words = h('p', { role: 'status' })
  const open = h(
    'button',
    { type: 'button', class: 'open', 'aria-label': `Show the screen of ${title}` },
    'Show the screen',
  )
  const view = h('img', { alt: '' })
  const tap = h(
    'button',
    { type: 'button', class: 'view', 'aria-label': `Tap the screen of ${title} in the cockpit` },
    view,
  )
  const other = h('button', { type: 'button' }, 'Choose a window')
  const start = h('div', { class: 'start' }, words, open, tap, other)
  const pick = h('button', { type: 'button', class: 'pick', 'aria-label': `Choose the window of ${title}` })
  const el = h('div', { class: 'glass' }, start, pick)

  let windows: Source[] = []
  /** The number of the window that this unit has on the PC. */
  let own = ''
  /** When the PC was asked last which window that is. */
  let listed = Number.NEGATIVE_INFINITY
  /** Names the picture that is shown. */
  let etag = ''
  /** Where the display was in the last picture that has shown all of it, for each window and size. */
  const parts = new Map<string, Part>()
  /** What the PC shall do. It goes out with the next question. */
  let wish: OpenScreen | undefined
  /** The user has asked for the screen here. Then the cockpit opens by itself when the PC needs help. */
  let asked = false
  /** The number of the picture of the cockpit in which the user can tap the screen. */
  let cockpit: number | undefined
  /** Since when the user looks at this screen. */
  let since = 0

  const show = (what: HTMLElement) => {
    if (el.firstChild !== what) el.firstChild?.replaceWith(what)
    pick.hidden = what !== canvas
  }
  const say = (text: string, ...buttons: HTMLElement[]) => {
    if (words.textContent !== text) words.textContent = text
    for (const button of [open, tap, other]) button.hidden = !buttons.includes(button)
    show(start)
    etag = ''
  }
  say('')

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
  const want = (request: OpenScreen) => {
    wish = request
    tried.add(unit)
    asked = request.window === undefined
    endPause()
  }

  const tapCockpit = async () => {
    const place = cockpit && (await askPlace(unit, title, cockpit))
    if (place) want({ unit, ...place })
  }
  const choose = () => {
    const option = (source?: Source) => {
      const id = source?.id ?? ''
      const button = h(
        'button',
        { type: 'button', 'aria-pressed': String(id === own) },
        ...(source ? [h('img', { src: `/api/mcdu/${id}`, alt: '' }), source.title || 'Window without a name'] : []),
        ...(source ? [] : ['None of these']),
      )
      button.addEventListener('click', () => {
        choice.remove()
        want({ unit, window: id })
      })
      return button
    }
    const back = h('button', { type: 'button' }, 'Back')
    back.addEventListener('click', () => choice.remove())
    const choice = h(
      'div',
      { class: 'windows', role: 'group', 'aria-label': `Windows for ${title}` },
      back,
      ...windows.map(option),
      option(),
    )
    el.querySelector('.windows')?.remove()
    el.append(choice)
  }

  /** Shows how far the PC is. Like `ask`, it returns how long to wait before the next question. */
  /** Every character gets a cell of its own, so an arrow from another font moves nothing. */
  const print = (rows: McduText) => {
    const now = JSON.stringify(rows)
    if (now !== printed)
      lines.replaceChildren(
        ...rows.map((row) => {
          const cells = row.flatMap(({ text, colour, small }) =>
            [...text].map((sign) => h('span', { class: small ? `${colour} small` : colour }, sign)),
          )
          return h('div', { role: 'img', 'aria-label': row.map(({ text }) => text).join('') }, ...cells)
        }),
      )
    printed = now
    show(lines)
  }

  const take = ({ windows: all = [], units, jobs, ready, cold, problem, text, mock: isMock }: Screens) => {
    windows = all
    own = units?.[unit] ?? ''
    if (text) {
      const rows = text[unit]
      if (!rows) say(`${title} has not sent its screen yet.`)
      else if (rows.flat().some((run) => run.text.trim())) print(rows)
      else say(`The screen of ${title} is dark.`)
      return 200
    }
    if (isMock) {
      mock.textContent = isMock[unit] ?? ''
      show(mock)
      return 200
    }
    const job = jobs?.[unit]
    const goOn = asked
    if (!job?.running) asked = false
    if (own) return 0
    if (problem) {
      say(problem)
      return 1_000
    }
    if (job?.running) {
      say(job.text)
      return 500
    }
    if (ready && !cold && !tried.has(unit)) {
      if (performance.now() - since < STAY_MS) return STAY_MS
      tried.add(unit)
      wish = { unit }
      return 1
    }
    if (cockpit !== job?.cockpit) {
      cockpit = job?.cockpit
      if (cockpit) view.src = `/api/mcdu/cockpit?${cockpit}`
    }
    const none = ready ? `The screen of ${title} is not open on the PC.` : 'The simulator is not ready.'
    say(
      cold ? `${title} has no power.` : (job?.text ?? none),
      open,
      ...(cockpit ? [tap] : []),
      ...(windows.length ? [other] : []),
    )
    if (goOn && cockpit) tapCockpit()
    return 1_000
  }
  const draw = (id: string, picture: ImageBitmap) => {
    const { width, height } = picture
    Object.assign(canvas, { width, height })
    pen?.drawImage(picture, 0, 0)
    const lit = pen && litPart(pen.getImageData(0, 0, width, height))
    const key = `${id} ${width} ${height}`
    if (lit?.whole) parts.set(key, lit)
    const known = parts.get(key)
    if (!lit && !known) return say(`The screen of ${title} is dark.`, other)
    // A display that was lit before is shown dark: the real one does that, too, for a moment before a new page.
    const part = known ?? { x: 0, y: 0, width, height }
    Object.assign(canvas, { width: part.width, height: part.height })
    pen?.drawImage(picture, -part.x, -part.y)
    show(canvas)
  }
  const ask = async () => {
    if (wish || !own || performance.now() - listed > LIST_MS) {
      const request = wish
      wish = undefined
      const wait = take(await (await (request ? send(request) : get('/api/mcdu'))).json())
      if (wait) return wait
      listed = performance.now()
    }
    const id = own
    const answer = await get(`/api/mcdu/${id}`, etag)
    if (answer.headers.get('content-type') === 'image/png') {
      etag = answer.headers.get('etag') ?? ''
      const picture = await createImageBitmap(await answer.blob())
      draw(id, picture)
      picture.close()
    } else if (answer.status !== 304) {
      say(((await answer.json()) as Screens).problem ?? SILENT)
      listed = Number.NEGATIVE_INFINITY
      return 1_000
    }
    return performance.now() - pressed < BUSY_MS ? 100 : 500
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
            listed = Number.NEGATIVE_INFINITY
            return 2_000
          })
      await pause(wish ? 0 : wait)
    }
    running = false
  }
  new IntersectionObserver((entries) => {
    const now = entries.at(-1)?.isIntersecting ?? false
    if (now && !seen) since = performance.now()
    seen = now
    if (seen) run()
  }).observe(el)

  open.addEventListener('click', () => want({ unit }))
  tap.addEventListener('click', tapCockpit)
  other.addEventListener('click', choose)
  pick.addEventListener('click', choose)
  return { el, wake }
}
