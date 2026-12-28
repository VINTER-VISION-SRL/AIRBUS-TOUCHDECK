import {
  type AircraftView,
  type ControlDef,
  type ControlState,
  type Op,
  PROTOCOL_VERSION,
  type ServerMessage,
  type ValueSpec,
} from '../shared/protocol.ts'
import { SLOP_PX, TOUCHES } from './controls/claim.ts'
import type { Control, MakeControl, Send, Shown } from './controls/control.ts'
import { makeControl } from './controls/index.ts'
import { createDetails } from './details.ts'
import { h, memory } from './dom.ts'
import type { Ack, Link } from './link.ts'
import { createPager } from './pages.ts'

type Message<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>

/** One aircraft on screen. Its controls keep working on it only while it is the current one. */
export interface Cockpit {
  view: AircraftView
  epoch: number
  /** More than one element where a panel is on two pages. */
  controls: Map<string, Control[]>
  states: Map<string, ControlState>
  answers: Map<string, Ack | null>
  /** The last tapped position of each switch, until the simulator reports a new one. */
  tapped: Map<string, string>
}

const NO_LINK =
  'No connection to TouchDeck on the PC. Check that it is running and that this tablet is on the same network. Trying again…'
const WAITING_MS = 150
const NO_LINK_MS = 400
const TOAST_MS = 6_000
const MAX_TOASTS = 3

const STATE_WORDS: Record<Message<'status'>['state'], string> = {
  DISCONNECTED: 'NO SIMULATOR',
  CONNECTING: 'CONNECTING',
  CONNECTED: 'CONNECTED',
  RECONNECTING: 'RECONNECTING',
  SIMULATOR_UNAVAILABLE: 'NO SIMULATOR',
  AIRCRAFT_UNSUPPORTED: 'NOT SUPPORTED',
  AIRCRAFT_LOADING: 'LOADING',
  AIRCRAFT_READY: 'READY',
}

