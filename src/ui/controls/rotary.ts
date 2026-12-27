import type { ControlDef } from '../../shared/protocol.ts'
import { h } from '../dom.ts'
import { claim, type Point } from './claim.ts'
import { format, frame, label, type MakeControl, readout, type Send, type Shown } from './control.ts'
import { numbers } from './number.ts'
import { describe } from './slider.ts'
import { stepsPerNotch } from './steps.ts'

const NOTCH_PX = 14
const HOLD_MS = 400
const REPEAT_MS = 100

/** A tap on a knob is one click up or down, repeated while the finger holds, or it does something else once. */
export type Tap = 1 | -1 | (() => void)

const upperOrLower = (down: Point, knob: HTMLElement): Tap => {
  const { top, height } = knob.getBoundingClientRect()
  return down.clientY < top + height / 2 ? 1 : -1
}

/**
 * A knob without its drawing. A drag up or down turns it, so do the arrow keys, and `tapAt` says what a tap does where.
 * `keys` are PUSH and PULL. `changed` hears each new state, and each value that the user asks for.
 */
export function turning(
  def: ControlDef,
  send: Send,
  changed: (state: Shown, wanted?: number) => void,
  tapAt: (down: Point, knob: HTMLElement) => Tap = upperOrLower,
  /** What a drag up does. A knob goes up, but a trim wheel rolls forward, and that is nose down. */
  up: 1 | -1 = 1,
) {
  const { ops, value: spec } = def
  let state: Shown = { value: null }
  const number = numbers(def, send, () => changed(state, number.wanted))
  const knob = h('div', { role: 'slider', tabindex: '0', 'aria-label': def.label })
  let angle = 0
  const turn = (by: number) => {
    if (!ops.length) return void send('inc')
    angle += Math.sign(by) * 9
    knob.style.setProperty('--turn', `${angle}deg`)
    number.turn(by)
  }
  claim(knob, (down) => {
    const tap = tapAt(down, knob)
    let y = down.clientY
    let notches = 0
    let turned = false
    const hold = (by: number) => {
      turned = true
      turn(by)
      repeat = setTimeout(hold, REPEAT_MS, by)
    }
    let repeat = typeof tap === 'number' ? setTimeout(hold, HOLD_MS, tap) : undefined
    return {
      move(event) {
        const moved = Math.trunc((y - event.clientY) / NOTCH_PX)
        if (!moved) return
        clearTimeout(repeat)
        turned = true
        y -= moved * NOTCH_PX
        const way = Math.sign(moved)
        if (Math.sign(notches) !== way) notches = 0
        for (let i = 0; i < Math.abs(moved); i++) {
          notches += way
          turn(up * way * (spec ? stepsPerNotch(spec, Math.abs(notches)) : 1))
        }
      },
      up(_, cancelled) {
        clearTimeout(repeat)
        if (turned || cancelled) return
        if (typeof tap === 'number') turn(tap)
        else tap()
      },
    }
  })
  knob.onkeydown = (event) => {
    const by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key]
    if (!by) return
    event.preventDefault()
    turn(by)
  }

  const keys = (['push', 'pull'] as const)
    .filter((op) => ops.includes(op))
    .map((op) => {
      const name = op.toUpperCase()
      const key = h('button', { type: 'button', class: 'key', 'aria-label': `${name} ${def.label}` }, name)
      key.onclick = () => void send(op)
      return key
    })
  return {
    knob,
    keys,
    update(next: Shown) {
      state = next
      number.update(state)
      changed(state, number.wanted)
      const { min, max, unit = '' } = spec ?? {}
      const shown = typeof state.value === 'number' ? format(def, state.value) : state.value
      const text = shown === null ? 'not reported' : `${shown} ${unit}`.trim()
      describe(knob, { min, max, now: spec ? state.value : null }, text)
    },
  }
}

/** Some knobs can only be pushed and pulled from outside the simulator, and of some only the window can be read. */
export const turns = ({ capability, ops }: ControlDef) =>
  capability === 'UNSUPPORTED' || ops.some((op) => op !== 'push' && op !== 'pull')

export const rotary: MakeControl = (def, send) => {
  const { el, word, show } = frame(def, 'div')
  const glass = def.value && readout(def, word)
  const { knob, keys, update } = turning(def, send, (state, wanted) => {
    show(state)
    glass?.show(state, wanted)
  })
  knob.classList.add('knob')
  knob.append(h('span', { class: 'plus' }), h('span', { class: 'minus' }))
  const grips = h(
    'div',
    { class: 'grips' },
    ...(turns(def) ? [knob] : []),
    ...(keys.length ? [h('div', { class: 'keys' }, ...keys)] : []),
  )
  el.append(label(def), h('div', { class: 'body' }, ...(glass ? [glass.el] : []), grips), ...(glass ? [] : [word]))
  return { el, update }
}
