/** A finger that moves less than this only taps. */
export const SLOP_PX = 12

/** Whether the browser has touch events. Some on a PC tell of a finger only as they do of the mouse. */
export const TOUCHES = 'ontouchstart' in window

/** Where the finger is, and since when. */
export type Point = Pick<PointerEvent, 'clientX' | 'clientY' | 'timeStamp'>

interface Touch {
  /** The finger drags up or down. Without `move`, wherever it goes is part of the press. */
  move?(at: Point): void
  /** Comes exactly once. `cancelled` when the finger did not lift by itself. */
  up(at: Point, cancelled: boolean): void
}

/**
 * Gives the finger on `el` to `onDown` until it lifts, one finger at a time. A swipe does not turn the page there, but it
 * does not operate the control either: only a drag up or down does. On a page that scrolls, that drag moves the page.
 */
export function claim(el: HTMLElement, onDown: (at: Point) => Touch) {
  let busy = false
  el.classList.add('claims')

  const take = (down: Point, mouse = false) => {
    busy = true
    const touch = onDown(down)
    const end = new AbortController()
    const lift = (at: Point, cancelled = false) => {
      end.abort()
      busy = false
      touch.up(at, cancelled)
    }
    // Nobody sees a page in the background, and it may never hear of the end of the touch.
    document.addEventListener('visibilitychange', () => lift(down, true), { signal: end.signal })
    let dragging = false
    const move = (at: Point) => {
      if (!touch.move) return
      if (!dragging) {
        const across = Math.abs(at.clientX - down.clientX)
        const along = Math.abs(at.clientY - down.clientY)
        if (Math.max(across, along) < SLOP_PX) return
        if (across > 2 * along || (!mouse && el.closest('[data-scrolls]'))) return lift(at, true)
        dragging = true
      }
      touch.move(at)
    }
    return { move, up: (at: Point) => lift(at), cancel: (at: Point) => lift(at, true), signal: end.signal }
  }

  // Not by pointer events: once one finger turns the page, Chrome sends no more of them for any finger on the glass.
  el.addEventListener(
    'touchstart',
    ({ target, timeStamp, changedTouches }) => {
      // The event may tell of a finger on another control too.
      const first = [...changedTouches].find((touch) => el.contains(touch.target as Node))
      if (busy || !first) return
      const { clientX, clientY } = first
      const { move, up, cancel, signal } = take({ clientX, clientY, timeStamp })
      // A touch stays with the element where it began, even when that turns inert or disappears.
      const listen = (type: 'touchmove' | 'touchend' | 'touchcancel', then: (at: Point) => void) =>
        (target as HTMLElement).addEventListener(
          type,
          ({ timeStamp, changedTouches }) => {
            for (const { identifier, clientX, clientY } of changedTouches)
              if (identifier === first.identifier) then({ clientX, clientY, timeStamp })
          },
          { passive: true, signal },
        )
      listen('touchmove', move)
      listen('touchend', up)
      listen('touchcancel', cancel)
    },
    { passive: true },
  )
  el.addEventListener('pointerdown', (event) => {
    if (busy || event.button !== 0 || (TOUCHES && event.pointerType === 'touch')) return
    el.setPointerCapture(event.pointerId)
    const { move, up, cancel, signal } = take(event, event.pointerType === 'mouse')
    // On the window, because a control that turns inert or disappears under the pointer gets no more events.
    const listen = (
      type: 'pointermove' | 'pointerup' | 'pointercancel' | 'lostpointercapture',
      then: (at: Point) => void,
    ) => window.addEventListener(type, (e) => e.pointerId === event.pointerId && then(e), { capture: true, signal })
    listen('pointermove', move)
    listen('pointerup', up)
    listen('pointercancel', cancel)
    listen('lostpointercapture', cancel)
  })
}