export function createApp(root: HTMLElement, link: Link) {
  let up = false
  let lost = false
  let hello: Message<'hello'> | undefined
  let status: Message<'status'> | undefined
  let cockpit: Cockpit | undefined

  const { pager, rail, tabs, show, setReady, type } = createPager()
  const mock = h('p', { class: 'mock', hidden: true }, h('span', {}, 'MOCK SIMULATOR'))
  const name = h('span', { class: 'name' }, 'TouchDeck')
  const stateWord = h('span', { class: 'state' })
  const aircraft = h('button', { type: 'button', class: 'aircraft', 'aria-expanded': 'false' }, name, stateWord)
  // Never hidden: screen readers only announce changes in a region that is there already.
  const overlay = h('div', { class: 'overlay', role: 'status' })
  const toasts = h('div', { class: 'toasts', role: 'status' })
  const details = createDetails(link)
  const bar = h('header', { class: 'bar' }, tabs, aircraft, nightSwitch())
  root.append(mock, rail, bar, pager, overlay, details.el, toasts)

  const ready = () =>
    up && hello?.protocol === PROTOCOL_VERSION && status?.state === 'AIRCRAFT_READY' && cockpit !== undefined

  const toast = (text: string) => {
    // The same message again starts anew, so that it does not vanish right after the tap that it answers.
    ;[...toasts.children].find((shown) => shown.textContent === text)?.remove()
    const el = h('button', { type: 'button' }, text)
    el.onclick = () => el.remove()
    toasts.append(el)
    if (toasts.children.length > MAX_TOASTS) toasts.firstElementChild?.remove()
    setTimeout(() => el.remove(), TOAST_MS)
  }

  const make =
    (own: Cockpit) =>
    (def: ControlDef, maker: MakeControl = makeControl) => {
      let unanswered = 0
      let late: ReturnType<typeof setTimeout> | undefined
      // Every answer starts the time anew, because a fast turn always has a few commands on the way.
      const waitFor = (by: 1 | -1) => {
        unanswered += by
        if (by > 0 && unanswered > 1) return
        clearTimeout(late)
        if (by < 0) control.el.removeAttribute('data-waiting')
        if (unanswered) late = setTimeout(() => control.el.toggleAttribute('data-waiting', true), WAITING_MS)
      }
      const send: Send = async (op, { value, count } = {}) => {
        const refusal = refuse(def, op, value)
        if (refusal) toast(refusal)
        // A release always goes out: the finger is off the button, whatever happened in between.
        if (refusal || (op !== 'release' && !(ready() && own === cockpit))) return null
        waitFor(1)
        const ack = await link.command({
          epoch: own.epoch,
          id: def.id,
          op,
          ...(value === undefined ? {} : { value }),
          ...(count === undefined ? {} : { count }),
        })
        waitFor(-1)
        own.answers.set(def.id, ack)
        if (ack && op === 'set' && typeof value === 'string') {
          own.tapped.set(def.id, value)
          update(own, def.id, own.states.get(def.id) ?? { value: null })
        }
        if (ack && !ack.ok && ack.error !== 'STALE_AIRCRAFT' && ready() && own === cockpit)
          toast(ack.message.includes(def.label) ? ack.message : `${def.label}: ${ack.message}`)
        showDetails()
        return ack
      }
      const control = maker(def, send)
      const { stepFrom } = def.value ?? {}
      const shown = stepFrom ? { ...control, update: () => control.update(withClick(own, def.id, stepFrom)) } : control
      for (const id of stepFrom ? [def.id, stepFrom.id] : [def.id])
        own.controls.set(id, [...(own.controls.get(id) ?? []), shown])
      // Before the page is measured, because the words for missing data need room too. The guide makes its controls
      // later, when the state is known.
      update(own, def.id, own.states.get(def.id) ?? { value: null })
      return control.el
    }

  /** The simulator may not report the switch, or not move it. Then the clicks go by the last tap on it. */
  const withClick = (own: Cockpit, id: string, { id: from, at }: NonNullable<ValueSpec['stepFrom']>): Shown => {
    const reported = own.states.get(from)?.value ?? null
    const position = own.tapped.get(from) ?? reported
    return {
      ...(own.states.get(id) ?? { value: null }),
      click: position === null ? undefined : (at[position] ?? null),
      tapped: position !== reported,
    }
  }

  const update = (own: Cockpit, id: string, state: ControlState) => {
    if (state.value !== null && state.value !== own.states.get(id)?.value) own.tapped.delete(id)
    own.states.set(id, state)
    for (const control of own.controls.get(id) ?? []) control.update(state)
  }

  const showAircraft = ({ epoch, aircraft: view }: Message<'aircraft'>) => {
    // After a short break of the link the same aircraft comes again. Its layout can stay.
    if (view && cockpit && JSON.stringify(view) === JSON.stringify(cockpit.view)) {
      cockpit.epoch = epoch
      return
    }
    cockpit = view
      ? { view, epoch, controls: new Map(), states: new Map(), answers: new Map(), tapped: new Map() }
      : undefined
    show(view, cockpit ? make(cockpit) : () => h('span'))
  }

  const showState = ({ epoch, full, values }: Message<'state'>) => {
    if (!cockpit || epoch !== cockpit.epoch) return
    // Also of controls that the guide has not made yet.
    const ids = full ? new Set([...cockpit.states.keys(), ...Object.keys(values)]) : Object.keys(values)
    for (const id of ids) update(cockpit, id, values[id] ?? { value: null })
  }

  const showDetails = () => details.update({ up, hello, status, cockpit })

  /** Everything around the controls. A state message does not come here: it only touches its controls. */
  const render = () => {
    setReady(ready())
    if (!ready()) toasts.replaceChildren()
    name.textContent = cockpit?.view.name ?? 'TouchDeck'
    stateWord.textContent = lost ? 'NO CONNECTION' : STATE_WORDS[status?.state ?? 'CONNECTING']
    aircraft.toggleAttribute('data-ready', ready())
    explain()
    showDetails()
  }

  let said = ''
  const say = (...content: HTMLElement[]) => {
    const text = content.map((el) => el.outerHTML).join('')
    // An equal message written again would be read out again.
    if (text === said) return
    said = text
    overlay.toggleAttribute('data-on', content.length > 0)
    overlay.replaceChildren(...(content.length ? [h('div', { class: 'message' }, ...content)] : []))
  }

  const explain = () => {
    if (lost) return say(h('p', {}, NO_LINK))
    if (hello && hello.protocol !== PROTOCOL_VERSION) {
      const reload = h('button', { type: 'button' }, 'Reload')
      reload.onclick = () => location.reload()
      return say(h('p', {}, 'TouchDeck on the PC has another version than this page. Reload the page.'), reload)
    }
    // A short break of the link repairs itself before anybody could read a message.
    if (!status) return hello ? undefined : say(h('p', {}, 'Connecting to TouchDeck on the PC…'))
    if (status.state === 'AIRCRAFT_READY') return say()
    say(h('p', {}, status.message), ...(status.state === 'AIRCRAFT_UNSUPPORTED' ? choices(status) : []))
  }

  const choices = ({ detected, message }: Message<'status'>) => {
    const title =
      detected && !message.includes(detected.title) ? [h('p', {}, `The simulator calls it: ${detected.title}`)] : []
    if (!hello?.aircraft.length) return title
    const list = h('div', { class: 'choices' })
    for (const { key, name } of hello.aircraft) {
      const choice = h('button', { type: 'button' }, name)
      choice.onclick = () => link.send({ type: 'select', key })
      list.append(choice)
    }
    return [
      ...title,
      h(
        'p',
        {},
        'You can pick a layout by hand. If it does not belong to this aircraft, its buttons may operate the wrong things.',
      ),
      list,
    ]
  }

  let losing: ReturnType<typeof setTimeout> | undefined
  const lose = () => {
    losing = setTimeout(() => {
      lost = true
      render()
    }, NO_LINK_MS)
  }
  link.onState((is) => {
    if (is === up) return
    up = is
    lost = false
    status = undefined
    clearTimeout(losing)
    if (!up) lose()
    render()
  })
  lose()

  link.onMessage((message) => {
    if (message.type === 'hello') {
      hello = message
      mock.hidden = message.mode !== 'mock'
      return render()
    }
    // Another version may mean something else by the same words.
    if (hello?.protocol !== PROTOCOL_VERSION) return
    if (message.type === 'log') return details.log(message.entries)
    if (message.type === 'state') {
      showState(message)
      return showDetails()
    }
    if (message.type === 'status') status = message
    else showAircraft(message)
    render()
  })

  aircraft.onclick = () => aircraft.setAttribute('aria-expanded', String(details.toggle()))
  details.onClose(() => {
    aircraft.setAttribute('aria-expanded', 'false')
    aircraft.focus()
  })
  for (const event of ['pointerdown', 'focusin'])
    pager.addEventListener(event, ({ target }) => {
      const id = (target as Element).closest<HTMLElement>('[data-id]')?.dataset.id
      if (id) details.touched(id)
    })
  document.addEventListener('keydown', (event) => {
    document.documentElement.removeAttribute('data-finger')
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return
    // The space bar belongs to a button that has the focus. Every other key still types after a tap on a tab.
    const busy = `input, select, .details${event.key === ' ' ? ', .rail, .bar' : ''}`
    if (!(event.target as Element).closest(busy)) type(event)
  })
  clickForEveryFinger()
  // It is first used for the values of an aircraft. Loading it only then would lay out all pages twice.
  document.fonts.load('1rem "B612 Mono"').catch(() => {})
  render()
}

