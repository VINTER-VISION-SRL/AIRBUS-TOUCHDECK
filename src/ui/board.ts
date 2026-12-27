import {
  type Board,
  type Box,
  CAP,
  type Colour,
  cornersOf,
  drawnOf,
  type Engraving,
  type Line,
  type Look,
  MIN_TEXT,
  type Part,
  type Plate,
  type Point,
  scaleOf,
  TOUCH,
  takesFinger,
  touchOf,
  type When,
} from '../shared/board.ts'
import type { ControlDef } from '../shared/protocol.ts'
import { claim } from './controls/claim.ts'
import { format, frame, type MakeControl, type Shown } from './controls/control.ts'
import { guarded } from './controls/guard.ts'
import { sliding } from './controls/lever.ts'
import { positions } from './controls/positions.ts'
import { pressable } from './controls/press.ts'
import { turning } from './controls/rotary.ts'
import { pointer } from './controls/selector.ts'
import { h } from './dom.ts'
import type { MakeElement } from './pages.ts'

/** Draws a part around its centre, in mm. What moves or lights up gets its look from attributes of the part. */
type Picture = (part: Part, small: number) => SVGElement[]

/** What the parts of one board share. `least` is a finger and `small` the smallest capital letter, in mm. */
interface Bench {
  least: number
  small: number
  defs: ReadonlyMap<string, ControlDef>
  make: MakeElement
  /** The window of a control shows what the user asks for at its knob. */
  windows: { id: string; ask: (wanted?: number) => void }[]
}

/** Where the index of a ring stands for its two positions, in degrees from the top. */
const RING = 37

function svg(
  tag: string,
  attributes: Record<string, string | number | undefined>,
  ...children: (Node | string)[]
): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag) as SVGElement
  for (const [name, value] of Object.entries(attributes)) if (value !== undefined) el.setAttribute(name, String(value))
  el.append(...children)
  return el
}
const rect = (name: string, [width, height]: Point, rx = 0, [x, y]: Point = [0, 0]) =>
  svg('rect', { class: name, x: x - width / 2, y: y - height / 2, width, height, rx })
const disc = (name: string, r: number, [cx, cy]: Point = [0, 0]) => svg('circle', { class: name, cx, cy, r })
const stroke = (name: string, [x1, y1]: Point, [x2, y2]: Point) => svg('line', { class: name, x1, y1, x2, y2 })
const tint = (el: SVGElement, colour: Colour) => {
  el.setAttribute('data-colour', colour)
  return el
}
const spoke = (angle: number, r: number): Point => {
  const turn = (angle * Math.PI) / 180
  return [r * Math.sin(turn), -r * Math.cos(turn)]
}

/** A thing that stands out of the panel: its shadow, itself, and the light on it from the top left. */
function solid(name: string, size: Point, round = false) {
  const shape = (name: string, at?: Point) =>
    round ? disc(name, Math.min(...size) / 2, at) : rect(name, size, 0.9, at)
  const shine = shape('shine')
  shine.setAttribute('fill', 'url(#shine)')
  return [shape('shadow', [0.4, 0.8]), shape(name), shine]
}

interface Style {
  at?: Point
  room?: number
  colour?: Colour | undefined
  anchor?: string | undefined
  turn?: number | undefined
}

/** Capitals `size` mm high. Without room they get smaller, but never too small to read, and then narrower. */
function words(name: string, text: string, size: number, small: number, style: Style = {}) {
  const { at: [x, y] = [0, 0], room = Infinity, colour, anchor = 'middle', turn } = style
  const lines = text.split('\n')
  const longest = Math.max(...lines.map((line) => line.length))
  const cap = Math.max(small, Math.min(size, room / (0.95 * longest)))
  return svg(
    'text',
    {
      class: name,
      'data-colour': colour,
      'font-size': cap / CAP,
      'text-anchor': anchor,
      transform: turn ? `rotate(${turn} ${x} ${y})` : undefined,
    },
    ...lines.map((line, i) =>
      svg(
        'tspan',
        {
          x,
          y: y + cap / 2 + 1.55 * cap * (i - (lines.length - 1) / 2),
          ...(0.95 * cap * line.length > room ? { textLength: room, lengthAdjust: 'spacingAndGlyphs' } : {}),
        },
        line,
      ),
    ),
  )
}

