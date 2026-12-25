import { type AircraftView, type ControlDef, SECTIONS, type Section } from '../shared/protocol.ts'
import { h, memory } from './dom.ts'
import { mcdu, typeOn } from './mcdu.ts'

const SECTION_NAMES: Record<Section, [short: string, long: string]> = {
  overhead: ['OVHD', 'overhead panel'],
  fcu: ['FCU', 'flight control unit'],
  efis: ['EFIS', 'display control panels'],
  pedestal: ['PED', 'pedestal'],
  mcdu: ['MCDU', 'flight management computer'],
  ecam: ['ECAM', 'system display control'],
  displays: ['DISP', 'displays'],
  flight: ['F/CTL', 'flight controls'],
}

const SMALLEST_PX = 14
const LARGEST_PX = 26

export type MakeElement = (def: ControlDef) => HTMLElement

/** The section rail, the page tabs, and one horizontal scroller with every page of the aircraft. */
export function createPager() {
  const pager = h('main', { class: 'pager' })
  const tabs = h('nav', { class: 'tabs', 'aria-label': 'Pages' })
  const rail = h('nav', { class: 'rail', 'aria-label': 'Sections' })
  const sections = SECTIONS.map((section) => {
    const [short, long] = SECTION_NAMES[section]
    const button = h('button', { type: 'button', 'aria-label': `${short}, ${long}`, disabled: true }, short)
    button.onclick = () => goTo(pages.findIndex((page) => page.section === section))
    rail.append(button)
    return { section, button }
  })

  let pages: { section: Section; title: string; el: HTMLElement }[] = []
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
    if (!page) return
    last = `${page.section}/${page.title}`
    memory.set('page', last)
  }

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

  const fitAll = () => {
    const { clientWidth, clientHeight } = pager
    if (!clientWidth || !clientHeight) return
    for (const { el } of pages) {
      for (const key of el.querySelectorAll('[data-lifted]')) key.removeAttribute('data-lifted')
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
      showCurrent()
    },
    { passive: true },
  )
  pager.addEventListener('scrollend', () => {
    turning = false
  })
  new ResizeObserver(fitAll).observe(pager)
  document.fonts.addEventListener('loadingdone', fitAll)

  return {
    pager,
    rail,
    tabs,
    /** Builds all pages. The user stays on the page, or at least in the section, if the new aircraft has it. */
    show(view: AircraftView | null, make: MakeElement) {
      pages = (view?.pages ?? []).flatMap(({ section, title, panels }) => {
        const filled = panels.flatMap((panel) => {
          const defs = view?.controls.filter((def) => def.section === section && def.panel === panel) ?? []
          return defs.length ? [fieldset(panel, defs, make)] : []
        })
        if (!filled.length) return []
        const el = h('section', { class: 'page', 'aria-label': title }, ...filled)
        return [{ section, title, el }]
      })
      pager.replaceChildren(...pages.map(({ el }) => el))
      for (const { section, button } of sections) button.disabled = !pages.some((page) => page.section === section)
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

function fieldset(title: string, defs: ControlDef[], make: MakeElement): HTMLElement {
  const keyboard = defs[0]?.section === 'mcdu' && title.startsWith('MCDU')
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
    keyboard ? mcdu(defs, make) : h('div', { class: 'controls' }, ...defs.map(make)),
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

/** Makes everything on a page as large as the page allows. If the smallest size is too large, the page scrolls. */
function fit(page: HTMLElement) {
  const fits = (px: number) => {
    page.style.fontSize = `${px}px`
    return page.scrollHeight <= page.clientHeight && page.scrollWidth <= page.clientWidth
  }
  page.removeAttribute('data-scrolls')
  if (fits(LARGEST_PX)) return
  if (!fits(SMALLEST_PX)) return page.setAttribute('data-scrolls', '')
  let low = SMALLEST_PX
  let high = LARGEST_PX
  while (high - low > 0.5) {
    const middle = (low + high) / 2
    if (fits(middle)) low = middle
    else high = middle
  }
  fits(low)
}
