import type { ControlDef } from '../../shared/protocol.ts'
import { h } from '../dom.ts'
import { claim, type Point } from './claim.ts'
import { blank, format, frame, label, type MakeControl, readout, type Send, type Shown } from './control.ts'
import { numbers } from './number.ts'
import { positions } from './positions.ts'
import { describe } from './slider.ts'

/**
 * A handle in a slot. Its place goes from 0, the first state or `max`, to 1, the last state or `min`.
 * `placeAt` is the place that a finger means at a height of the slot, from 0 at the top to 1 at the bottom.
 */
export function sliding(
  def: ControlDef,
  send: Send,
  slot: HTMLElement,
  placeAt: (y: number) => number,
  changed: (state: Shown, now?: number, wanted?: number) => void,
) {
  const { states, value: spec = {} } = def
  const { min = 0, max = 100, step = 1 } = spec
  const last = states ? states.length - 1 : Math.round((max - min) / step)
  // On a real panel the first state can stand at the bottom.
  const down = placeAt(1) < placeAt(0) ? -1 : 1

  let state: Shown = { value: null }
  let aimed: number | undefined
  const position = positions(def, send)
  const number = numbers(def, send, () => draw())
  const place = (steps: number) => Math.min(1, Math.max(0, steps / last))
  const placeOf = (value: unknown) => (typeof value === 'number' ? place((max - value) / step) : undefined)
  const draw = () => {
    const now = states && position.at >= 0 ? place(position.at) : placeOf(state.value)
    changed(state, now, aimed === undefined ? placeOf(number.wanted) : place(aimed))
  }

  for (const [name, value] of Object.entries({
    role: 'slider',
    tabindex: '0',
    'aria-label': def.label,
    'aria-orientation': 'vertical',
  }))
    slot.setAttribute(name, value)
  // The handle follows the finger as a ghost. Letting go sends the place, so passing a detent sends nothing.
  claim(slot, (finger) => {
    // Measured once, so that the place follows the finger alone, whatever else moves on the page.
    const { top, height } = slot.getBoundingClientRect()
    const aim = ({ clientY }: Point) => {
      aimed = Math.min(last, Math.max(0, Math.round(placeAt((clientY - top) / height) * last)))
      draw()
    }
    aim(finger)
    return {
      move: aim,
      up(event, cancelled) {
        if (!cancelled) aim(event)
        const target = aimed ?? 0
        aimed = undefined
        if (!cancelled) {
          if (states) position.go(target)
          else number.to(max - target * step)
        }
        draw()
      },
    }
  })
  slot.onkeydown = (event) => {
    const up = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key]
    if (!up) return
    event.preventDefault()
    if (states) position.step(up === down ? -1 : 1)
    else number.turn(up * Math.max(1, Math.round(last / 20)))
  }

  return (next: Shown) => {
    state = next
    position.show(state)
    number.update(state)
    draw()
    const up = down > 0 ? last - position.at : position.at
    describe(
      slot,
      states ? { min: 0, max: last, now: position.at < 0 ? null : up } : { min, max, now: state.value },
      typeof state.value === 'number'
        ? `${format(def, state.value)} ${spec.unit ?? ''}`.trim()
        : (state.value ?? 'not reported'),
    )
  }
}

/** Detents stand in the order of `states`, and numbers from `max` down, so that up is more, as on the knobs. */
export const lever: MakeControl = (def, send) => {
  const { states, value: { min = 0, max = 100, step = 1 } = {} } = def
  const rows = states ? states.length : 5
  const { el, word, show } = frame(def, 'div')
  const glass = states ? undefined : readout(def, word)

  const handle = h('span', { class: 'handle' })
  const ghost = h('span', { class: 'handle ghost' })
  const middle = max - Math.round((max - min) / step / 2) * step
  const marks = states ?? [max, middle, min].map((value) => format(def, value))
  const slot = h(
    'div',
    { class: states ? 'slot' : 'slot scale' },
    ...marks.map((mark) => h('span', { class: 'mark' }, mark)),
    handle,
    ghost,
    blank(),
  )
  slot.style.setProperty('--rows', String(rows))

  const place = (el: HTMLElement, at: number | undefined) => {
    el.hidden = at === undefined
    if (at !== undefined) el.style.setProperty('--at', String(at))
  }
  const update = sliding(
    def,
    send,
    slot,
    // The middle of the first and of the last row are the ends of the travel.
    (y) => (y * rows - 0.5) / (rows - 1),
    (state, now, wanted) => {
      show(state)
      place(handle, now)
      place(ghost, wanted)
      glass?.show(state, wanted === undefined ? undefined : max - wanted * (max - min))
    },
  )
  el.append(label(def), h('div', { class: 'body' }, ...(glass ? [glass.el] : []), slot), ...(glass ? [] : [word]))
  return { el, update }
}