/** The teeth around a knob. They turn with it. */
const teeth = (r: number) => {
  const round = 2 * Math.PI * (r - 0.9)
  return svg('circle', { class: 'teeth', r: r - 0.9, 'stroke-dasharray': round / Math.round(round / 1.7) / 2 })
}

const lamp: Picture = ({ look, size, round, legends = [], text, textSize = 3 }, small) => {
  // A FIRE pushbutton has a dark face on a red plate.
  const fire = look === 'fire'
  const [width, height] = fire ? [0.78 * size[0], 0.76 * size[1]] : size
  const two = legends.length === 2
  return [
    ...solid(fire ? 'red' : 'glass', size, round),
    ...(fire ? [rect('glass', [width, height], 0.6)] : []),
    ...(two ? [stroke('divide', [1 - width / 2, 0], [width / 2 - 1, 0])] : []),
    ...legends.map(([word, colour = 'white', drawn = word], i) => {
      const y = two ? (i - 0.5) * (height / 2) : 0
      if (drawn === '-') return stroke('divide', [-width / 4, y], [width / 4, y])
      const el = words('legend', drawn, textSize, small, { at: [0, y], room: width - 2, colour })
      el.setAttribute('data-word', word.replaceAll('\n', ' '))
      return el
    }),
    ...(text ? [words('ink', text, textSize, small, { room: width - 2 })] : []),
  ]
}

/** How far the tip of a toggle stands from the middle, in mm. It stands in the middle while nothing is known. */
const lean = ({ size, across }: Part, at: number, count: number) =>
  size[across ? 0 : 1] * (0.6 * (at < 0 || count < 2 ? 0.5 : at / (count - 1)) - 0.3)

const PICTURES: Record<Look, Picture> = {
  korry: lamp,
  light: lamp,
  fire: lamp,
  key: ({ size, round, text, textSize = 3, textColour, colour, bars, led }, small) => {
    const [width, height] = size
    const y = bars ? 0.2 * height : led === true ? 0.14 * height : 0
    return [
      ...solid(colour === 'red' ? 'red' : 'dark', size, round),
      ...(bars
        ? [-1.1, 0, 1.1].map((dy) => tint(rect('strip', [width / 1.5, 0.6], 0, [0, dy - height / 4]), bars))
        : []),
      ...(led === true ? [tint(rect('strip', [width / 2.4, 0.8], 0.2, [0, -height / 3]), 'green')] : []),
      ...(Array.isArray(led)
        ? [tint(svg('path', { class: 'strip', d: `M${led[0] - 1.4} ${led[1] - 1.3}h2.8l-1.4 2.6z` }), 'green')]
        : []),
      ...(text ? [words('ink', text, textSize, small, { at: [0, y], room: width - 2, colour: textColour })] : []),
      ...(round && !text ? [disc('pit', 0.3 * width)] : []),
    ]
  },
  toggle: (part) => {
    const { size, across, show, states = [] } = part
    const base = 0.76 * Math.min(...size)
    // Turned by a quarter, "down" is "right".
    const turned = across ? 'rotate(-90)' : undefined
    const stick = svg('g', { class: 'stick', transform: turned }, stroke('arm', [0, 0], [0, 1]), disc('tip', 2.4))
    if (show !== undefined) stick.style.setProperty('--at', String(lean(part, show, states.length)))
    return [...solid('metal', [base, base], true), stick]
  },
  knob: ({ size, text, textSize = 3, angles = {}, names, nameSize = 2.8 }, small) => {
    const r = Math.min(...size) / 2
    const needle = () => stroke('needle', [0, -0.35 * r], [0, -0.88 * r])
    const side = (angle: number) => {
      const [x] = spoke(angle, 1)
      return Math.abs(x) < 0.3 ? 'middle' : x > 0 ? 'start' : 'end'
    }
    return [
      ...Object.values(angles).map((angle) => stroke('flow', spoke(angle, r + 0.5), spoke(angle, r + 2.2))),
      ...(names === false ? [] : Object.entries(angles)).map(([name, angle]) =>
        words('ink', name, nameSize, small, { at: spoke(angle, r + 3 + nameSize / 2), anchor: side(angle) }),
      ),
      ...(text ? [] : solid('dark', [2 * r, 2 * r], true)),
      svg('g', { class: 'aim' }, needle()),
      svg(
        'g',
        { class: 'hand' },
        ...(text
          ? [
              rect('metal', [0.16 * r, 0.8 * r], 0.5, [0, -0.5 * r]),
              rect('grip', [2 * r, 0.4 * r], 0.2 * r),
              words('ink', text, textSize, small, { room: 1.8 * r }),
            ]
          : [rect('grip', [0.6 * r, 1.9 * r], 0.25 * r), needle()]),
      ),
    ]
  },
  dial: ({ size, ring }) => {
    const r = Math.min(...size) / 2
    // The inner one of two knobs. The outer one is a part of its own, below it.
    if (ring) return [...solid('dark', [1.24 * r, 1.24 * r], true), teeth(0.62 * r), disc('pit', 0.42 * r)]
    const hand = svg('g', { class: 'hand' }, stroke('needle', [0, -0.35 * r], [0, -0.92 * r]))
    return [...solid('dark', [2 * r, 2 * r], true), disc('pit', 0.72 * r), hand]
  },
  fcu: ({ size }) => {
    const r = Math.min(...size) / 2
    return [...solid('metal', [2 * r, 2 * r], true), teeth(r), ...solid('dark', [1.4 * r, 1.4 * r], true)]
  },
  window: ({ size }) => [rect('glass', size, 0.6)],
  wheel: ({ size: [width, height] }) => [
    ...solid('dark', [width, height]),
    ...Array.from({ length: 12 }, (_, i) => {
      const y = height * ((i + 0.5) / 12 - 0.5)
      return stroke('divide', [0.5 - width / 2, y], [width / 2 - 0.5, y])
    }),
  ],
  lever: ({ size, handle = [0.84 * size[0], 0.2 * size[1]], text, textSize = 3 }, small) => [
    rect('trench', size, 1),
    svg(
      'g',
      { class: 'sled' },
      ...solid('head', handle),
      ...(text ? [words('ink', text, textSize, small, { room: handle[0] - 2 })] : []),
    ),
    svg('g', { class: 'wish' }, rect('head', handle, 0.9)),
  ],
}

