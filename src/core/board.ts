import {
  type Board,
  type Box,
  CAP,
  COLOURS,
  cornersOf,
  drawnOf,
  type Engraving,
  type Line,
  LOOKS,
  MIN_TEXT,
  overlap,
  type Part,
  PLATES,
  type Plate,
  type Point,
  scaleOf,
  TOUCH,
  takesFinger,
  touchOf,
  type When,
} from '../shared/board.ts'
import { checkFields, type RawControl, reason } from './mapping.ts'

const BOARD: Record<keyof Board, 1> = { size: 1, plates: 1, lines: 1, texts: 1, controls: 1, dummies: 1 }
const PLATE: Record<keyof Plate, 1> = { at: 1, points: 1, colour: 1 }
const LINE: Record<keyof Line, 1> = { path: 1, arrow: 1, colour: 1 }
const TEXT: Record<keyof Engraving, 1> = {
  at: 1,
  text: 1,
  size: 1,
  align: 1,
  box: 1,
  turn: 1,
  colour: 1,
  when: 1,
}
const PART: Record<keyof Part, 1> = {
  id: 1,
  at: 1,
  size: 1,
  look: 1,
  touch: 1,
  guard: 1,
  round: 1,
  when: 1,
  legends: 1,
  text: 1,
  textSize: 1,
  textColour: 1,
  colour: 1,
  bars: 1,
  led: 1,
  state: 1,
  states: 1,
  across: 1,
  names: 1,
  nameSize: 1,
  angles: 1,
  from: 1,
  to: 1,
  marks: 1,
  push: 1,
  ring: 1,
  pair: 1,
  handle: 1,
  stops: 1,
  unit: 1,
  digits: 1,
  show: 1,
}

const isPoint = (value: unknown): value is Point =>
  Array.isArray(value) && value.length === 2 && value.every(Number.isFinite)
const oneOf = (what: string, value: string | undefined, known: readonly string[]) => {
  if (value !== undefined && !known.includes(value)) throw new Error(`unknown ${what} "${value}"`)
}
/** A lever that shows a number stands between two of these. */
const isScale = (stops: Record<string, number>) =>
  Object.keys(stops).length > 1 && Object.entries(stops).flat().map(Number).every(Number.isFinite)
const same = (a: string[], b: string[]) => a.length === b.length && a.every((name) => b.includes(name))
/** Two parts that are never shown together. */
const either = (a: Part, b: Part) => a.when && b.when && a.when[0] === b.when[0] && a.when[1] !== b.when[1]
const nameOf = ({ id, state }: Part) => (state === undefined ? id : `${id} "${state}"`)

/**
 * Looks for mistakes in the file of a board. An entry that has one is missing on the board that comes back, so that the
 * rest can still be used. A file without a size is an error.
 */
