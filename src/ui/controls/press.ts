import type { ControlDef, ControlState } from '../../shared/protocol.ts'
import { claim } from './claim.ts'
import type { Send } from './control.ts'

/**
 * Makes `el` a pushbutton: a press, a press that lasts as long as the finger stays, or the next state where the aircraft
 * takes states. The function that comes back has to hear each new state.
 */
export function pressable(el: HTMLElement, { type, ops, states = [] }: ControlDef, send: Send) {
  let at = -1
  if (type === 'button' && ops.includes('release')) holdToPress(el, send)
  else
    el.onclick = () => {
      if (type === 'button' || (ops.includes('press') && !ops.includes('set'))) void send('press')
      else void send('set', { value: at < 0 ? undefined : states[(at + 1) % states.length] })
    }
  return ({ value }: ControlState) => {
    at = states.indexOf(String(value))
  }
}

function holdToPress(el: HTMLElement, send: Send) {
  let held = false
  let lifted = Number.NEGATIVE_INFINITY
  const hold = (down: boolean) => {
    if (down === held) return
    held = down
    el.toggleAttribute('data-held', down)
    void send(down ? 'press' : 'release')
  }
  claim(el, () => {
    hold(true)
    return {
      up(event) {
        hold(false)
        lifted = event.timeStamp
      },
    }
  })
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== ' ' && event.key !== 'Enter') return
    // Otherwise the browser would add a click of its own.
    event.preventDefault()
    if (!event.repeat) hold(event.type === 'keydown')
  }
  el.onkeydown = onKey
  el.onkeyup = onKey
  el.onblur = () => hold(false)
  // A screen reader clicks without touching. The click that ends a touch comes right after it and is done already.
  el.onclick = (event) => {
    if (event.timeStamp - lifted < 500) return
    hold(true)
    hold(false)
  }
}