/** A part with the frame of its hinged cover. */
const shapesOf = (part: Part, small: number) => {
  const shapes = PICTURES[part.look](part, small)
  if (!part.guard) return shapes
  const lid = rect('lid', [part.size[0] + 2.2, part.size[1] + 2.2], 1.2)
  return [...shapes, part.guard === 'red' ? tint(lid, 'red') : lid]
}

const drawing = (viewBox: number[], ...shapes: SVGElement[]) =>
  svg('svg', { class: 'drawing', viewBox: viewBox.join(' '), 'aria-hidden': 'true' }, ...shapes)

const around = ({ at: [x, y] }: Part, shapes: SVGElement[]) =>
  svg('g', { transform: `translate(${x} ${y})` }, ...shapes)

/** A picture that fills the place where a part takes a finger, so its mm are those of the board. */
const face = (part: Part, [left, top, right, bottom]: Box, shapes: SVGElement[]) => {
  const corner = part.round || ['knob', 'dial', 'fcu', 'toggle'].includes(part.look) ? 0.36 : 0.5
  const mark = disc('unknown', 0.9, [part.size[0] * corner, -part.size[1] * corner])
  return drawing([left, top, right - left, bottom - top], around(part, [...shapes, mark]))
}

const radios = ({ label }: ControlDef, names: HTMLElement[]) =>
  h('div', { class: 'radios', role: 'radiogroup', 'aria-label': label }, ...names)

/** Pushbuttons and lights, a key that is one position of a selector, and the middle of a knob, which has no picture. */
const press =
  ({ look, state: lamp = 'ON', state }: Part, picture?: SVGElement): MakeControl =>
  (def, send) => {
    const finger = look !== 'light'
    // A switch with two positions goes back and forth, also when its light belongs to one of them.
    const own = def.type === 'toggle' ? undefined : state
    const { el, show } = frame(def, finger ? 'button' : 'div', picture ? look : 'push')
    const position = positions(def, send)
    const hear = finger && own === undefined ? pressable(el, def, send) : position.show
    if (own !== undefined) el.onclick = () => position.go(def.states?.indexOf(own) ?? -1)
    if (picture) el.append(picture)
    const legends = [...el.querySelectorAll('.legend')]
    return {
      el,
      update(state) {
        const { value, lit } = state
        hear(state)
        show(state)
        const words = def.lights ? (lit ?? []) : [String(value)]
        for (const legend of legends)
          legend.toggleAttribute('data-lit', words.includes(legend.getAttribute('data-word') ?? ''))
        el.toggleAttribute('data-on', def.lights && own === undefined ? words.length > 0 : value === lamp)
        if (def.lights) el.toggleAttribute('data-blank', !lit)
        if (own === undefined) return
        el.setAttribute('aria-label', `${def.label}, ${own}`)
        el.setAttribute('aria-pressed', String(value === own))
      },
    }
  }

