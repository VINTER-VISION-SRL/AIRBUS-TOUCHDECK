import type { ControlDef, ControlState } from '../../shared/protocol.ts'
import { h } from '../dom.ts'
import { breakUp, type Send } from './control.ts'

/** After this time a position that was asked for, but not reported, is no longer on its way. */
const LATE_MS = 2_000

/** Named positions. `names` is a radio button for each, in the order of `states`. `at` is the reported one or -1. */
export function positions({ states = [], ops }: ControlDef, send: Send) {
  let at = -1
  // Where the last command leads. Quick taps go on from there, not from a report that is behind.
  let asked = -1
  let refused = false
  let late: ReturnType<typeof setTimeout> | undefined
  const from = () => (at < 0 || asked < 0 ? at : asked)
  const forget = () => {
    asked = -1
  }

  const command = (index: number, start: number) => {
    const value = states[index]
    if (ops.includes('set')) return send('set', { value })
    // Steps lead somewhere only from a known position.
    if (start < 0 || value === undefined) return send('set')
    return send(index > start ? 'inc' : 'dec', { count: Math.abs(index - start) })
  }
  const go = (index: number) => {
    const start = from()
    // After a refusal a tap on the reported position takes the last one back.
    if (index === start && start >= 0 && !(refused && ops.includes('set'))) return
    asked = index
    clearTimeout(late)
    late = setTimeout(forget, LATE_MS)
    void command(index, start).then((ack) => {
      refused = !ack?.ok
      if (refused) forget()
    })
  }

  const names = states.map((state, index) => {
    const name = h(
      'button',
      { type: 'button', class: 'name', role: 'radio', 'aria-label': state },
      breakUp(state, 5, 2),
    )
    name.onclick = () => go(index)
    name.onkeydown = (event) => {
      const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key]
      if (!step) return
      event.preventDefault()
      const all = [...(name.parentElement?.querySelectorAll<HTMLElement>('.name') ?? [])]
      const next = all[all.indexOf(name) + step]
      next?.focus()
      next?.click()
    }
    return name
  })

  return {
    names,
    go,
    get at() {
      return at
    },
    /** One position on or back. Stops at both ends, like the real thing. */
    step(by: 1 | -1) {
      const start = from()
      if (start >= 0) states[start + by] !== undefined && go(start + by)
      else if (ops.includes('inc') && !ops.includes('set')) void send(by > 0 ? 'inc' : 'dec', { count: 1 })
      else go(-1)
    },
    show({ value }: ControlState) {
      at = states.indexOf(String(value))
      if (at === asked) forget()
      for (const [index, name] of names.entries()) {
        name.setAttribute('aria-checked', String(index === at))
        name.tabIndex = index === Math.max(at, 0) ? 0 : -1
      }
    },
  }
}
