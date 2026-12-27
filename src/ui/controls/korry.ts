import { h } from '../dom.ts'
import { blank, frame, label, type MakeControl } from './control.ts'
import { lights } from './lights.ts'
import { pressable } from './press.ts'
import { toggle } from './toggle.ts'

export const korry: MakeControl = (def, send) => {
  // Without feedback nobody knows what "the other state" is, so the user has to name it.
  if (def.capability === 'WRITE' && def.ops.includes('set')) return toggle(def, send)

  const legends = lights(def, def.lights ?? def.states)
  const { el, word, show } = frame(def, 'button')
  el.append(label(def), h('span', { class: 'cap' }, ...legends.fields, blank()), word)
  const hear = pressable(el, def, send)
  return {
    el,
    update(state) {
      hear(state)
      legends.show(def.lights ? (state.lit ?? []) : [String(state.value)])
      show(state)
    },
  }
}
