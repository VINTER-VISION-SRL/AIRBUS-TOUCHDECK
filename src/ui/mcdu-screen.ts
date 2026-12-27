import type { OpenScreen, Screens } from '../shared/mcdu.ts'
import { h } from './dom.ts'

type Source = NonNullable<Screens['windows']>[number]
type Part = { x: number; y: number; width: number; height: number }

const SILENT = 'The PC does not answer. Trying again …'

/** The simulator needs a moment to show what a key has done. For so long the pictures follow each other fast. */
const BUSY_MS = 5_000
/** So often the page asks which window a unit has, because another tablet can change it. */
const LIST_MS = 5_000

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

/** 14 lines with 24 characters, like a real MCDU. */
const mockScreen = (title: string) => {
  const middle = (text: string) => text.padStart((24 + text.length) >> 1)
  return [
    middle(`${title}   MOCK`),
    ...[1, 2, 3, 4, 5, 6].flatMap((line) => ['', `<LINE ${line}          LINE ${line}>`]),
    middle('NOT A REAL SCREEN'),
  ].join('\n')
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
    const side = unit.endsWith('1') ? ' It is the left one.' : unit.endsWith('2') ? ' It is the right one.' : ''
    const words = h('p', {}, `Tap the screen of ${title} in this picture.${side}`)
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
      words.textContent = 'The PC does not have this picture any more. Cancel, then try again.'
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
  const mock = h('pre', {}, mockScreen(title))
  const words = h('p', { role: 'status' })
  const open = h(
    'button',
    { type: 'button', class: 'open', 'aria-label': `Show the screen of ${title}` },
    'Show the screen',
  )
  const tap = h('button', { type: 'button' }, 'Tap it in the cockpit')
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
  /** This tablet has asked for the screen. Then it goes on by itself when the PC needs the help of the user. */
  let asked = false
  /** The number of the picture of the cockpit in which the user can tap the screen. */
  let cockpit: number | undefined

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
  const take = ({ windows: all = [], units, job, problem, mock: isMock }: Screens) => {
    windows = all
    own = units?.[unit] ?? ''
    if (isMock) {
      show(mock)
      return 60_000
    }
    const goOn = asked
    if (!job?.running) asked = false
    if (own) return 0
    if (problem) say(problem)
    else if (job?.running) {
      say(job.unit === unit ? job.text : 'The PC is busy with another screen.')
      return 500
    } else {
      const failed = job?.unit === unit ? job : undefined
      cockpit = failed?.cockpit
      say(
        failed?.text || `The PC brings the real screen here. ${title} must be switched on.`,
        open,
        ...(cockpit ? [tap] : []),
        ...(windows.length ? [other] : []),
      )
      if (goOn) tapCockpit()
    }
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
    if (!lit && !known) return say(`The screen is dark. Is ${title} on, and bright enough?`, other)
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
    seen = entries.at(-1)?.isIntersecting ?? false
    if (seen) run()
  }).observe(el)

  open.addEventListener('click', () => want({ unit }))
  tap.addEventListener('click', tapCockpit)
  other.addEventListener('click', choose)
  pick.addEventListener('click', choose)
  return { el, wake }
}
