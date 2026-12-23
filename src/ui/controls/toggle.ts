import { h } from '../dom.ts'
import { blank, frame, label, type MakeControl } from './control.ts'
import { korry } from './korry.ts'
import { positions } from './positions.ts'

/** A switch with two or three positions. OFF is always down, otherwise the first position is up. */
export const toggle: MakeControl = (def, send) => {
  // The aircraft only offers "change over", so there is no position to choose.
  if (def.ops.includes('press') && !def.ops.includes('set')) return korry(def, send)

  const position = positions(def, send)
  const offDown = def.states?.[0] === 'OFF'
  const last = position.names.length - 1
  const bat = h('span', { class: 'bat', 'aria-hidden': 'true' }, blank())
  const body = h(
    'div',
    { class: 'switch', role: 'radiogroup', 'aria-label': def.label },
    bat,
    ...(offDown ? position.names.toReversed() : position.names),
  )
  body.style.setProperty('--count', String(last + 1))
  bat.onclick = (event) => {
    const up = event.offsetY < bat.offsetHeight / 2
    if (last === 1) position.go(position.at < 0 ? -1 : 1 - position.at)
    else position.step(up === offDown ? 1 : -1)
  }
  const { el, word, show } = frame(def, 'div')
  el.append(label(def), body, word)
  return {
    el,
    update(state) {
      position.show(state)
      // An unknown switch stands in the middle, so that it does not suggest a position.
      const at = position.at < 0 ? last / 2 : position.at
      body.style.setProperty('--row', String(offDown ? last - at : at))
      show(state)
    },
  }
}
