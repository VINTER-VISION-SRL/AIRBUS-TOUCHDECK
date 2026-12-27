import type { ControlDef, ControlState, Op } from '../../shared/protocol.ts'
import { h } from '../dom.ts'
import type { Ack } from '../link.ts'

/** Sends one operation. `set` without a value means that the next position cannot be known. */
export type Send = (op: Op, argument?: { value?: string | number | undefined; count?: number }) => Promise<Ack | null>

/** A state, and for a knob with `stepFrom` also what its clicks are. */
export interface Shown extends ControlState {
  /** What one click is now. Null means that nobody knows what the knob turns. */
  click?: number | null | undefined
  /** This comes from a tap that the simulator did not follow. */
  tapped?: boolean
}

export interface Control {
  el: HTMLElement
  update(state: Shown): void
}

export type MakeControl = (def: ControlDef, send: Send) => Control

export function format({ value: { decimals, wrap, max } = {} }: ControlDef, value: number): string {
  const rounded = Number(value.toFixed(decimals ?? 2))
  const text = decimals === undefined ? String(rounded) : rounded.toFixed(decimals)
  // Headings and courses always show all their digits.
  const digits = wrap && max !== undefined ? max.toFixed(decimals).length : 0
  return text.padStart(digits, '0').replace('-', '−')
}

const reading = (def: ControlDef, { value }: ControlState) =>
  typeof value === 'number' ? format(def, value) : (value ?? '')

/** Some controls only have lights. They say more than a bare number, and its absence is no missing data. */
const hasPosition = ({ states, value, lights }: ControlDef) => Boolean(states || value || !lights)

/** Why there is no position to show, or nothing when there is one. */
function mark(def: ControlDef, { value, lit }: ControlState): string {
  if (def.capability === 'UNSUPPORTED') return 'UNSUPPORTED'
  if (!hasPosition(def)) return lit ? '' : 'NO DATA'
  if (value !== null) return ''
  return def.capability === 'WRITE' ? 'NO FEEDBACK' : 'NO DATA'
}

/** The state in words. */
const words = (def: ControlDef, state: ControlState) =>
  mark(def, state) || (hasPosition(def) && reading(def, state)) || state.lit?.join(' ') || 'NO LIGHT'

/** Makes a text as narrow as the number of lines allows. */
export function breakUp(text: string, narrowest = 7, most = 3): string {
  const words = text.split(' ')
  for (let width = Math.max(narrowest, ...words.map((word) => word.length)); ; width++) {
    const lines = ['']
    for (const word of words) {
      const line = `${lines.at(-1)} ${word}`.trim()
      if (line.length <= width) lines[lines.length - 1] = line
      else lines.push(word)
    }
    if (lines.length <= most) return lines.join('\n')
  }
}

export const label = (def: ControlDef) => h('span', { class: 'label' }, breakUp(def.label))

/** Stands where the position would be while there is none. */
export const blank = () => h('span', { class: 'blank' }, '---')

/**
 * What every control has: its id, a line of words under it, its accessible name and the mark for missing data.
 * The caller puts the parts into `el`. With a `look` it is a part of a drawn panel.
 */
export function frame(def: ControlDef, tag: 'div' | 'button', look?: string) {
  const { capability, states = [], lights = [], value } = def
  const { unit = '', stepFrom } = value ?? {}
  const sizes = Object.values(stepFrom?.at ?? {})
  const perClick = (size: number) => (sizes.length > 1 ? `±${size} ${unit}` : '')
  // The line has room for each of its texts, so that a new state never moves the neighbours.
  const none = [{ value: null }, { value: null, lit: [] }].map((state) => words(def, state))
  const texts = [...none, ...states, ...sizes.map(perClick), value ? unit : lights.join(' ')]
  const word = h('span', { class: 'word', 'data-texts': texts.join('\n') })
  const el: HTMLElement = h(tag, {
    class: look ? 'part' : `control ${def.type}`,
    'data-look': look ?? false,
    'data-id': def.id,
    'data-capability': capability,
    'aria-disabled': def.ops.length || def.type === 'display' ? false : 'true',
    ...(tag === 'button' ? { type: 'button' } : { role: 'group' }),
  })
  return {
    el,
    word,
    show(state: Shown) {
      const text = words(def, state)
      const click = state.tapped && state.click ? perClick(state.click) : ''
      // A number stands in a window. The line under it names the unit.
      word.textContent = value ? mark(def, state) || click || unit : text
      el.toggleAttribute('data-blank', state.value === null && hasPosition(def))
      el.toggleAttribute('data-click', click !== '')
      const lit = state.lit?.length ? `, lit: ${state.lit.join(', ')}` : ''
      el.setAttribute(
        'aria-label',
        `${def.label}, ${value && state.value !== null ? `${text} ${unit}`.trim() : text}${click && `, ${state.click} ${unit} per click`}${lit}`,
      )
    },
  }
}

/** Lights that a window shows itself: dashes in place of the number, and the dot beside it. */
export const IN_WINDOW = ['DASHES', 'DOT']

/**
 * The window with the reported position. A value the user asked for stands dimmed under it until it is reached,
 * and so does the number that dashes hide.
 */
export function readout(def: ControlDef, ...caption: HTMLElement[]) {
  const { states = [], value: { min, max } = {}, ops, lights } = def
  const digits = h('output', { class: 'digits' })
  const asked = h('span', { class: 'asked' })
  const el = h('span', { class: 'readout', 'aria-hidden': 'true' }, digits, ...caption, ...(ops.length ? [asked] : []))
  const dot = h('span', { class: 'dot' })
  if (lights?.includes('DOT')) el.append(dot)
  const texts = ['---', ...states, ...[min, max].flatMap((n) => (n === undefined ? [] : format(def, n)))]
  let chars = Math.max(...texts.map((text) => text.length))
  return {
    el,
    show(state: ControlState, wanted?: number) {
      const dashed = state.lit?.includes('DASHES')
      const number = reading(def, state)
      const text = (!dashed && number) || '---'
      dot.toggleAttribute('data-lit', state.lit?.includes('DOT') ?? false)
      // A number longer than expected moves the neighbours once, not at every change.
      chars = Math.max(chars, text.length)
      el.style.setProperty('--chars', String(chars))
      // In a font with equal widths the point would tear the number apart.
      const parts = text.split(/(\.)/)
      digits.replaceChildren(...parts.map((part) => (part === '.' ? h('span', { class: 'point' }, '.') : part)))
      asked.textContent = wanted === undefined ? (dashed ? number : '') : format(def, wanted)
    },
  }
}