/** A page that has scrolled so shortly before a touch is still rolling. */
const ROLLING_MS = 100
/** A busy tablet tells the next step later. Until the browser has told the end, a page gets this time. */
const LATE_MS = 1_000
/**
 * What a finger means: what it touches, or else what is nearest, up to 8 px away. Chrome helps only the first finger on the
 * glass in this way, and who works with two hands often has another one there.
 */
function meant(target: Element | null, x: number, y: number) {
  const takes = (at: Element | null) => at?.closest<HTMLElement>('button, .bat, .claims, select')
  let found = takes(target)
  for (const far of [2, 5, 8]) {
    found ??= takes(document.elementFromPoint(x - far, y)) ?? takes(document.elementFromPoint(x + far, y))
    found ??= takes(document.elementFromPoint(x, y - far)) ?? takes(document.elementFromPoint(x, y + far))
  }
  return found
}

/**
 * Browsers make a click only of a short tap with a single finger, and Chrome not even then while a swipe or a quick turn
 * of a knob still rolls out. On a panel every tap counts, so buttons get their clicks from here and not from the browser.
 */
function clickForEveryFinger() {
  /** Where each finger came down and on what, as long as it may still be a tap. */
  const down = new Map<number, { x: number; y: number; button: HTMLElement | null | undefined }>()
  /** When each page last scrolled, and for how long after that it may still be rolling. */
  const scrolled = new WeakMap<EventTarget, { at: number; ms: number }>()
  document.addEventListener(
    'scroll',
    ({ target, timeStamp }) => {
      const { scrollTop, scrollHeight, clientHeight } = target as Element
      // At its own end a page stands still, but Chrome on a Mac tells that only later.
      const goesOn = 'onscrollend' in window && scrollTop > 0 && scrollTop + clientHeight < scrollHeight - 1
      scrolled.set(target as Element, { at: timeStamp, ms: goesOn ? LATE_MS : ROLLING_MS })
    },
    { capture: true, passive: true },
  )
  // A finger that stops a page has come down before the end that it causes. A later one finds the page at rest.
  document.addEventListener(
    'scrollend',
    ({ target, timeStamp }) => {
      const last = scrolled.get(target as Element)
      if (last) last.ms = timeStamp - last.at
    },
    { capture: true, passive: true },
  )
  // Without such a listener Safari shows no `:active` while a finger is down.
  document.addEventListener(
    'touchstart',
    (event) => {
      // Under another finger a page does not roll on.
      const most = event.touches.length > event.changedTouches.length ? ROLLING_MS : LATE_MS
      const rolls = (on: EventTarget | null) => {
        const page = (on as Element).closest('.pan, .page, .overlay, .details, .tabs')
        const last = page && scrolled.get(page)
        return last && event.timeStamp - last.at <= Math.min(last.ms, most)
      }
      // As everywhere on a tablet. Otherwise a finger that stops a long page would operate whatever has just come under it.
      if (rolls(event.target)) event.stopPropagation()
      for (const { identifier, target, clientX: x, clientY: y } of event.changedTouches)
        if (rolls(target)) down.delete(identifier)
        else down.set(identifier, { x, y, button: meant(target as Element, x, y) })
    },
    { capture: true, passive: true },
  )
  // A finger that moves turns or scrolls the page. Chrome says so itself, but late, and then to every finger on the glass.
  document.addEventListener(
    'touchmove',
    ({ changedTouches }) => {
      for (const { identifier, clientX, clientY } of changedTouches) {
        const from = down.get(identifier)
        if (from && Math.hypot(clientX - from.x, clientY - from.y) >= SLOP_PX) down.delete(identifier)
      }
    },
    { passive: true },
  )
  // After half a second Android would take the finger away for a menu.
  document.addEventListener('contextmenu', (event) => {
    if (event.pointerType === 'touch') event.preventDefault()
  })
  document.addEventListener(
    'touchend',
    (event) => {
      for (const { identifier, clientX, clientY } of event.changedTouches) {
        const finger = down.get(identifier)
        down.delete(identifier)
        if (!finger?.button?.matches('button:enabled:not(.claims), .bat')) continue
        if (event.cancelable) event.preventDefault()
        const { x, y, button } = finger
        // Two fingers on one button press it once.
        for (const [other, { button: same }] of down) if (same === button) down.delete(other)
        const { left, top, width, height } = button.getBoundingClientRect()
        const middle = document.elementFromPoint(left + width / 2, top + height / 2)
        // The finger means the button that it touched, also from just beside it or on a page that still turns. The button
        // only has to be there still. At the end of a long page its middle may be hidden.
        if (!button.contains(middle) && meant(document.elementFromPoint(x, y), x, y) !== button) continue
        // The browser gives the focus only with its own click. Without it, a keyboard would go on typing into the details.
        // Another finger that is down may hold a button, and that one lets go when it loses the focus.
        if (!event.touches.length) button.focus({ preventScroll: true })
        document.documentElement.toggleAttribute('data-finger', true)
        button.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX, clientY, detail: 1 }))
      }
    },
    { passive: false },
  )
  // The browser's own click would be a second one. While a page still turns, nothing above can prevent it.
  document.addEventListener(
    'click',
    (event) => {
      const button = (event.target as Element).closest('button, .bat')
      if (TOUCHES && event.pointerType === 'touch' && button) event.stopPropagation()
    },
    { capture: true },
  )
}