const select =
  ({ angles }: Part, picture: SVGElement): MakeControl =>
  (def, send) => {
    const { states = [] } = def
    const position = positions(def, send)
    const angle = (index: number) => angles?.[states[index] ?? ''] ?? (index - (states.length - 1) / 2) * 45
    const { el, show } = frame(def, 'div', 'knob')
    const hit = h('div', { class: 'hit' })
    hit.append(picture)
    pointer(hit, position, angle, (side) =>
      states.length === 2 && position.at >= 0 ? position.go(1 - position.at) : position.step(side),
    )
    el.append(hit, radios(def, position.names))
    return {
      el,
      update(state) {
        position.show(state)
        show(state)
        el.style.setProperty('--angle', `${angle(position.at)}deg`)
      },
    }
  }

const flip =
  (part: Part, picture: SVGElement): MakeControl =>
  (def, send) => {
    const { states = [], ops } = def
    const order = part.states ?? states
    const stand = (el: HTMLElement, { value }: Shown) =>
      el.style.setProperty('--at', String(lean(part, order.indexOf(String(value)), order.length)))
    // Some aircraft only offer "change over", and some switches spring back. Then there is no position to choose.
    if (ops.includes('press') && !ops.includes('set')) {
      const { el, update } = press(part, picture)(def, send)
      return {
        el,
        update(state) {
          update(state)
          stand(el, state)
        },
      }
    }
    const position = positions(def, send)
    const { el, show } = frame(def, 'div', 'toggle')
    const hit = h('div', { class: 'hit' })
    hit.append(picture)
    claim(hit, (down) => {
      const { left, top, width, height } = hit.getBoundingClientRect()
      const place = part.across ? (down.clientX - left) / width : (down.clientY - top) / height
      return {
        up(_, cancelled) {
          if (cancelled) return
          if (position.at < 0 && ops.includes('set'))
            position.go(states.indexOf(order[Math.min(order.length - 1, Math.floor(place * order.length))] ?? ''))
          else if (states.length === 2 && position.at >= 0) position.go(1 - position.at)
          else position.step(place < 0.5 === (order[0] === states[0]) ? -1 : 1)
        },
      }
    })
    el.append(hit, radios(def, position.names))
    return {
      el,
      update(state) {
        position.show(state)
        show(state)
        stand(el, state)
      },
    }
  }

const glass =
  (part: Part, picture: SVGElement, _: Box, { windows }: Bench): MakeControl =>
  (def) => {
    const { size, digits = 0, unit = '', colour = 'amber' } = part
    const [width, height] = size
    const { el, show } = frame(def, 'div', 'window')
    const em = height / 2 / CAP
    const figures = tint(
      svg('text', { class: 'figures', y: height / 4, 'font-size': em, 'text-anchor': 'middle' }),
      colour,
    )
    figures.setAttribute('lengthAdjust', 'spacingAndGlyphs')
    const dot = tint(disc('lamp', 0.16 * em, [0.3 * em * digits + 0.5 * em, 0]), colour)
    picture.firstElementChild?.append(figures, dot)
    el.append(picture)
    let state: Shown = { value: null }
    let wanted: number | undefined
    const written = (value: number) => {
      const plain = format(def, Math.abs(value))
      const sign = value < 0 ? '−' : (def.value?.min ?? 0) < 0 ? '+' : ''
      return sign + (plain.includes('.') ? plain : plain.padStart(digits - sign.length, '0'))
    }
    const draw = () => {
      const dashed = state.lit?.includes('DASHES') ?? false
      const value = wanted ?? state.value
      const read = typeof value === 'number' ? written(value) : value
      const text = (dashed || read === null ? '-'.repeat(digits || 3) : read) + unit
      figures.textContent = text
      if (0.62 * em * text.length > width - 1.5) figures.setAttribute('textLength', String(width - 1.5))
      else figures.removeAttribute('textLength')
      el.toggleAttribute('data-asked', !dashed && wanted !== undefined)
      dot.toggleAttribute('data-lit', state.lit?.includes('DOT') ?? false)
    }
    windows.push({
      id: def.id,
      ask(next) {
        wanted = next
        draw()
      },
    })
    return {
      el,
      update(next) {
        state = next
        show(state)
        draw()
      },
    }
  }

