/**
 * A board is a piece of the real cockpit as data: which plates, words and controls stand where. All lengths are mm,
 * counted from the top left corner. The check of the files and the tablet use the same places for a finger, so a board
 * without a mistake can also be operated.
 */
export const LOOKS = [
  'korry',
  'key',
  'toggle',
  'knob',
  'dial',
  'fcu',
  'window',
  'fire',
  'lever',
  'light',
  'wheel',
] as const
export const COLOURS = ['white', 'amber', 'blue', 'red', 'green'] as const
export const PLATES = ['blue', 'black', 'grey'] as const

/** The page area of a tablet with 1024 × 768 CSS px, a little less than there is. On a larger page all is larger. */
export const PAGE = [930, 680] as const
/** Width and height of the smallest place for a finger, in CSS px. */
export const TOUCH = 44
/** Smallest size of a text, in CSS px. */
export const MIN_TEXT = 11
/** Height of a capital letter ÷ size of the font. */
export const CAP = 0.75

export type Look = (typeof LOOKS)[number]
export type Colour = (typeof COLOURS)[number]
export type Point = [x: number, y: number]
export type Box = [left: number, top: number, right: number, bottom: number]
/** Shown only while this control has this state, and as long as nothing is known about it. */
export type When = [id: string, state: string]
/** The word is the name of the light. `drawn` stands there instead, for example "→". */
export type Legend = [word: string, colour?: Colour, drawn?: string]

export interface Board {
  size: Point
  plates?: Plate[]
  lines?: Line[]
  texts?: Engraving[]
  controls?: Part[]
  /** Parts of the real panel that cannot be operated from outside. */
  dummies?: Part[]
}

export interface Plate {
  at?: [x: number, y: number, width: number, height: number]
  /** Outline of a plate that is no rectangle. */
  points?: Point[]
  colour?: (typeof PLATES)[number]
}

export interface Line {
  path: Point[]
  arrow?: boolean
  colour?: Colour
}

export interface Engraving {
  /** The centre. */
  at: Point
  text: string
  /** Height of a capital letter. */
  size?: number
  align?: 'start' | 'middle' | 'end'
  box?: boolean
  turn?: number
  colour?: Colour
  when?: When
}

export interface Part {
  /** Missing on a dummy. */
  id?: string
  /** The centre. */
  at: Point
  size: Point
  look: Look
  /** Place for the finger around the same centre, where the drawing is too small for it. */
  touch?: Point
  guard?: 'red' | 'black'
  round?: boolean
  when?: When
  /** Upper and lower half of a korry. One entry is the whole face, "-" a line. */
  legends?: Legend[]
  /** Words on a key, on the head of a lever or along the grip of a knob. */
  text?: string
  textSize?: number
  textColour?: Colour
  colour?: 'red'
  bars?: Colour
  /** `true` = a bar on the key, or where the lamp stands from the centre of the key. */
  led?: true | Point
  /** The part is one position of a selector. */
  state?: string
  /** From top to bottom, or from left to right with `across`. */
  states?: string[]
  across?: boolean
  /** `false` when the words around it are among the `texts`. */
  names?: boolean
  nameSize?: number
  /** Where the pointer stands for each position. 0 is up, it counts clockwise. */
  angles?: Record<string, number>
  from?: number
  to?: number
  /** A scale that is not even. */
  marks?: [value: number, angle: number][]
  /** A second control in the same knob: a tap in the middle. */
  push?: string
  /** A second control around the same knob. */
  ring?: string
  /** The lower button of a spring-loaded switch. `id` is the upper one. */
  pair?: string
  /** Head of a lever, which may be wider than its slot. `size` is the slot. */
  handle?: Point
  /** Where the head stands for each position, or for these numbers: mm down from the middle of the slot. */
  stops?: Record<string, number>
  unit?: string
  digits?: number
  /** The position that a dummy stands in. */
  show?: number
}

/** CSS px for a mm, so that the board fills the page. */
export const scaleOf = ({ size: [width, height] }: Board, [w, h]: readonly [number, number] = PAGE) =>
  Math.min(w / width, h / height)

export const boxOf = ({ at: [x, y], size: [w, h] }: { at: Point; size: Point }): Box => [
  x - w / 2,
  y - h / 2,
  x + w / 2,
  y + h / 2,
]

/** The slack allows for numbers that were rounded. */
export const overlap = (a: Box, b: Box, slack = 0.05) =>
  Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > slack && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > slack

/** The corners of a plate. */
export const cornersOf = ({ at: [x, y, w, h] = [0, 0, 0, 0], points }: Plate): Point[] =>
  points ?? [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ]

/** Every control that a board shows. An entry with a mistake can be anything. */
export const idsOf = ({ controls = [] }: Board) =>
  controls.flatMap((part) => [part?.id, part?.push, part?.ring, part?.pair]).filter((id) => id !== undefined)

/** What a part covers. The head of a lever may stick out of its slot. */
export function drawnOf({ at, size, handle: [w, h] = size, stops = {} }: Part): Box {
  const [left, top, right, bottom] = boxOf({ at, size: [Math.max(w, size[0]), size[1]] })
  const ends = Object.values(stops).map((stop) => at[1] + stop)
  return [left, Math.min(top, ...ends.map((y) => y - h / 2)), right, Math.max(bottom, ...ends.map((y) => y + h / 2))]
}

/** Windows and lights only show. */
export const takesFinger = ({ id, look }: Part) => id !== undefined && look !== 'window' && look !== 'light'

/** Has a control its place on one of these boards? What can be operated needs a place for a finger, not only a window. */
export function placeOn(boards: Board[]) {
  const shown = new Set(boards.flatMap(idsOf))
  const operated = new Set(
    boards.flatMap((board) => idsOf({ ...board, controls: board.controls?.filter(takesFinger) ?? [] })),
  )
  return (id: string, operable: boolean) => (operable ? operated : shown).has(id)
}

/**
 * Where a part takes a finger, and where its second control does if that one has a place of its own. `least` is TOUCH in
 * mm, `positions` how many the control has. What turns left and right gets a place for both, unless the file says how
 * much room there is. The ring of an FCU knob stands above the knob, where its two positions are engraved.
 */
export function touchOf(part: Part, least: number, positions: number): [own: Box, second?: Box] {
  const { look, size, touch, across, push, ring, pair } = part
  const drawn = drawnOf(part)
  const at: Point = touch ? part.at : [(drawn[0] + drawn[2]) / 2, (drawn[1] + drawn[3]) / 2]
  const [x, y] = at
  const turns =
    look === 'fcu' || (look === 'dial' && !push) || (positions > 2 && (look === 'knob' || look === 'toggle'))
  const [columns, rows] = !turns ? [1, 1] : look === 'toggle' && !across ? [1, 2] : [2, 1]
  const [w, h] = touch ?? [Math.max(drawn[2] - drawn[0], columns * least), Math.max(drawn[3] - drawn[1], rows * least)]
  const two = pair || (ring && look !== 'fcu')
  const [left, top, right, bottom] = boxOf({ at, size: [Math.max(w, least), Math.max(h, two ? 2 * least : least)] })
  if (ring && look === 'fcu') {
    const edge = y - size[1] / 2
    const half = Math.max(size[0] / 2, least)
    return [
      [left, edge, right, bottom],
      [x - half, edge - least, x + half, edge],
    ]
  }
  const upper: Box = [left, top, right, y]
  const lower: Box = [left, y, right, bottom]
  if (pair) return [upper, lower]
  if (ring) return [lower, upper]
  return [[left, top, right, bottom]]
}