/** Why a tap cannot be carried out, in words for the user, or nothing. */
function refuse(def: ControlDef, op: Op, value: string | number | undefined): string | undefined {
  const { label, capability, ops } = def
  if (capability === 'UNSUPPORTED') return `${label}: TouchDeck cannot operate this control on this aircraft yet.`
  if (!ops.length) return `${label} is only shown. TouchDeck cannot operate it on this aircraft.`
  if (op !== 'set' || value !== undefined) return
  return capability === 'WRITE'
    ? `${label} does not report its position. Tap the position you want instead.`
    : `${label}: the simulator has not reported its position yet. Try again in a moment.`
}

function nightSwitch(): HTMLElement {
  const word = h('span', { class: 'state' })
  const button = h('button', { type: 'button', class: 'night' }, h('span', {}, 'NIGHT'), word)
  const set = (night: boolean) => {
    const page = document.documentElement
    page.toggleAttribute('data-night', night)
    button.setAttribute('aria-pressed', String(night))
    word.textContent = night ? 'ON' : 'OFF'
    const colour = getComputedStyle(page).getPropertyValue('--well').trim()
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colour)
  }
  button.onclick = () => {
    const night = !document.documentElement.hasAttribute('data-night')
    set(night)
    memory.set('night', String(night))
  }
  set(memory.get('night') === 'true')
  return button
}
