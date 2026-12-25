import type { ControlType } from '../../shared/protocol.ts'
import { h } from '../dom.ts'
import { button } from './button.ts'
import type { MakeControl } from './control.ts'
import { display } from './display.ts'
import { guarded } from './guard.ts'
import { korry } from './korry.ts'
import { lever } from './lever.ts'
import { lights } from './lights.ts'
import { rotary } from './rotary.ts'
import { selector } from './selector.ts'
import { toggle } from './toggle.ts'

const MAKERS: Record<ControlType, MakeControl> = { toggle, selector, button, korry, rotary, lever, display }

export const makeControl: MakeControl = (def, send) => {
  const make = MAKERS[def.type]
  const control = (def.guard ? guarded(make) : make)(def, send)
  // A switch or a lever can have lights as well, like FIRE and FAULT at an engine master.
  if (!def.lights || control.el.querySelector('.light')) return control
  const legends = lights(def.lights)
  control.el.querySelector('.word')?.before(h('span', { class: 'cap' }, ...legends.fields))
  return {
    el: control.el,
    update(state) {
      control.update(state)
      legends.show(state.lit ?? [])
    },
  }
}
