import type { ControlDef } from '../shared/protocol.ts'
import { h } from './dom.ts'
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

const LINES = [1, 2, 3, 4, 5, 6]
const FUNCTIONS = [...'DIR PROG PERF INIT DATA'.split(' '), '', ...'FPLN RADNAV FUEL SEC ATC MENU AIRPORT'.split(' ')]
const ARROWS = ['LEFT', 'UP', 'RIGHT', 'DOWN']
const NUMBERS = [...'123456789', 'DOT', '0', 'PLUSMINUS']
const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'SLASH', 'SP', 'OVFY', 'CLR']

/** Lays the keys of one unit out like the real one, turned to landscape: screen and numbers left, letters right. */
export function mcdu(defs: ControlDef[], make: MakeElement): HTMLElement {
  const keys = new Map(defs.flatMap((def) => (def.type === 'button' ? [[nameOf(def), def]] : [])))
  const others = new Set(defs)

  const key = (name: string): HTMLElement => {
    const def = keys.get(name)
    // A missing key leaves its place empty, so that the others stay where the hand expects them.
    if (!def) return h('span')
    others.delete(def)
    const el = make(def)
    el.dataset.key = name
    const legend = /^[LR][1-6]$/.test(name) ? '−' : LEGENDS[name]
    if (legend !== undefined) el.querySelector('.label')?.replaceChildren(legend)
    return el
  }
  const pad = (kind: string, names: string[]) =>
    names.some((name) => keys.has(name)) ? [h('div', { class: `pad ${kind}` }, ...names.map(key))] : []

  const right = [...pad('functions', FUNCTIONS), ...pad('letters', LETTERS)]
  const below = [...pad('numbers', NUMBERS), ...pad('arrows', ARROWS)]
  // Line keys belong to a screen, and make the left half the higher one. The rest then fits better under the letters.
  const lined = keys.has('L1')
  const screen = h(
    'div',
    { class: 'screen' },
    ...pad(
      'lines',
      LINES.map((line) => `L${line}`),
    ),
    h('p', { class: 'glass' }, 'The simulator does not share this picture. Read the screen in the cockpit.'),
    ...pad(
      'lines',
      LINES.map((line) => `R${line}`),
    ),
  )
  const rest = others.size ? [h('div', { class: 'controls' }, ...[...others].map(make))] : []
  if (lined) right.push(...rest)
  return h(
    'div',
    { class: 'mcdu' },
    h('div', { class: 'half' }, ...(lined ? [screen] : rest), h('div', { class: 'row' }, ...below)),
    ...(right.length ? [h('div', { class: 'half' }, ...right)] : []),
  )
}

/** Line keys are called `L1` or `LSK1L`. */
const nameOf = ({ label }: ControlDef) => label.toUpperCase().replace(/^LSK([1-6])([LR])$/, '$2$1')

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

/** Presses the key of the unit on this page that belongs to a key of a physical keyboard. */
export function typeOn(page: HTMLElement, event: KeyboardEvent) {
  // Enter opens a page or a section that has the focus.
  if (event.key === 'Enter' && (event.target as Element).closest('.rail, .bar')) return
  const names = TYPED[event.key] ?? (event.key.length === 1 ? event.key.toUpperCase() : '')
  const [key] = names
    .split(' ')
    .flatMap((name) => page.querySelector<HTMLElement>(`[data-key="${CSS.escape(name)}"]`) ?? [])
  if (!key) return
  event.preventDefault()
  key.click()
}
