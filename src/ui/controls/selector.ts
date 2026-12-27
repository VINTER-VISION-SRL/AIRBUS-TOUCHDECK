import { h } from '../dom.ts'
import { claim } from './claim.ts'
import { blank, breakUp, frame, label, type MakeControl } from './control.ts'
import { positions } from './positions.ts'
import { toggle } from './toggle.ts'

export const selector: MakeControl = (def, send) => {
  const count = def.states?.length ?? 0
  return (count <= 3 ? toggle : count <= 7 ? knob : list)(def, send)
}

const DEGREES = 45
const DRAG_PX = 24
/** Radius of the knob in em. Its halves are keys, so each is 48 px wide even with the smallest text. */
const TURN = 3.5

const sin = (degrees: number) => Math.sin((degrees * Math.PI) / 180)
const cos = (degrees: number) => Math.cos((degrees * Math.PI) / 180)

/** Tap the right half for the next position, the left half for the one before, or drag up and down. */
export function pointer(
  dial: HTMLElement,
  position: ReturnType<typeof positions>,
  angle: (index: number) => number,
  tap: (side: 1 | -1) => void = position.step,
) {
  const last = position.names.length - 1
  const ghostAt = (index: number | undefined) => {
    dial.toggleAttribute('data-dragging', index !== undefined)
    dial.style.setProperty('--ghost', `${angle(index ?? 0)}deg`)
  }
  claim(dial, (down) => {
    const { left, width } = dial.getBoundingClientRect()
    const at = position.at
    let aim = at
    return {
      move({ clientY }) {
        if (at < 0) return
        aim = Math.min(last, Math.max(0, at + Math.round((down.clientY - clientY) / DRAG_PX)))
        ghostAt(aim)
      },
      up(event, cancelled) {
        ghostAt(undefined)
        if (cancelled) return
        if (Math.abs(down.clientY - event.clientY) < DRAG_PX / 2) tap(down.clientX < left + width / 2 ? -1 : 1)
        else position.go(aim)
      },
    }
  })
}

/** A pointer knob with the names of its positions on an arc. All sizes are in em, so it grows with the page. */
const knob: MakeControl = (def, send) => {
  const position = positions(def, send)
  const last = position.names.length - 1
  const angle = (index: number) => (index - last / 2) * DEGREES

  const lines = (def.states ?? []).flatMap((state) => breakUp(state, 5, 2).split('\n'))
  const nameWidth = 0.72 * Math.max(...lines.map((line) => line.length)) + 0.3
  // Neighbours at 0° and 45° stand side by side, so their names need this distance.
  const radius = Math.max(TURN + 1.5, nameWidth / sin(DEGREES))
  const width = 2 * radius * sin(Math.min(angle(last), 90)) + nameWidth
  const below = Math.max(TURN + 0.3, 1.2 - radius * cos(angle(last)))

  const dial = h(
    'div',
    { class: 'dial', 'aria-hidden': 'true' },
    h('span', { class: 'pointer' }),
    h('span', { class: 'pointer ghost' }),
    blank(),
  )
  const body = h('div', { class: 'arc', role: 'radiogroup', 'aria-label': def.label }, dial, ...position.names)
  const { el, word, show } = frame(def, 'div')
  el.append(label(def), body, word)

  body.style.width = `${width}em`
  body.style.height = `${radius + 1.2 + below}em`
  body.style.setProperty('--middle', `${radius + 1.2}em`)
  dial.style.setProperty('--size', `${2 * TURN}em`)
  for (const [index, name] of position.names.entries()) {
    name.style.left = `${width / 2 + radius * sin(angle(index))}em`
    name.style.top = `${radius + 1.2 - radius * cos(angle(index))}em`
  }

  pointer(dial, position, angle)
  return {
    el,
    update(state) {
      position.show(state)
      dial.style.setProperty('--angle', `${angle(position.at)}deg`)
      show(state)
    },
  }
}

/** Too many positions for an arc: a list with a key on each side. */
const list: MakeControl = (def, send) => {
  const position = positions(def, send)
  const unknown = h('option', { value: '', hidden: true }, '---')
  const select = h(
    'select',
    { 'aria-label': def.label },
    unknown,
    ...(def.states ?? []).map((state) => h('option', {}, state)),
  )
  const key = (by: 1 | -1, text: string, name: string) => {
    const el = h(
      'button',
      { type: 'button', class: 'key', 'aria-label': `${name} position of ${def.label}` },
      h('span', { class: text }),
    )
    el.onclick = () => position.step(by)
    return el
  }
  const { el, word, show } = frame(def, 'div')
  el.append(label(def), h('div', { class: 'list' }, key(-1, 'minus', 'Previous'), select, key(1, 'plus', 'Next')), word)
  const showReported = () => {
    select.selectedIndex = position.at + 1
  }
  select.onchange = () => {
    const chosen = select.selectedIndex - 1
    showReported()
    position.go(chosen)
  }
  return {
    el,
    update(state) {
      position.show(state)
      showReported()
      show(state)
      // The list has said it already.
      if (position.at >= 0) word.textContent = ''
    },
  }
}
