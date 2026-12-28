import { placeOn } from '../shared/board.ts'
import { type AircraftView, type ControlDef, SECTIONS, type Section } from '../shared/protocol.ts'
import { boardPage } from './board.ts'
import type { MakeControl } from './controls/control.ts'
import { h, memory } from './dom.ts'
import { createGuide } from './guide.ts'
import { mcdu, typeOn } from './mcdu.ts'

const SECTION_NAMES: Record<Section | 'guide', [short: string, long: string]> = {
  overhead: ['OVHD', 'overhead panel'],
  fcu: ['FCU', 'flight control unit'],
  efis: ['EFIS', 'display control panels'],
  pedestal: ['PED', 'pedestal'],
  // The aircraft names its keyboard units.
  mcdu: ['MCDU', 'flight management computer'],
  ecam: ['ECAM', 'system display control'],
  displays: ['DISP', 'displays'],
  flight: ['F/CTL', 'flight controls'],
  // Not a part of the cockpit. Only an aircraft with a guide has this button.
  guide: ['GUIDE', 'every step of a flight'],
}

const SMALLEST_PX = 14
const LARGEST_PX = 26
/** How wide a panel may ask to be, in em. It grows to fill its row anyway. */
/** So long a control stays marked after "Show me where". */
const WHERE_MS = 6000
const FOLDS = [200, 45, 34, 26, 23, 20, 17]

export type MakeElement = (def: ControlDef, maker?: MakeControl) => HTMLElement

