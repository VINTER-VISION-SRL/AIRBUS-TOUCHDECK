import type { Guide, GuideControl } from '../shared/guide.ts'
import type { ControlDef, Page } from '../shared/protocol.ts'
import { checkFields } from './mapping.ts'

function mistakeIn({ id, is }: GuideControl, def: ControlDef | undefined): string | undefined {
  if (!def) return `unknown control "${id}"`
  if (is && !def.capability.startsWith('READ')) return `"${id}" cannot be read`
  const position = is?.find((name) => !def.states?.includes(name))
  return position === undefined ? undefined : `"${id}" has no position "${position}"`
}

/**
 * Leaves out every control and every page that the aircraft does not have. The step stays: the user can still do it in
 * the cockpit and tick it by hand.
 */
export function checkGuide(raw: Guide, pages: Page[], defOf: (id: string) => ControlDef | undefined) {
  const mistakes: string[] = []
  checkFields(raw, { credit: 1, phases: 1 })
  const phases = raw.phases.map((phase) => {
    checkFields(phase, { title: 1, steps: 1 })
    const steps = phase.steps.map((step) => {
      checkFields(step, { do: 1, to: 1, why: 1, how: 1, controls: 1, panel: 1 })
      const { controls = [], panel, ...rest } = step
      const say = (mistake: string) => mistakes.push(`phase "${phase.title}", step "${step.do}": ${mistake}`)
      const right = controls.filter((control) => {
        checkFields(control, { id: 1, is: 1 })
        const mistake = mistakeIn(control, defOf(control.id))
        if (mistake) say(mistake)
        return !mistake
      })
      const known = pages.some(({ section, title }) => `${section}/${title}` === panel)
      if (panel !== undefined && !known) say(`unknown page "${panel}"`)
      return { ...rest, ...(right.length && { controls: right }), ...(panel !== undefined && known && { panel }) }
    })
    return { ...phase, steps }
  })
  return { guide: { ...raw, phases } satisfies Guide, mistakes }
}
