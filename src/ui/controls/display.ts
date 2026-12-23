import { h } from '../dom.ts'
import { frame, label, type MakeControl, readout } from './control.ts'
import { lights } from './lights.ts'

/** Shows a number, a position or lights. Nothing here can be operated. */
export const display: MakeControl = (def) => {
  const { el, word, show } = frame(def, 'div')
  const legends = lights(def.lights ?? [])
  const glass = def.value || !def.lights ? readout(def, ...(def.value ? [word] : [])) : undefined
  el.append(
    label(def),
    h(
      'div',
      { class: 'body' },
      ...(glass ? [glass.el] : []),
      ...(def.lights ? [h('span', { class: 'cap' }, ...legends.fields)] : []),
    ),
    ...(def.value ? [] : [word]),
  )
  return {
    el,
    update(state) {
      legends.show(state.lit ?? [])
      glass?.show(state)
      show(state)
      // The window has said it already.
      if (glass && !def.value && state.value !== null) word.textContent = ''
    },
  }
}