/** Where a value stands on a dial or beside a lever. Between two marks the scale is even. */
function onScale(marks: Point[], value: number) {
  let at = marks[0]?.[1] ?? 0
  for (const [i, [value1, at1]] of marks.entries()) {
    const [value0, at0] = marks[i - 1] ?? [value1, at1]
    if (value < value0) break
    const part = value1 === value0 ? 1 : (Math.min(value, value1) - value0) / (value1 - value0)
    at = at0 + part * (at1 - at0)
  }
  return at
}

/** Knobs that turn. The left and right third turn, the middle pushes and pulls or operates the control inside. */
const turn =
  (part: Part, picture: SVGElement, box: Box, { least, defs, make, windows }: Bench): MakeControl =>
  (def, send) => {
    const { look, push = '', from = -135, to = 135 } = part
    const { min = 0, max = 100 } = def.value ?? {}
    const marks = part.marks ?? [
      [min, from],
      [max, to],
    ]
    const { el, word, show } = frame(def, 'div', look)
    let middle: HTMLElement[] = []
    const { knob, keys, update } = turning(
      def,
      send,
      (state, wanted) => {
        show(state)
        for (const { id, ask } of windows) if (id === def.id) ask(wanted)
        const value = wanted ?? state.value
        if (typeof value === 'number') el.style.setProperty('--angle', `${onScale(marks, value)}deg`)
      },
      ({ clientX, clientY }, area) => {
        const { left, top, width, height } = area.getBoundingClientRect()
        // Seen from above, up is forward, and forward is nose down.
        if (look === 'wheel') return clientY < top + height / 2 ? -1 : 1
        const x = (clientX - left) / width
        if (!middle.length || (look !== 'dial' && Math.abs(x - 0.5) > 1 / 6)) return x < 0.5 ? -1 : 1
        const key = middle[clientY < top + height / 2 ? 0 : middle.length - 1]
        return () => key?.click()
      },
      look === 'wheel' ? -1 : 1,
    )
    for (const key of keys) key.className = 'op'
    const inside = defs.get(push)
    if (inside) middle = [make(inside, press(part))]
    // Without room for five places it keeps turning and PUSH.
    else if (look === 'dial' || box[2] - box[0] >= 2.95 * least)
      middle = look === 'dial' || box[3] - box[1] < 1.95 * least ? keys.slice(0, 1) : keys
    knob.append(picture)
    el.append(knob, ...middle, word)
    return { el, update }
  }

/** The head of a lever stands at the stops of the panel and goes where the finger lets go. */
const slide =
  (part: Part, picture: SVGElement, [, top, , bottom]: Box): MakeControl =>
  (def, send) => {
    const { states, value: { min = 0, max = 100 } = {} } = def
    const far = 0.4 * part.size[1]
    // The places of a lever, as `sliding` counts them, and where the head stands there, in mm from the middle of the slot.
    const stops = part.stops
      ? Object.entries(part.stops).map(([name, y]): Point => {
          return [states ? states.indexOf(name) / (states.length - 1) : (max - Number(name)) / (max - min), y]
        })
      : [[0, -far] satisfies Point, [1, far] satisfies Point]
    const sorted = (marks: Point[]) => marks.sort(([a], [b]) => a - b)
    const heights = sorted(stops)
    const places = sorted(stops.map(([place, y]) => [y, place]))
    const { el, show } = frame(def, 'div', 'lever')
    const slot = h('div', { class: 'hit' })
    slot.append(picture)
    el.append(slot)
    const update = sliding(
      def,
      send,
      slot,
      (y) => onScale(places, top + y * (bottom - top) - part.at[1]),
      (state, now, wanted) => {
        show(state)
        if (now !== undefined) el.style.setProperty('--at', String(onScale(heights, now)))
        if (wanted !== undefined) el.style.setProperty('--ghost', String(onScale(heights, wanted)))
        el.toggleAttribute('data-asked', wanted !== undefined)
      },
    )
    return { el, update }
  }

