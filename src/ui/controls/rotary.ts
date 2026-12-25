import type { ControlState } from '../../shared/protocol.ts'
import { h } from '../dom.ts'
import { claim } from './claim.ts'
import { format, frame, label, type MakeControl, readout } from './control.ts'
import { numbers } from './number.ts'
import { describe } from './slider.ts'
import { stepsPerNotch } from './steps.ts'

const NOTCH_PX = 14
const HOLD_MS = 400
const REPEAT_MS = 100

export const rotary: MakeControl = (def, send) => {
  const { ops, value: spec, capability } = def
  let state: ControlState = { value: null }
  const { el, word, show } = frame(def, 'div')
  const glass = spec && readout(def, word)
  const number = numbers(def, send, () => glass?.show(state, number.wanted))

  const knob = h(
    'div',
    { class: 'knob', role: 'slider', tabindex: '0', 'aria-label': def.label },
    h('span', { class: 'plus' }),
    h('span', { class: 'minus' }),
  )
  let angle = 0
  const turn = (by: number) => {
    if (!ops.length) return void send('inc')
    angle += Math.sign(by) * 9
    knob.style.setProperty('--turn', `${angle}deg`)
    number.turn(by)
  }
  // A drag up or down turns the knob. A tap on the upper or lower half is one step, holding it repeats.
  claim(knob, (down) => {
    const { top, height } = knob.getBoundingClientRect()
    const by = down.clientY < top + height / 2 ? 1 : -1
    let y = down.clientY
    let notches = 0
    let turned = false
    const hold = () => {
      turned = true
      turn(by)
      repeat = setTimeout(hold, REPEAT_MS)
    }
    let repeat = setTimeout(hold, HOLD_MS)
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
          turn(way * (spec ? stepsPerNotch(spec, Math.abs(notches)) : 1))
        }
      },
      up(_, cancelled) {
        clearTimeout(repeat)
        if (!turned && !cancelled) turn(by)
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
  // Some knobs can only be pushed and pulled from outside the simulator, and of some only the window can be read.
  const turns = capability === 'UNSUPPORTED' || ops.some((op) => op !== 'push' && op !== 'pull')
  const grips = h(
    'div',
    { class: 'grips' },
    ...(turns ? [knob] : []),
    ...(keys.length ? [h('div', { class: 'keys' }, ...keys)] : []),
  )
  el.append(label(def), h('div', { class: 'body' }, ...(glass ? [glass.el] : []), grips), ...(glass ? [] : [word]))
  return {
    el,
    update(next) {
      state = next
      number.update(state)
      show(state)
      glass?.show(state, number.wanted)
      const { min, max, unit = '' } = spec ?? {}
      const shown = typeof state.value === 'number' ? format(def, state.value) : state.value
      const text = shown === null ? 'not reported' : `${shown} ${unit}`.trim()
      describe(knob, { min, max, now: spec ? state.value : null }, text)
    },
  }
}