export function checkBoard(
  file: Board,
  controls: ReadonlyMap<string, Pick<RawControl, 'states'>>,
): { board: Board; mistakes: string[] } {
  checkFields(file, BOARD)
  if (!isPoint(file.size) || Math.min(...file.size) <= 0) throw new Error('"size" must be [width, height] in mm')
  const mistakes: string[] = []
  const scale = scaleOf(file)
  const least = TOUCH / scale

  const statesOf = (id: string) => {
    const control = controls.get(id)
    if (!control) throw new Error(`there is no control "${id}"`)
    return Object.keys(control.states ?? {})
  }
  const has = (id: string, state: string) => {
    if (!statesOf(id).includes(state)) throw new Error(`"${id}" has no position "${state}"`)
  }
  const inside = (box: Box, what = 'it') => {
    if (box[0] < -0.01 || box[1] < -0.01 || box[2] > file.size[0] + 0.01 || box[3] > file.size[1] + 0.01)
      throw new Error(`${what} sticks out of the board`)
  }
  const points = (list: Point[] | undefined, count: number) => {
    if (!list || list.length < count || !list.every(isPoint)) throw new Error(`it needs ${count} points [x, y] or more`)
    for (const [x, y] of list) inside([x, y, x, y])
  }
  const readable = (size = 3) => {
    const px = (size * scale) / CAP
    if (!(px >= MIN_TEXT)) throw new Error(`its text is ${px.toFixed(1)} px high, at least ${MIN_TEXT} are needed`)
  }
  const shownWhen = (when?: When) => when && has(...when)

  const good = <T extends object>(kind: string, list: T[] = [], known: Record<keyof T, 1>, check: (entry: T) => void) =>
    list.filter((entry, i) => {
      try {
        checkFields(entry, known)
        check(entry)
        return true
      } catch (error) {
        const { id, text } = (entry ?? {}) as Part
        mistakes.push(`${id ?? (text === undefined ? `${kind} ${i + 1}` : `${kind} "${text}"`)}: ${reason(error)}`)
        return false
      }
    })

  const plates = good('plate', file.plates, PLATE, (plate) => {
    if (plate.at && !(plate.at.length === 4 && plate.at.every(Number.isFinite)))
      throw new Error('"at" must be [left, top, width, height]')
    if (!plate.at && !plate.points) throw new Error('it needs "at" or "points"')
    points(cornersOf(plate), 3)
    oneOf('colour', plate.colour, PLATES)
  })
  const lines = good('line', file.lines, LINE, ({ path, colour }) => {
    points(path, 2)
    oneOf('colour', colour, COLOURS)
  })
  const texts = good('text', file.texts, TEXT, ({ at, text, size, align, colour, when }) => {
    points([at], 1)
    if (typeof text !== 'string' || !text) throw new Error('it has no text')
    readable(size)
    oneOf('align', align, ['start', 'middle', 'end'])
    oneOf('colour', colour, COLOURS)
    shownWhen(when)
  })
  const drawn = (part: Part) => {
    points([part.at], 1)
    if (!isPoint(part.size) || (part.touch !== undefined && !isPoint(part.touch)))
      throw new Error('"size" and "touch" must be [width, height]')
    if (!LOOKS.includes(part.look)) throw new Error(`unknown look "${part.look}"`)
    if (part.handle !== undefined && !isPoint(part.handle)) throw new Error('"handle" must be [width, height]')
    inside(drawnOf(part))
    for (const [word, colour] of part.legends ?? []) {
      if (typeof word !== 'string') throw new Error('a legend is [word, colour]')
      oneOf('colour', colour, COLOURS)
    }
    for (const colour of [part.textColour, part.bars]) oneOf('colour', colour, COLOURS)
    oneOf('colour', part.colour, ['red'])
    oneOf('guard', part.guard, ['red', 'black'])
    if (part.text !== undefined) readable(part.textSize)
    shownWhen(part.when)
  }
  const placesOf = (part: Part) =>
    takesFinger(part) ? touchOf(part, least, statesOf(part.id ?? '').length).filter((box) => box !== undefined) : []
  const parts = [
    ...good('control', file.controls, PART, (part) => {
      const { id, look, state, states, angles, stops } = part
      if (typeof id !== 'string') throw new Error('it has no id')
      const positions = statesOf(id)
      drawn(part)
      for (const second of [part.push, part.ring, part.pair]) if (second !== undefined) statesOf(second)
      if (state !== undefined) has(id, state)
      if (look === 'toggle' && states && !same(states, positions))
        throw new Error(`"states" must be ${positions.join(', ')} in the order of the panel`)
      if (look === 'knob' && !same(Object.keys(angles ?? {}), positions))
        throw new Error(`"angles" needs a number for each of ${positions.join(', ')}`)
      if (stops && !(positions.length ? same(Object.keys(stops), positions) : isScale(stops)))
        throw new Error(`"stops" needs a number for each of ${positions.join(', ') || 'two values or more'}`)
      for (const place of placesOf(part)) inside(place, 'its place for a finger')
    }),
    ...good('dummy', file.dummies, PART, (part) => {
      if (part.id !== undefined) throw new Error('a dummy has no id, or it belongs to the controls')
      drawn(part)
    }),
  ]

  const kept: { part: Part; name: string; places: Box[] }[] = []
  const used = new Set<string | undefined>()
  for (const part of parts) {
    const name = nameOf(part) ?? `dummy at ${part.at}`
    const places = placesOf(part)
    const clash = kept.find((other) => {
      if (either(part, other.part)) return false
      return overlap(drawnOf(part), drawnOf(other.part)) || places.some((a) => other.places.some((b) => overlap(a, b)))
    })
    const names = places.length ? [name, part.push, part.ring, part.pair].filter((id) => id !== undefined) : []
    const twice = names.find((id) => used.has(id))
    if (twice) mistakes.push(`${twice}: it is on the board twice`)
    else if (clash) mistakes.push(`${name}: it stands too close to ${clash.name}, or its place for a finger does`)
    else kept.push({ part, name, places })
    for (const id of names) used.add(id)
  }
  const [live, dummies] = [true, false].map((wanted) =>
    kept.flatMap(({ part }) => ((part.id !== undefined) === wanted ? [part] : [])),
  )
  return { board: { size: file.size, plates, lines, texts, controls: live, dummies }, mistakes }
}
