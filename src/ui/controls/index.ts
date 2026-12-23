import type { ControlType } from '../../shared/protocol.ts'
import { button } from './button.ts'
import type { MakeControl } from './control.ts'
import { display } from './display.ts'
import { guarded } from './guard.ts'
import { korry } from './korry.ts'
import { lever } from './lever.ts'
import { rotary } from './rotary.ts'
import { selector } from './selector.ts'
import { toggle } from './toggle.ts'

const MAKERS: Record<ControlType, MakeControl> = { toggle, selector, button, korry, rotary, lever, display }

export const makeControl: MakeControl = (def, send) => {
  const make = MAKERS[def.type]
  return (def.guard ? guarded(make) : make)(def, send)
}
