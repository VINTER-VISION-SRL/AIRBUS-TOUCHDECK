import type { ControlDef } from '../../shared/protocol.ts'
import { h } from '../dom.ts'

type Colour = 'red' | 'amber' | 'green' | 'blue' | 'white'

/** Airbus convention: red asks for action now, amber for attention, green and blue are normal, white is a choice. */
const COLOURS: Partial<Record<Colour, string[]>> = {
  red: ['FIRE', 'SMOKE', 'EVAC', 'UNLK', 'MASTER WARN', 'PULL UP', 'AUTO LAND', 'AUTOLAND', 'ARROW', 'RED'],
  amber: [
    ...['FAULT', 'LO PR', 'DISCH', 'SMOKE DET FAULT', 'MASTER CAUT', 'FAIL', 'INOP', 'HOT', 'OVHT', 'G/S', 'AMBER'],
    ...['FM1', 'FM2', 'IND', 'ON BAT', 'CALL'],
  ],
  green: ['AVAIL', 'DECEL', 'GREEN', 'DOWN', 'OPEN', 'CAPT', 'F/O', 'RDY', 'TX'],
  blue: ['ON', 'ATC MSG'],
}

/** The keys below the windshield are the only ones with a green ON. */
const colourOf = (legend: string, { section }: ControlDef) =>
  legend === 'ON' && (section === 'fcu' || section === 'efis')
    ? 'green'
    : (Object.entries(COLOURS).find(([, legends]) => legends.includes(legend))?.[0] ?? 'white')

/** The legends of a lit pushbutton. The accessible name of the control says the same, so screen readers skip these. */
export function lights(def: ControlDef, legends = def.lights ?? []) {
  const fields = legends.map((legend) =>
    h('span', { class: 'light', 'data-colour': colourOf(legend, def), 'aria-hidden': 'true' }, legend),
  )
  return {
    fields,
    show(lit: readonly string[]) {
      for (const field of fields) field.toggleAttribute('data-lit', lit.includes(field.textContent))
    },
  }
}
