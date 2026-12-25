import type { ControlState } from '../../shared/protocol.ts'
import { h } from '../dom.ts'
import { claim, type Point } from './claim.ts'
import { blank, format, frame, label, type MakeControl, readout } from './control.ts'
import { numbers } from './number.ts'
import { positions } from './positions.ts'
import { describe } from './slider.ts'

/**
 * A slot with a handle. Inside, a place is a number of steps from the top: detents in the order of `states`,
 * numbers from `max` down, so that up is more, as on the knobs.
 */
export const lever: MakeControl = (def, send) => {
  const { states, value: spec = {} } = def
  const { min = 0, max = 100, step = 1 } = spec
  const last = states ? states.length - 1 : Math.round((max - min) / step)
  const rows = states ? states.length : 5
  const valueAt = (place: number) => max - place * step

  let state: ControlState = { value: null }
  let aimed: number | undefined
  const position = positions(def, send)
  const number = numbers(def, send, () => draw())
  const { el, word, show } = frame(def, 'div')
  const glass = states ? undefined : readout(def, word)

  const handle = h('span', { class: 'handle' })
  const ghost = h('span', { class: 'handle ghost' })
  const marks = states ?? [format(def, max), format(def, valueAt(Math.round(last / 2))), format(def, min)]
  const slot = h(
    'div',
    {
      class: states ? 'slot' : 'slot scale',
      role: 'slider',
      tabindex: '0',
      'aria-label': def.label,
      'aria-orientation': 'vertical',
    },
    ...marks.map((mark) => h('span', { class: 'mark' }, mark)),
    handle,
    ghost,
    blank(),
  )
  slot.style.setProperty('--rows', String(rows))

  const place = (el: HTMLElement, at: number | undefined) => {
    el.hidden = at === undefined
    if (at !== undefined) el.style.setProperty('--at', String(Math.min(1, Math.max(0, at / last))))
  }
  const draw = () => {
    const { value } = state
    if (states) place(handle, position.at < 0 ? undefined : position.at)
    else place(handle, typeof value === 'number' ? (max - value) / step : undefined)
    const wanted = aimed ?? (number.wanted === undefined ? undefined : (max - number.wanted) / step)
    place(ghost, wanted)
    glass?.show(state, wanted === undefined ? undefined : valueAt(wanted))
  }

  // The handle follows the finger as a ghost. Letting go sends the place, so passing a detent sends nothing.
  claim(slot, (down) => {
    // Measured once, so that the place follows the finger alone, whatever else moves on the page.
    const { top, height } = slot.getBoundingClientRect()
    const row = height / rows
    const aim = ({ clientY }: Point) => {
      const at = Math.round(((clientY - top - row / 2) / (height - row)) * last)
      aimed = Math.min(last, Math.max(0, at))
      draw()
    }
    aim(down)
    return {
      move: aim,
      up(event, cancelled) {
        if (!cancelled) aim(event)
        const target = aimed ?? 0
        aimed = undefined
        if (!cancelled) {
          if (states) position.go(target)
          else number.to(valueAt(target))
        }
        draw()
      },
    }
  })
  slot.onkeydown = (event) => {
    const up = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key]
    if (!up) return
    event.preventDefault()
    if (states) position.step(up > 0 ? -1 : 1)
    else number.turn(up * Math.max(1, Math.round(last / 20)))
  }

  el.append(label(def), h('div', { class: 'body' }, ...(glass ? [glass.el] : []), slot), ...(glass ? [] : [word]))
  return {
    el,
    update(next) {
      state = next
      position.show(state)
      number.update(state)
      show(state)
      draw()
      describe(
        slot,
        states
          ? { min: 0, max: last, now: position.at < 0 ? null : last - position.at }
          : { min, max, now: state.value },
        typeof state.value === 'number'
          ? `${format(def, state.value)} ${spec.unit ?? ''}`.trim()
          : (state.value ?? 'not reported'),
      )
    },
  }
}