/** The section rail, the page tabs, and one horizontal scroller with every page of the aircraft. */
export function createPager() {
  const pager = h('main', { class: 'pager' })
  const tabs = h('nav', { class: 'tabs', 'aria-label': 'Pages' })
  const rail = h('nav', { class: 'rail', 'aria-label': 'Sections' })
  const sections = [...SECTIONS, 'guide' as const].map((section) => {
    const [short, long] = SECTION_NAMES[section]
    const button = h('button', { type: 'button', 'aria-label': `${short}, ${long}`, disabled: true }, short)
    button.onclick = () => goTo(pages.findIndex((page) => page.section === section))
    rail.append(button)
    return { section, button }
  })

  let pages: { section: Section | 'guide'; title: string; el: HTMLElement; open?: () => void }[] = []
  let current = -1
  // Tablets load the app again after a long sleep, and an aircraft goes away and comes back. The user stays here.
  let last = memory.get('page') ?? ''

  // From the first move of a swipe until the page stands still.
  let turning = false

  const goTo = (index: number) => {
    if (turning) {
      // The rest of the swipe would take the pager back to its own page. Without a box there is nothing left to roll.
      pager.hidden = true
      pager.getBoundingClientRect()
      pager.hidden = false
    }
    // Instant, because a smooth jump would drag all pages in between across the screen.
    pager.scrollTo({ left: index * pager.clientWidth, behavior: 'instant' })
    showCurrent()
  }

  const mark = (button: HTMLElement, is: boolean) => {
    if (is) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  }

  const showCurrent = () => {
    const index = Math.min(pages.length - 1, Math.round(pager.scrollLeft / (pager.clientWidth || 1)))
    if (index === current) return
    const before = pages[current]?.section
    current = index
    const page = pages[index]
    for (const { section, button } of sections) mark(button, section === page?.section)
    if (before !== page?.section || !page) showTabs()
    for (const tab of tabs.querySelectorAll('button')) mark(tab, tab.value === String(index))
    tabs.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
    showMore()
    if (!page) return
    page.open?.()
    last = `${page.section}/${page.title}`
    memory.set('page', last)
  }

  /** Arrows at the ends of the row say that there are more tabs. */
  const showMore = () => {
    const { scrollLeft, clientWidth, scrollWidth } = tabs
    tabs.toggleAttribute('data-before', scrollLeft > 1)
    tabs.toggleAttribute('data-after', scrollLeft + clientWidth < scrollWidth - 1)
  }
  tabs.addEventListener('scroll', showMore, { passive: true })

  const showTabs = () => {
    const section = pages[current]?.section
    const own = pages.filter((page) => page.section === section)
    if (own.length === 1) return tabs.replaceChildren(h('h1', {}, own[0]?.title ?? ''))
    tabs.replaceChildren(
      ...own.map((page) => {
        const index = pages.indexOf(page)
        const tab = h('button', { type: 'button', value: String(index) }, page.title)
        tab.onclick = () => goTo(index)
        return tab
      }),
    )
  }

  let width = 0
  const fitAll = () => {
    const { clientWidth, clientHeight } = pager
    if (!clientWidth || !clientHeight) return
    width = clientWidth
    for (const { el } of pages) {
      for (const key of el.querySelectorAll('[data-lifted]')) key.removeAttribute('data-lifted')
      // A drawn panel and the guide have their own scale.
      if (el.matches('.guide, :has(.board)')) continue
      fit(el)
      level(el)
    }
    // A new width would leave the scroller between two pages.
    if (current >= 0) pager.scrollTo({ left: current * clientWidth, behavior: 'instant' })
  }

  pager.addEventListener(
    'scroll',
    () => {
      turning = true
      // With a new width the old place means another page, until fitAll has gone back to the right one.
      if (pager.clientWidth === width) showCurrent()
    },
    { passive: true },
  )
  let marked: ReturnType<typeof setTimeout> | undefined
  const unmark = () => {
    for (const el of pager.querySelectorAll('[data-where]')) el.removeAttribute('data-where')
  }

  /** Opens the page of the first of these controls and marks them there. Without a control it opens the named page. */
  const showWhere = (ids: string[], name?: string) => {
    const others = pages.filter(({ section }) => section !== 'guide')
    const pageOf = (selector: string) => others.find(({ el }) => el.querySelector(selector))
    // A control can also have a window or a light on another page. The user looks for the thing to operate.
    const home = (id: string) =>
      pageOf(`[data-id="${id}"]:not([data-look="window"], [data-look="light"])`) ?? pageOf(`[data-id="${id}"]`)
    const page = ids.map(home).find(Boolean) ?? others.find(({ section, title }) => `${section}/${title}` === name)
    if (!page) return
    clearTimeout(marked)
    unmark()
    goTo(pages.indexOf(page))
    const found = ids.flatMap((id) => [...page.el.querySelectorAll(`[data-id="${id}"]`)])
    for (const el of found) el.toggleAttribute('data-where', true)
    found[0]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    marked = setTimeout(unmark, WHERE_MS)
  }

  pager.addEventListener('scrollend', () => {
    turning = false
  })
  new ResizeObserver(fitAll).observe(pager)
  new ResizeObserver(showMore).observe(tabs)
  document.fonts.addEventListener('loadingdone', fitAll)

  return {
    pager,
    rail,
    tabs,
    /** Builds all pages. The user stays on the page, or at least in the section, if the new aircraft has it. */
    show(view: AircraftView | null, make: MakeElement) {
      const onBoard = placeOn(view?.pages.flatMap(({ board }) => board ?? []) ?? [])
      pages = (view?.pages ?? []).flatMap(({ section, title, panels = [], board }) => {
        if (view && board) return [{ section, title, el: boardPage(title, board, view.controls, make) }]
        const filled = panels.flatMap((panel) => {
          const own = view?.controls.filter((def) => def.section === section && def.panel === panel) ?? []
          // What has its place on a board does not stand in a list again.
          const defs = own.filter(({ id, ops }) => !onBoard(id, ops.length > 0))
          // Only an aircraft without this list is asked by the name of the panel.
          const keyboard = view?.keyboards?.some((unit) => unit.panel === panel) ?? panel.startsWith('MCDU')
          return defs.length ? [fieldset(panel, defs, make, keyboard)] : []
        })
        if (!filled.length) return []
        const el = h('section', { class: 'page', 'aria-label': title }, ...filled)
        return [{ section, title, el }]
      })
      if (view?.guide)
        pages.push({ section: 'guide', title: 'Flight guide', ...createGuide(view, view.guide, make, showWhere) })
      pager.replaceChildren(...pages.map(({ el }) => el))
      for (const { section, button } of sections) {
        button.disabled = !pages.some((page) => page.section === section)
        button.hidden = section === 'guide' && button.disabled
      }
      const units = sections.find(({ section }) => section === 'mcdu')?.button
      const [short, long] = SECTION_NAMES.mcdu
      const name = view?.keyboards?.[0]?.name ?? short
      units?.replaceChildren(name)
      units?.setAttribute('aria-label', `${name}, ${long}`)
      current = -1
      fitAll()
      const page =
        pages.find(({ section, title }) => last === `${section}/${title}`) ??
        pages.find(({ section }) => last.startsWith(`${section}/`))
      goTo(page ? pages.indexOf(page) : 0)
      if (pages.length) return
      tabs.replaceChildren()
      for (const { button } of sections) mark(button, false)
    },
    /** Pages that cannot be operated can still be turned. */
    setReady(is: boolean) {
      for (const { el } of pages) el.inert = !is
    },
    /** A physical keyboard types into the MCDU on screen. */
    type(event: KeyboardEvent) {
      const page = pages[current]?.el
      if (page && !page.inert) typeOn(page, event)
    },
  }
}

