import {
  again,
  finish,
  type Guide,
  type GuideControl,
  type GuidePhase,
  type GuideStep,
  isAutomatic,
  type Mark,
  markOf,
  type Progress,
  readProgress,
  reported,
  tap,
} from '../shared/guide.ts'
import type { AircraftView } from '../shared/protocol.ts'
import { makeControl } from './controls/index.ts'
import { h, memory } from './dom.ts'
import type { MakeElement } from './pages.ts'

/** The tick of a step stays on screen so long before the next step opens. */
const TICK_MS = 800
const SURE_MS = 4000

const MARKS: Record<Mark, { sign: string; note: string; said: string }> = {
  auto: { sign: '✓', note: '', said: 'Done. The aircraft reports it.' },
  hand: { sign: '✓', note: 'by hand', said: 'Done. You ticked this step yourself.' },
  skip: { sign: '–', note: 'skipped', said: 'Skipped. The aircraft did not confirm this step.' },
}

interface Item {
  step: GuideStep
  card: HTMLElement
  row: HTMLElement
  show(mark: Mark | undefined): void
}

/** Writes only what is new. So a screen reader says it once, and a finger never loses the text below it. */
const write = (el: HTMLElement, text: string) => {
  if (el.textContent !== text) el.textContent = text
}

const button = (text: string, onclick: () => void, attributes: Record<string, string | boolean> = {}) => {
  const el = h('button', { type: 'button', class: 'push', ...attributes }, text)
  el.onclick = onclick
  return el
}

/**
 * The page that leads through a whole flight. Where the simulator reports a switch, only that report ticks the step,
 * never the tap on the switch. The page presses nothing by itself.
 */
