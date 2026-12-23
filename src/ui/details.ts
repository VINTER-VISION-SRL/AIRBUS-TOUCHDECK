import type { LogEntry, ServerMessage } from '../shared/protocol.ts'
import type { Cockpit } from './app.ts'
import { h } from './dom.ts'
import type { Ack, Link } from './link.ts'

type Message<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>

interface Facts {
  up: boolean
  hello: Message<'hello'> | undefined
  status: Message<'status'> | undefined
  cockpit: Cockpit | undefined
}

const LOG_LINES = 300

const CAPABILITIES = {
  READ_WRITE: 'shown and operated',
  READ: 'only shown',
  WRITE: 'operated without feedback',
  UNSUPPORTED: 'not available yet',
}

/** What a developer or a problem report needs: aircraft, link, the last touched control and the live log. */
export function createDetails(link: Link) {
  let facts: Facts = { up: false, hello: undefined, status: undefined, cockpit: undefined }
  let last: string | undefined
  let onClose = () => {}
  const about = h('dl')
  const touched = h('dl')
  const actions = h('div', { class: 'choices' })
  const log = h('ol', { class: 'log', tabindex: '0', 'aria-label': 'Log' })
  const copy = h('button', { type: 'button' }, 'Copy details')
  const close = h('button', { type: 'button' }, 'Close')
  const el = h(
    'aside',
    // A click on its text gives it the focus. Otherwise a physical keyboard would go on typing into the MCDU.
    { class: 'details', 'aria-label': 'Details', tabindex: '-1', hidden: true },
    h('header', {}, h('h2', {}, 'Details'), copy, close),
    about,
    actions,
    h('h3', {}, 'Last touched control'),
    touched,
    h('h3', {}, 'Log'),
    log,
  )

  const draw = () => {
    if (el.hidden) return
    list(about, aboutFacts(facts))
    list(touched, touchedFacts(facts.cockpit, last))
    drawActions()
  }

  let drawn = ''
  const drawActions = () => {
    const { hello, cockpit } = facts
    const wanted = JSON.stringify([hello?.mode, hello?.aircraft, cockpit?.view.key, cockpit?.view.manual])
    if (wanted === drawn) return
    drawn = wanted
    actions.replaceChildren()
    if (cockpit?.view.manual) {
      const back = h('button', { type: 'button' }, 'Stop using this layout')
      back.onclick = () => link.send({ type: 'select', key: null })
      actions.append(back)
    }
    if (hello?.mode !== 'mock') return
    actions.append(h('p', {}, 'Load another mock aircraft'))
    for (const { key, name } of hello.aircraft) {
      const load = h('button', { type: 'button', 'aria-pressed': String(key === cockpit?.view.key) }, name)
      load.onclick = () => link.send({ type: 'mock', aircraft: key })
      actions.append(load)
    }
  }

  copy.onclick = () => {
    const facts = [...el.querySelectorAll('dt')].map((dt) => `${dt.textContent}: ${dt.nextElementSibling?.textContent}`)
    const text = h(
      'textarea',
      { readonly: true },
      [...facts, '', ...[...log.children].map((li) => li.textContent)].join('\n'),
    )
    // `navigator.clipboard` does not exist on plain http pages.
    el.append(text)
    text.select()
    const done = document.execCommand('copy')
    text.remove()
    copy.focus()
    copy.textContent = done ? 'Copied' : 'Copying is not allowed here'
    setTimeout(() => {
      copy.textContent = 'Copy details'
    }, 2_000)
  }

  const show = (is: boolean) => {
    el.hidden = !is
    log.replaceChildren()
    if (facts.up) link.send({ type: 'debug', on: is })
    draw()
  }
  close.onclick = () => {
    show(false)
    onClose()
  }
  el.onkeydown = ({ key }) => {
    if (key === 'Escape') close.click()
  }

  return {
    el,
    onClose(handler: () => void) {
      onClose = handler
    },
    toggle() {
      const open = el.hidden !== false
      show(open)
      if (open) close.focus()
      return open
    },
    update(next: Facts) {
      const reconnected = next.up && !facts.up
      facts = next
      // The server forgets the wish for a log with the old connection.
      if (reconnected && !el.hidden) show(true)
      else draw()
    },
    touched(id: string) {
      last = id
      draw()
    },
    log(entries: LogEntry[]) {
      if (el.hidden) return
      const atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 8
      log.append(...entries.map(line))
      while (log.children.length > LOG_LINES) log.firstElementChild?.remove()
      if (atEnd) log.scrollTop = log.scrollHeight
    },
  }
}

/** Local time, like in the window on the PC. */
const clock = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
})

function line({ t, level, area, msg, data }: LogEntry): HTMLElement {
  const more = data && Object.keys(data).length ? ` ${JSON.stringify(data)}` : ''
  return h('li', { 'data-level': level }, `${clock.format(t)} ${level} ${area}: ${msg}${more}`)
}

const list = (dl: HTMLElement, facts: Record<string, string | undefined>) =>
  dl.replaceChildren(
    ...Object.entries(facts).flatMap(([name, value]) =>
      value === undefined ? [] : [h('dt', {}, name), h('dd', {}, value)],
    ),
  )

function aboutFacts({ up, hello, status, cockpit }: Facts) {
  const view = cockpit?.view
  const count = (capability: string) => view?.controls.filter((def) => def.capability === capability).length ?? 0
  const counts = Object.entries(CAPABILITIES).map(([capability, words]) => `${count(capability)} ${words}`)
  return {
    Aircraft: view ? `${view.name} (${view.key})` : 'none',
    Detected: status?.detected && `${status.detected.title}, ${status.detected.path}`,
    Chosen: view && (view.manual ? 'by hand' : 'automatically'),
    Link: up ? `connected, ${status?.state ?? 'no status yet'}` : 'no connection',
    Simulator: status?.simulator,
    Version: hello && `${hello.version}, ${hello.mode === 'mock' ? 'mock simulator' : 'real simulator'}`,
    Controls: view && counts.join(', '),
  }
}

function touchedFacts(cockpit: Cockpit | undefined, id: string | undefined): Record<string, string | undefined> {
  const def = cockpit?.view.controls.find((control) => control.id === id)
  if (!cockpit || !def) return { Control: 'none yet' }
  const { value = null, lit } = cockpit.states.get(def.id) ?? {}
  const answer = cockpit.answers.get(def.id)
  return {
    Control: `${def.label} (${def.id})`,
    Type: `${def.type}, ${def.capability}, confidence ${def.confidence}`,
    Operations: def.ops.join(', ') || 'none',
    Note: def.note,
    Value: `${value ?? 'not reported'}${lit ? `, lit: ${lit.join(', ') || 'none'}` : ''}`,
    'Last answer': answer ? answerWords(answer) : undefined,
  }
}

const answerWords = (answer: Ack) =>
  answer.ok ? (answer.confirmed ? 'confirmed' : 'sent') : `${answer.error}: ${answer.message}`