function fieldset(title: string, defs: ControlDef[], make: MakeElement, keyboard: boolean): HTMLElement {
  const operated = defs.filter(({ type }) => type !== 'display')
  const silent = operated.filter(({ capability }) => capability === 'WRITE')
  const all = silent.length === operated.length
  // One note for the whole panel is calmer than the same words under every button. Keys have no room for words at all.
  const quiet = all || keyboard ? silent.length > 0 : silent.length > 3 && silent.every(({ type }) => type === 'button')
  const notes = quiet ? [all ? 'no feedback' : 'keys: no feedback'] : []
  if (keyboard && defs.some(({ type, capability }) => type === 'button' && capability === 'UNSUPPORTED'))
    notes.push('crossed out: unsupported')
  const el = h(
    'fieldset',
    { class: 'panel', 'data-quiet': quiet },
    h('legend', {}, title, ...(notes.length ? [h('small', {}, notes.join(', '))] : [])),
    keyboard ? mcdu(defs, make) : h('div', { class: 'controls' }, ...defs.map((def) => make(def))),
  )
  el.style.setProperty('--grow', String(defs.length))
  return el
}

/**
 * Silent keys have no line of words below them. Beside controls that have one, they move up by that line, so that all
 * caps of a row stand level. The row is high enough for that already, so the page still fits.
 */
function level(page: HTMLElement) {
  for (const panel of page.querySelectorAll('[data-quiet] .controls')) {
    const items = [...panel.children].map((el) => {
      const words = el.querySelector('.control > .word')
      return {
        el,
        bottom: el.getBoundingClientRect().bottom,
        silent: words?.clientHeight === 0,
        speaks: !!words?.clientHeight,
      }
    })
    for (const { el, bottom } of items.filter(({ silent }) => silent))
      el.toggleAttribute(
        'data-lifted',
        items.some((other) => other.speaks && Math.abs(other.bottom - bottom) < 1),
      )
  }
}

/**
 * Makes everything on a page as large as the page allows. If the smallest size is too large, the page scrolls.
 * A wide panel can also fold into more rows, so that others stand beside it. The widths that give the largest text win.
 */
function fit(page: HTMLElement) {
  const panels = [...page.children] as HTMLElement[]
  page.removeAttribute('data-scrolls')
  page.style.fontSize = `${SMALLEST_PX}px`
  for (const panel of panels) panel.style.flex = '0 0 max-content'
  const widths = panels.map((panel) => Math.ceil(panel.offsetWidth) / SMALLEST_PX)
  const fold = (width: number) => {
    for (const [i, panel] of panels.entries()) panel.style.flex = `var(--grow) 1 ${Math.min(widths[i] ?? 0, width)}em`
  }
  const folds = panels.length > 1 ? FOLDS : FOLDS.slice(0, 1)
  const fits = (px: number) => {
    page.style.fontSize = `${px}px`
    return folds.some((width) => {
      fold(width)
      return page.scrollHeight <= page.clientHeight && page.scrollWidth <= page.clientWidth
    })
  }
  if (fits(LARGEST_PX)) return
  if (!fits(SMALLEST_PX)) {
    fold(FOLDS[0] ?? 0)
    page.setAttribute('data-scrolls', '')
    return
  }
  let low = SMALLEST_PX
  let high = LARGEST_PX
  while (high - low > 0.5) {
    const middle = (low + high) / 2
    if (fits(middle)) low = middle
    else high = middle
  }
  fits(low)
}