export function createGuide(
  { key, controls }: AircraftView,
  guide: Guide,
  make: MakeElement,
  showWhere: (ids: string[], page?: string) => void,
) {
  const defs = new Map(controls.map((def) => [def.id, def]))
  const values = new Map<string, string | number | null>()
  const positionOf = (id: string) => values.get(id) ?? null
  const isRight = ({ id, is }: GuideControl) => !is || is.includes(String(positionOf(id)))

  let progress = readProgress(memory.get(`guide/${key}`))
  /** Each phase is built when it is first opened, and kept: its controls stay up to date. */
  const built = new Map<GuidePhase, Item[]>()
  let phase: GuidePhase | undefined
  let items: Item[] = []
  /** The open step, and whether it was done when the page looked last. */
  let at = 0
  let was = false
  /** The user opened a finished step on purpose. */
  let stay = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let waiting = false

  const save = (now: Progress) => {
    progress = now
    memory.set(`guide/${key}`, JSON.stringify(now))
    refresh()
  }

  /** The states of many controls come one after the other. One look after the last of them is enough. */
  const later = () => {
    if (!waiting) queueMicrotask(refresh)
    waiting = true
  }

  const build = (own: GuidePhase, step: GuideStep, i: number): Item => {
    const automatic = isAutomatic(step)
    const wanted: { control: GuideControl; need: HTMLElement }[] = []
    const parts = (step.controls ?? []).flatMap((control) => {
      const def = defs.get(control.id)
      if (!def) return []
      const el = make(def, (def, send) => {
        const made = makeControl(def, send)
        return {
          el: made.el,
          update(state) {
            made.update(state)
            values.set(def.id, state.value)
            later()
          },
        }
      })
      if (!control.is) return [el]
      const need = h('small', { class: 'need' })
      wanted.push({ control, need })
      return [h('div', {}, el, need)]
    })
    const status = h('p', { class: 'said', role: 'status' })
    const main = button('', () => {
      stay = false
      save(tap(progress, own, step))
    })
    const where = button('Show me where', () => {
      // First what is still wrong.
      const sorted = [...(step.controls ?? [])].sort((a, b) => Number(isRight(a)) - Number(isRight(b)))
      showWhere(
        sorted.map(({ id }) => id),
        step.panel,
      )
    })
    const to = step.to ? [h('b', { class: 'to' }, step.to)] : []
    const card = h(
      'article',
      { class: 'card', tabindex: '-1', hidden: true },
      h('h2', {}, step.do),
      ...to,
      h('p', {}, step.why),
      ...(step.how ? [h('p', { class: 'how' }, step.how)] : []),
      ...(parts.length ? [h('div', { class: 'controls' }, ...parts)] : []),
      status,
      h('div', { class: 'act' }, main, ...(parts.length || step.panel ? [where] : [])),
    )
    const tick = h('span', { class: 'tick' })
    const note = h('small', { class: 'who' })
    const row = button('', () => open(i), { class: 'step' })
    row.append(tick, h('span', {}, `${step.do} `, note), ...to.map((el) => el.cloneNode(true)))

    const show = (mark: Mark | undefined) => {
      for (const el of [card, row])
        if (mark) el.dataset.mark = mark
        else delete el.dataset.mark
      write(tick, mark ? MARKS[mark].sign : '')
      write(note, mark ? MARKS[mark].note : '')
      for (const { control, need } of wanted) {
        const right = isRight(control)
        need.toggleAttribute('data-right', right)
        write(need, right ? `✓ ${positionOf(control.id)}` : `needs ${control.is?.join(' or ')}`)
      }
      const open = !automatic
        ? 'Do this, then tap Done.'
        : reported(step, positionOf) === null
          ? 'TouchDeck cannot see this switch now. Look at it in the cockpit, then tap Skip.'
          : 'Set it here or in the cockpit. The tick comes when the aircraft reports it.'
      write(status, mark ? MARKS[mark].said : open)
      write(main, mark ? 'Undo' : automatic ? 'Skip' : 'Done')
      main.hidden = mark === 'auto'
      main.toggleAttribute('data-ready', !mark && !automatic)
    }
    return { step, card, row, show }
  }

  const go = (by: number) => {
    const next = phase && guide.phases[guide.phases.indexOf(phase) + by]
    if (next) showPhase(next)
  }

  const back = button('‹', () => go(-1), { 'aria-label': 'Previous phase' })
  const on = button('›', () => go(1), { 'aria-label': 'Next phase' })
  const options = guide.phases.map(() => h('option'))
  const select = h('select', { class: 'push', 'aria-label': 'Phase of the flight' }, ...options)
  select.onchange = () => {
    const chosen = guide.phases[select.selectedIndex]
    if (chosen) showPhase(chosen)
  }
  const count = h('p', { class: 'count' })
  const cards = h('div', { class: 'now' })
  const nextName = h('span')
  const nextNote = h('small', { class: 'left' })
  const finishPhase = () => {
    if (phase) save(finish(progress, phase, positionOf))
    go(1)
  }
  const next = button('', finishPhase, { class: 'push next' })
  next.append(nextName, nextNote)
  const repeat = button('Do this phase again', () => {
    if (!phase) return
    save(again(progress, phase))
    showPhase(phase)
  })
  const rows = h('ol', { class: 'steps' })
  let sure: ReturnType<typeof setTimeout> | undefined
  const ask = (is: boolean) => {
    clearTimeout(sure)
    sure = is ? setTimeout(() => ask(false), SURE_MS) : undefined
    write(restart, is ? 'Clear all ticks? Tap again' : 'Start over')
  }
  const restart = button('Start over', () => {
    const [first] = guide.phases
    if (!sure || !first) return ask(true)
    ask(false)
    save(readProgress(null))
    showPhase(first)
  })

  const flight = h(
    'div',
    { class: 'flight' },
    h('header', {}, back, select, on, count),
    cards,
    h('div', { class: 'after' }, next, repeat),
    rows,
    h('footer', {}, h('p', { class: 'credit' }, guide.credit), restart),
  )
  const el = h('section', { class: 'page guide', 'aria-label': 'Flight guide' }, flight)
  new ResizeObserver(() => {
    el.removeAttribute('data-scrolls')
    el.toggleAttribute('data-scrolls', el.scrollHeight > el.clientHeight)
  }).observe(flight)

  const refresh = () => {
    waiting = false
    if (!phase) return
    const now = phase
    const marks = items.map(({ step }) => markOf(progress, now, step, positionOf))
    for (const [i, { show }] of items.entries()) show(marks[i])
    for (const [i, { title }] of guide.phases.entries())
      if (options[i]) write(options[i], `${progress.finished.includes(title) ? '✓ ' : ''}${i + 1}. ${title}`)
    const left = marks.filter((mark) => !mark).length
    const skipped = marks.filter((mark) => mark === 'skip').length
    write(count, `${marks.length - left - skipped} of ${marks.length} done${skipped ? `, ${skipped} skipped` : ''}`)
    const following = guide.phases[guide.phases.indexOf(now) + 1]
    const finished = progress.finished.includes(now.title)
    write(nextName, following ? `Next: ${following.title}` : 'Finish the flight')
    write(nextNote, left ? `${left} ${left === 1 ? 'step' : 'steps'} still open` : '')
    next.toggleAttribute('data-ready', !left)
    next.hidden = finished && !following
    repeat.hidden = !finished

    const done = !!marks[at]
    if (!done) clearTimeout(timer)
    else if (!was && !stay) timer = setTimeout(() => open(nextOpen()), TICK_MS)
    // The switch has left its position, so its next tick is a new one.
    const step = items[at]?.step
    if (!done && step && reported(step, positionOf) === false) stay = false
    was = done
  }

  /** The next step without a mark, or else the first one. */
  const nextOpen = () => {
    const now = phase
    const isOpen = items.map(({ step }) => !!now && !markOf(progress, now, step, positionOf))
    const after = isOpen.indexOf(true, at + 1)
    return after < 0 ? isOpen.indexOf(true) : after
  }

  const open = (i: number) => {
    clearTimeout(timer)
    const item = items[i]
    if (!phase || !item) return
    const hadFocus = cards.contains(document.activeElement)
    at = i
    for (const { card, row } of items) {
      card.hidden = card !== item.card
      if (row === item.row) row.setAttribute('aria-current', 'step')
      else row.removeAttribute('aria-current')
    }
    if (hadFocus) item.card.focus({ preventScroll: true })
    el.scrollTo({ top: 0, behavior: 'instant' })
    was = stay = !!markOf(progress, phase, item.step, positionOf)
    refresh()
  }

  const showPhase = (chosen: GuidePhase) => {
    phase = chosen
    items = built.get(chosen) ?? chosen.steps.map((step, i) => build(chosen, step, i))
    built.set(chosen, items)
    cards.replaceChildren(...items.map(({ card }) => card))
    rows.replaceChildren(...items.map(({ row }) => h('li', {}, row)))
    const index = guide.phases.indexOf(chosen)
    save({ ...progress, phase: chosen.title })
    select.selectedIndex = index
    back.disabled = index === 0
    on.disabled = index === guide.phases.length - 1
    at = -1
    open(Math.max(0, nextOpen()))
  }

  return {
    el,
    /** Called whenever the user comes to the page. */
    open() {
      const last = guide.phases.find(({ title }) => title === progress.phase) ?? guide.phases[0]
      if (!phase && last) showPhase(last)
    },
  }
}
