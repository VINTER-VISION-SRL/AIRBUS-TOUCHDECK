import { h } from '../dom.ts'
import { blank, frame, label, type MakeControl } from './control.ts'
import { lights } from './lights.ts'
import { pressable } from './press.ts'

export const button: MakeControl = (def, send) => {
  const legends = lights(def)
  const cap = h('span', { class: 'cap' }, ...legends.fields)
  const { el, word, show } = frame(def, 'button')
  // The name of a key stands on its cap. Lights, or a state that may be missing, need that place.
  if (def.lights || def.states || def.value) el.append(label(def), cap, word)
  else {
    cap.append(label(def))
    el.append(cap, word)
  }
  if (def.states || def.value) cap.append(blank())
  pressable(el, def, send)
  return {
    el,
    update(state) {
      legends.show(state.lit ?? [])
      show(state)
    },
  }
}
