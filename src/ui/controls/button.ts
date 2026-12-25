import { h } from '../dom.ts'
import { claim } from './claim.ts'
import { blank, frame, label, type MakeControl, type Send } from './control.ts'
import { lights } from './lights.ts'

export const button: MakeControl = (def, send) => {
  const legends = lights(def)
  const cap = h('span', { class: 'cap' }, ...legends.fields)
  const { el, word, show } = frame(def, 'button')
  // The name of a key stands on its cap. Lights, or a state that may be missing, need that place.
  if (def.lights || def.states || def.value) el.append(label(def), cap, word)
  else {
    cap.append(label(def))
    el.append(cap, word)
  }
  if (def.states || def.value) cap.append(blank())
  if (def.ops.includes('release')) holdToPress(el, send)
  else el.onclick = () => void send('press')
  return {
    el,
    update(state) {
      legends.show(state.lit ?? [])
      show(state)
    },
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
