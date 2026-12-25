import { h } from '../dom.ts'
import { blank, frame, label, type MakeControl } from './control.ts'
import { lights } from './lights.ts'
import { toggle } from './toggle.ts'

export const korry: MakeControl = (def, send) => {
  // Without feedback nobody knows what "the other state" is, so the user has to name it.
  if (def.capability === 'WRITE' && def.ops.includes('set')) return toggle(def, send)

  const { ops, states = [] } = def
  const legends = lights(def, def.lights ?? states)
  const { el, word, show } = frame(def, 'button')
  el.append(label(def), h('span', { class: 'cap' }, ...legends.fields, blank()), word)
  let at = -1
  el.onclick = () => {
    if (ops.includes('press') && !ops.includes('set')) void send('press')
    else void send('set', { value: at < 0 ? undefined : states[(at + 1) % states.length] })
  }
  return {
    el,
    update(state) {
      at = states.indexOf(String(state.value))
      legends.show(def.lights ? (state.lit ?? []) : [String(state.value)])
      show(state)
    },
  }
}
