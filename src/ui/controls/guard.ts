import { h } from '../dom.ts'
import type { MakeControl } from './control.ts'

const CLOSE_MS = 4_000
/** The second tap of a double tap comes within this time. It must not operate what the first one has uncovered. */
const DOUBLE_TAP_MS = 300

/** Puts a red cover over a control. The first tap opens it, the second operates the control. */
export const guarded =
  (make: MakeControl): MakeControl =>
  (def, send) => {
    const { el: control, update } = make(def, send)
    const cover = h('button', { type: 'button', class: 'cover', 'aria-label': `Open the guard of ${def.label}` })
    const el = h('div', { class: 'guard' }, control, cover)
    // The cover leaves the name above the control free. Only its number of lines tells how high it is.
    const name = control.querySelector(':scope > .label')?.textContent
    el.style.setProperty('--lines', String(name ? name.split('\n').length : 0))
    let closing: ReturnType<typeof setTimeout> | undefined

    const close = () => {
      const focused = el.contains(document.activeElement)
      el.removeAttribute('data-open')
      control.inert = true
      cover.inert = false
      if (focused) cover.focus()
    }
    cover.onclick = () => {
      const focused = cover === document.activeElement
      el.setAttribute('data-open', '')
      cover.inert = true
      setTimeout(() => {
        control.inert = false
        if (focused)
          (control.closest('button') ?? control.querySelector<HTMLElement>('button, [tabindex="0"]'))?.focus()
      }, DOUBLE_TAP_MS)
    }
    const closeLater = () => {
      clearTimeout(closing)
      if (el.hasAttribute('data-open')) closing = setTimeout(close, CLOSE_MS)
    }
    // It never closes under a finger. A finger that lifts leaves too, and so does a mouse that lets go elsewhere.
    el.addEventListener('pointerdown', () => clearTimeout(closing))
    for (const type of ['pointerleave', 'keydown', 'click']) el.addEventListener(type, closeLater)
    close()
    return { el, update }
  }
