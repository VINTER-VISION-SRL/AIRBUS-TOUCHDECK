/** A finger that moves less than this only taps. */
const SLOP_PX = 12

interface Touch {
  /** The finger drags up or down. Without `move`, wherever it goes is part of the press. */
  move?(event: PointerEvent): void
  /** Comes exactly once. `cancelled` when the finger did not lift by itself. */
  up(event: PointerEvent, cancelled: boolean): void
}

/**
 * Gives the finger on `el` to `onDown` until it lifts, one finger at a time. A swipe does not turn the page there, but it
 * does not operate the control either: only a drag up or down does. On a page that scrolls, that drag moves the page.
 */
export function claim(el: HTMLElement, onDown: (event: PointerEvent) => Touch) {
  let busy = false
  el.classList.add('claims')
  el.addEventListener('pointerdown', (event) => {
    if (busy || event.button !== 0) return
    busy = true
    el.setPointerCapture(event.pointerId)
    const touch = onDown(event)
    const end = new AbortController()
    // On the window, because a control that turns inert or disappears under the finger gets no more events.
    const listen = (
      type: 'pointermove' | 'pointerup' | 'pointercancel' | 'lostpointercapture',
      then: (e: PointerEvent) => void,
    ) =>
      window.addEventListener(type, (e) => e.pointerId === event.pointerId && then(e), {
        capture: true,
        signal: end.signal,
      })
    const lift = (e: PointerEvent) => {
      end.abort()
      busy = false
      touch.up(e, e.type !== 'pointerup')
    }
    let dragging = false
    listen('pointermove', (e) => {
      if (!touch.move) return
      if (!dragging) {
        const across = Math.abs(e.clientX - event.clientX)
        const along = Math.abs(e.clientY - event.clientY)
        if (Math.max(across, along) < SLOP_PX) return
        const scrolls = e.pointerType !== 'mouse' && el.closest('[data-scrolls]')
        if (across > 2 * along || scrolls) return lift(e)
        dragging = true
      }
      touch.move(e)
    })
    listen('pointerup', lift)
    listen('pointercancel', lift)
    listen('lostpointercapture', lift)
  })
}
