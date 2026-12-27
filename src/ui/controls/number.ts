import type { ControlDef } from '../../shared/protocol.ts'
import { format, type Send, type Shown } from './control.ts'
import { stepsFrom, valueAfter } from './steps.ts'

const SET_EVERY_MS = 50
const STEPS_PER_COMMAND = 10

/** Asks the simulator for numbers. `wanted` is what was asked for and is not reported yet. */
export function numbers(def: ControlDef, send: Send, changed: () => void) {
  const { ops, value: spec, capability } = def
  let reported: number | undefined
  let click: Shown['click']
  let wanted: number | undefined
  let unanswered = 0
  let steps = 0
  let pause: ReturnType<typeof setTimeout> | undefined
  let late = false
  let forgetting: ReturnType<typeof setTimeout> | undefined

  const ask = (value: number | undefined) => {
    clearTimeout(forgetting)
    wanted = value
    changed()
  }

  const answered = () => {
    unanswered--
    // Without feedback the last value asked for is all there is to show.
    if (unanswered || steps || late || capability === 'WRITE') return
    // The new position can come a moment after the answer.
    clearTimeout(forgetting)
    forgetting = setTimeout(ask, 500, undefined)
  }

  const sendValue = () => {
    late = pause !== undefined
    if (late) return
    pause = setTimeout(() => {
      pause = undefined
      if (late && wanted !== undefined) sendValue()
      late = false
    }, SET_EVERY_MS)
    unanswered++
    void send('set', { value: wanted }).then(answered)
  }

  const sendSteps = () => {
    if (unanswered || !steps) return
    const op = steps > 0 ? 'inc' : 'dec'
    const count = Math.min(Math.abs(steps), STEPS_PER_COMMAND)
    steps -= steps > 0 ? count : -count
    unanswered++
    void send(op, { count }).then((ack) => {
      if (!ack?.ok) steps = 0
      answered()
      sendSteps()
    })
  }

  /** Where the next step starts and whether positions or steps are sent. */
  const start = () => {
    const from = click === null ? undefined : (wanted ?? reported)
    const relative = ops.includes('inc') && (!ops.includes('set') || from === undefined)
    // A knob that reports nothing and only takes positions has to start somewhere.
    return { relative, from: from ?? (capability === 'WRITE' && !relative && spec ? (spec.min ?? 0) : undefined) }
  }

  return {
    get wanted() {
      return wanted
    },
    turn(by: number) {
      const { relative, from } = start()
      if (!relative && (!spec || from === undefined)) return void send('set')
      if (!spec || from === undefined) steps += Math.sign(by)
      else {
        const least = Math.round((click ?? 0) / (spec.step ?? 1)) || 1
        const made = stepsFrom(spec, from, Math.sign(by) * Math.max(Math.abs(by), least))
        if (!made) return
        steps += relative ? Math.sign(made) * Math.ceil(Math.abs(made) / least) : 0
        ask(valueAfter(spec, from, made))
      }
      if (relative) sendSteps()
      else sendValue()
    },
    to(value: number) {
      const { relative, from } = start()
      if (from === undefined && relative) return void send('set')
      if (from !== undefined && relative) steps += Math.round((value - from) / (spec?.step ?? 1))
      ask(value)
      if (relative) sendSteps()
      else sendValue()
    },
    update({ value, click: now }: Shown) {
      click = now
      reported = typeof value === 'number' ? value : undefined
      // While a value still waits to be sent, the report is about an older one.
      if (reported !== undefined && wanted !== undefined && !late && format(def, reported) === format(def, wanted))
        ask(undefined)
    },
  }
}