/** The ring around an FCU knob. Its two positions are engraved above the knob, left and right. */
const ringOf =
  (part: Part, box: Box): MakeControl =>
  (def, send) => {
    const position = positions(def, send)
    const { el, show } = frame(def, 'div', 'ring')
    const r = part.size[0] / 2
    const index = svg('path', { class: 'index', d: `M-1.2 ${-r - 0.2}h2.4L0 ${2.4 - r}z` })
    el.append(face(part, box, [svg('g', { class: 'hand' }, index)]), radios(def, position.names))
    return {
      el,
      update(state) {
        position.show(state)
        show(state)
        el.style.setProperty('--angle', `${[-RING, RING][position.at] ?? 0}deg`)
      },
    }
  }

const MAKERS: Record<Look, (part: Part, picture: SVGElement, box: Box, bench: Bench) => MakeControl> = {
  korry: press,
  key: press,
  fire: press,
  light: press,
  knob: select,
  toggle: flip,
  window: glass,
  fcu: turn,
  dial: turn,
  wheel: turn,
  lever: slide,
}

const flow = ({ path, arrow, colour }: Line) => {
  const el = svg('g', { class: 'flow', 'data-colour': colour }, svg('polyline', { points: path.join(' ') }))
  const [[x1, y1] = [0, 0], [x2, y2] = [0, 0]] = path.slice(-2)
  const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI
  if (arrow) el.append(svg('path', { d: 'M0 0l-2.4 -1.2v2.4z', transform: `translate(${x2} ${y2}) rotate(${angle})` }))
  return el
}

function engrave({ at, text, size = 3, align, box, turn, colour }: Engraving, small: number) {
  const el = words('ink', text, size, small, { at, colour, anchor: align, turn })
  if (!box) return el
  const lines = text.split('\n')
  const longest = Math.max(...lines.map((line) => line.length))
  return svg('g', {}, rect('boxed', [0.95 * size * longest + 2, size * (1.55 * lines.length - 0.55) + 2], 0.5, at), el)
}

