import type { ControlDef } from '../shared/protocol.ts'
import { h } from './dom.ts'
import { mcduScreen } from './mcdu-screen.ts'
import type { MakeElement } from './pages.ts'

/** What is engraved on the real keys, where it is not the name of the key. The stylesheet draws the arrows. */
const LEGENDS: Record<string, string> = {
  FPLN: 'F-PLN',
  RADNAV: 'RAD\nNAV',
  FUEL: 'FUEL\nPRED',
  SEC: 'SEC\nF-PLN',
  ATC: 'ATC\nCOMM',
  MENU: 'MCDU\nMENU',
  AIRPORT: 'AIR\nPORT',
  DOT: '.',
  PLUSMINUS: '+/−',
  SLASH: '/',
  LEFT: '',
  UP: '',
  DOWN: '',
  RIGHT: '',
}

const FUNCTIONS = 'DIR PROG PERF INIT DATA  BRT FPLN RADNAV FUEL SEC ATC MENU DIM'.split(' ')
const ARROWS = 'AIRPORT  LEFT UP RIGHT DOWN'.split(' ')
const NUMBERS = [...'123456789', 'DOT', '0', 'PLUSMINUS']
const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'SLASH', 'SP', 'OVFY', 'CLR']

/** Line keys are called `L1` or `LSK1L`. */
const nameOf = ({ label }: ControlDef) => label.toUpperCase().replace(/^LSK([1-6])([LR])$/, '$2$1')

/** So far a finger must move over the screen to mean a key. */
const SWIPE_PX = 30

/** The unit that was touched last. It gets what is typed on a physical keyboard. */
let last: HTMLElement | undefined

/** A finger that moves over the screen presses a key. Up and down take the text along, as the arrows of the real unit do. */
function swipe(glass: HTMLElement, press: (key: string) => void) {
  let from: PointerEvent | undefined
  glass.addEventListener('pointerdown', (event) => {
    const isScreen = (event.target as Element).matches('canvas, pre, .pick')
    from = isScreen && event.pointerType !== 'mouse' ? event : undefined
  })
  glass.addEventListener('pointerup', (event) => {
    if (event.pointerId !== from?.pointerId) return
    const [x, y] = [event.clientX - from.clientX, event.clientY - from.clientY]
    from = undefined
    if (Math.hypot(x, y) < SWIPE_PX) return
    if (Math.abs(x) > Math.abs(y)) press(x < 0 ? 'RIGHT' : 'LEFT')
    else press(y < 0 ? 'UP' : 'DOWN')
  })
}

/** Lays one unit out like the real one: lamps and screen between the line keys, below them all other keys. */
export function mcdu(defs: ControlDef[], make: MakeElement): HTMLElement {
  const known = new Map(defs.map((def) => [nameOf(def), def]))
  const others = new Set(defs)

  const place = (name: string): HTMLElement => {
    const def = known.get(name)
    // A missing key leaves its place empty, so that the others stay where the hand expects them.
    if (!def) return h('span')
    others.delete(def)
    const el = make(def)
    if (def.type !== 'button') return el
    el.dataset.key = name
    const line = /^[LR]([1-6])$/.exec(name)?.[1]
    if (line) el.style.setProperty('--line-number', line)
    const legend = line ? '−' : LEGENDS[name]
    if (legend !== undefined) el.querySelector('.label')?.replaceChildren(legend)
    return el
  }
  const pad = (kind: string, names: string[]) =>
    names.some((name) => known.has(name)) ? [h('div', { class: `pad ${kind}` }, ...names.map(place))] : []
  const lines = (side: string) =>
    pad(
      'lines',
      [1, 2, 3, 4, 5, 6].map((line) => side + line),
    )

  const side = /^mcdu(\d)/.exec(defs[0]?.id ?? '')?.[1] ?? '1'
  // Units without line keys have no screen of their own.
  const screen = known.has('L1') ? mcduScreen(`mcdu${side}`, `MCDU ${side}`) : undefined
  // The stylesheet shows it where only one unit has room.
  const other = `MCDU ${side === '1' ? 2 : 1}`
  const swap = h('button', { type: 'button', class: 'swap', 'aria-label': `Show ${other}` }, other)
  const unit = h('div', { class: 'mcdu' }, swap, ...pad('strip', ['FM1', 'IND', 'RDY', 'DASH', 'FM2']))
  if (screen) {
    swipe(screen.el, (key) => unit.querySelector<HTMLElement>(`[data-key="${key}"]`)?.click())
    unit.append(
      h(
        'div',
        { class: 'screen' },
        ...pad('edge', ['FAIL', 'FM']),
        ...lines('L'),
        screen.el,
        ...lines('R'),
        ...pad('edge', ['MCDU MENU']),
      ),
    )
  }
  unit.append(
    ...pad('functions', FUNCTIONS),
    h(
      'div',
      { class: 'lower' },
      h('div', { class: 'half' }, ...pad('arrows', ARROWS), ...pad('numbers', NUMBERS)),
      ...pad('letters', LETTERS),
    ),
  )
  if (others.size) unit.append(h('div', { class: 'controls' }, ...[...others].map((def) => make(def))))
  swap.addEventListener('click', (event) => {
    // It is not meant for this unit.
    event.stopPropagation()
    const page = unit.closest('.page')
    const units = [...(page?.querySelectorAll('.mcdu') ?? [])]
    const next = (units.indexOf(unit) + 1) % units.length
    page?.scrollTo({ left: next * page.clientWidth, behavior: 'instant' })
  })
  unit.addEventListener('click', () => {
    last = unit
    screen?.wake()
  })
  return unit
}

/** Of two names the unit has only one. */
const TYPED: Record<string, string> = {
  Enter: 'ENT',
  Escape: 'ESC',
  '.': 'DOT',
  '/': 'SLASH',
  ' ': 'SP',
  '+': 'PLUSMINUS',
  '-': 'PLUSMINUS',
  Backspace: 'BACKSPACE CLR',
  Delete: 'BACKSPACE CLR',
  ArrowUp: 'UP',
  ArrowDown: 'DOWN',
  ArrowLeft: 'LEFT',
  ArrowRight: 'RIGHT',
}

/** Presses the key on this page that belongs to a key of a physical keyboard. */
export function typeOn(page: HTMLElement, event: KeyboardEvent) {
  // Enter opens a page or a section that has the focus.
  if (event.key === 'Enter' && (event.target as Element).closest('.rail, .bar')) return
  const names = TYPED[event.key] ?? (event.key.length === 1 ? event.key.toUpperCase() : '')
  // Of several units only those that can be seen.
  const units = [...page.querySelectorAll<HTMLElement>('.mcdu')].filter((unit) => {
    const { left, right } = unit.getBoundingClientRect()
    return left < innerWidth && right > 0
  })
  const unit = units.find((unit) => unit === last) ?? units[0] ?? page
  const [key] = names
    .split(' ')
    .flatMap((name) => unit.querySelector<HTMLElement>(`[data-key="${CSS.escape(name)}"]`) ?? [])
  if (!key) return
  event.preventDefault()
  key.click()
}