/** A page that is a piece of the real cockpit. */
export function boardPage(title: string, board: Board, controls: readonly ControlDef[], make: MakeElement) {
  const { size, lines = [], texts = [], controls: parts = [], dummies = [] } = board
  const [width, height] = size
  const plates: Plate[] = board.plates ?? [{ at: [0, 0, width, height] }]
  const scale = scaleOf(board)
  const defs = new Map(controls.map((def) => [def.id, def]))
  const bench: Bench = { least: TOUCH / scale, small: (MIN_TEXT * CAP) / scale, defs, make, windows: [] }
  const { least, small } = bench

  const place = (el: HTMLElement, [left, top, right, bottom]: Box) => {
    for (const [name, mm] of Object.entries({ x: left, y: top, w: right - left, h: bottom - top }))
      el.style.setProperty(`--${name}`, String(mm))
    return el
  }
  /** Shows something only while another control has a certain state, or as long as nothing is known about it. */
  const only = <T extends Element>(el: T, when?: When) => {
    const [id = '', wanted] = when ?? []
    const def = defs.get(id)
    if (def)
      make(def, () => ({
        el: h('span'),
        update: ({ value }) => void el.toggleAttribute('data-off', value !== null && value !== wanted),
      }))
    return el
  }
  const onBlack = ({ at: [x, y] }: Part) =>
    plates.some(({ colour, at: [left, top, w, h] = [0, 0, 0, 0] }) => {
      return colour === 'black' && x > left && x < left + w && y > top && y < top + h
    })
  const build = (part: Part) => {
    const def = defs.get(part.id ?? '')
    if (!def) return []
    const finger = takesFinger(part)
    const [own, second] = finger ? touchOf(part, least, def.states?.length ?? 0) : [drawnOf(part)]
    const picture = face(part, own, shapesOf(part, small))
    if (part.look === 'window' && onBlack(part)) picture.classList.add('bare')
    const maker = MAKERS[part.look](part, picture, own, bench)
    const el = make(def, finger && (def.guard || part.guard) ? guarded(maker) : maker)
    if (part.guard) el.setAttribute('data-cover', part.guard)
    const first = only(place(el, own), part.when)
    const other = defs.get(part.ring ?? part.pair ?? '')
    if (!other || !second) return [first]
    const add = (maker: MakeControl) => place(make(other, maker), second)
    if (part.pair) return [first, add(press(part))]
    if (part.look === 'fcu') return [first, add(ringOf(part, second))]
    // The outer one of two knobs lies below the inner one.
    const r = Math.min(...part.size) / 2
    const rim = face(part, second, [...solid('metal', [2 * r, 2 * r], true), teeth(r)])
    return [add(turn({ ...part, push: '' }, rim, second, bench)), first]
  }

  // The server leaves out a control with a mistake. Its picture still shows where it is on the real panel.
  const still = [...dummies, ...parts.filter(({ id = '' }) => !defs.has(id))]
  const stop = (offset: number, colour: string, opacity: number) =>
    svg('stop', { offset, 'stop-color': colour, 'stop-opacity': opacity })
  const light = svg(
    'linearGradient',
    { id: 'shine', x1: 0, y1: 0, x2: 0.5, y2: 1 },
    stop(0, '#fff', 0.26),
    stop(0.5, '#fff', 0.02),
    stop(1, '#000', 0.34),
  )
  const base = drawing(
    [0, 0, width, height],
    svg('defs', {}, light),
    ...plates.map((plate) =>
      svg('polygon', { class: `plate ${plate.colour ?? 'blue'}`, points: cornersOf(plate).join(' ') }),
    ),
    ...lines.map(flow),
    ...still.map((part) => around(part, shapesOf(part, small))),
  )
  // Above the parts, so that the head of a lever does not hide the words beside it.
  const print = drawing([0, 0, width, height], ...texts.map((text) => only(engrave(text, small), text.when)))
  const area = h('div', { class: 'board' }, base, ...parts.flatMap(build), print)
  area.style.setProperty('--width', String(width))
  area.style.setProperty('--height', String(height))
  area.style.setProperty('--big', `${scale}px`)
  return h('section', { class: 'page real', 'aria-label': title }, ...zoomable(area, size, scale))
}

/** A key that would be smaller than this cannot be pressed with any trust, in CSS px. */
const PRESSABLE = 32

/**
 * On a phone a whole panel is too small for a finger. A button changes between all of it and keys of full size, in which
 * the panel scrolls. `scale` is how many px of the big state a mm has.
 */
function zoomable(area: HTMLElement, [width, height]: Point, scale: number) {
  const pan = h('div', { class: 'pan' }, area)
  const zoom = h('button', { type: 'button', class: 'zoom' })
  let chosen: boolean | undefined
  let placed = false
  // A big view must not start at an empty corner of the panel: then it goes to the controls nearest to it.
  const place = () => {
    const from = pan.getBoundingClientRect()
    const boxes = [...area.querySelectorAll('[data-id]')].map((el) => el.getBoundingClientRect())
    const [first] = boxes.sort((a, b) => a.left + a.top - b.left - b.top)
    if (!first) return
    placed = true
    if (boxes.some((box) => box.right <= from.right && box.bottom <= from.bottom)) return
    pan.scrollBy(first.left - from.left - 40, first.top - from.top - 40)
  }
  const show = (big: boolean) => {
    // As on every page that scrolls: a drag moves the page and turns nothing.
    pan.toggleAttribute('data-scrolls', big)
    zoom.textContent = big ? 'Fit' : 'Zoom'
    zoom.setAttribute('aria-label', big ? 'Show the whole panel' : 'Make the panel bigger')
    if (big && !placed) place()
  }
  show(false)
  zoom.onclick = () => {
    chosen = !pan.hasAttribute('data-scrolls')
    show(chosen)
  }
  new ResizeObserver(() => {
    const { clientWidth, clientHeight } = pan
    // Without the button, as on a tablet, the panel always fits.
    if (!clientWidth || !clientHeight) return
    const fitted = (TOUCH * Math.min(clientWidth / width, clientHeight / height)) / scale
    show(zoom.clientWidth > 0 && (chosen ?? fitted < PRESSABLE))
  }).observe(pan)
  return [pan, zoom]
}
