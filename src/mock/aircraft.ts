/**
 * Makes the variables of the mock simulator react like an aircraft. No aircraft and no control is known here: the
 * writes that a mapping plans for an operation are recognised when they arrive, and then the variables that the
 * control reads are changed until it shows what was asked for.
 *
 * It models the wiring and not the systems: moving BAT 1 changes BAT 1 and nothing else, and a key that reports only
 * through its lights goes on with one press and off with the next.
 */
import { isDeepStrictEqual } from 'node:util'
import type { Control, Get } from '../core/mapping.ts'
import type { ControlState, Op, ValueSpec } from '../shared/protocol.ts'
import { keyOf, type SimWrite } from './simconnect-server.ts'

/** The raw variables of the simulator. One that was never set reads 0. */
export interface Variables {
  get(ref: string): number
  set(ref: string, value: number): void
}

type Change = [ref: string, value: number]

/** One write of an operation. Null stands for the number that is asked for. */
interface Step {
  ref: string
  key: string
  numbers: (number | null)[]
  /** The write counts the variable up or down by this. */
  add?: number
}

interface Operation {
  control: Control
  op: Op
  /** The positions that these writes lead to: both ends for a toggle, none for a number. */
  targets: string[]
  steps: Step[]
  /** How many of the steps have arrived. */
  done: number
  requested: number
  /** The lights before the first step. */
  lit: string[]
}

/** An aircraft puts its command variables back to 0 by itself. */
const RESET_MS = 80
/** Positions of a parked aircraft without power. */
const PARKED = ['OFF', 'UP', 'NORM', 'NORMAL', '0']
/** Legends that say that a key is on, the clearest first. A press switches no other light, so never a warning. */
const ON = ['ON', 'ARM', 'ARMED', 'AVAIL', 'VOR 1', 'VOR 2']
/** Another control without a position is worse than any number of controls that only change. */
const LOST = 1e6
const TURNS: Partial<Record<Op, number>> = { inc: 1, dec: -1 }

const same = (a: number, b: number) => Math.abs(a - b) < 1e-4
const at =
  (position: string | number) =>
  ({ value }: ControlState) =>
    value === position
const onLight = ({ def: { lights = [] } }: Control) => ON.find((legend) => lights.includes(legend))

function operationsOf(control: Control): Operation[] {
  const { ops, states, value: { min, max } = {} } = control.def
  const stepsOf = (op: Op, value?: string | number): Step[] => {
    try {
      // '' is no position, so a toggle never finds itself there already.
      return control.plan(op, value, '').flatMap((action) => {
        if ('wait' in action) return []
        if (action.add !== undefined) return [{ ref: action.ref, key: keyOf(action.ref), numbers: [], add: action.add }]
        return [{ ref: action.ref, key: keyOf(action.ref), numbers: action.args ?? [action.value ?? 0] }]
      })
    } catch {
      return [] // A position that the control can show, but that nothing moves it to.
    }
  }
  const operation = (op: Op, steps: Step[], targets: string[] = []): Operation => {
    return { control, op, targets, steps, done: 0, requested: 0, lit: [] }
  }
  return ops.flatMap((op) => {
    if (op !== 'set') return operation(op, stepsOf(op))
    if (states) {
      const alike = Map.groupBy(states, (label) => JSON.stringify(stepsOf(op, label)))
      return [...alike.values()].map((targets) => operation(op, stepsOf(op, targets[0]), targets))
    }
    // The numbers that differ between two requests are the ones that are asked for.
    const low = min ?? (max ?? 1) - 1
    const other = stepsOf(op, max ?? low + 1)
    const numbersOf = (step: Step, i: number) => step.numbers.map((n, j) => (n === other[i]?.numbers[j] ? n : null))
    return operation(
      op,
      stepsOf(op, low).map((step, i) => ({ ...step, numbers: numbersOf(step, i) })),
    )
  })
}

function turned({ min = -Infinity, max = Infinity, step = 1, wrap }: ValueSpec, from: number, turn: number): number {
  const to = from + turn * step
  const slack = step / 1000 // Sums of fractions are not exact.
  if (to > max + slack) return wrap ? min : max
  if (to < min - slack) return wrap ? max : min
  return to
}

/** Every way to give `count` of the variables one of the numbers. */
function* choices(refs: string[], count: number, numbers: Set<number>): Generator<Change[]> {
  if (count === 0) yield []
  else
    for (const [i, ref] of refs.entries())
      for (const others of choices(refs.slice(i + 1), count - 1, numbers))
        for (const n of numbers) yield [[ref, n], ...others]
}

export class MockAircraft {
  /** Every variable and event that the mapping names. */
  readonly refs = new Set<string>()
  readonly #controls: Map<string, Control>
  readonly #variables: Variables
  readonly #operations: Operation[]
  readonly #readers = new Map<string, Control[]>()
  /** Command variables: nothing reads them, and no write puts them back to 0. */
  readonly #momentary = new Set<string>()
  readonly #resets = new Map<string, NodeJS.Timeout>()

  constructor(controls: Map<string, Control>, variables: Variables) {
    this.#controls = controls
    this.#variables = variables
    const all = [...controls.values()].flatMap(operationsOf)
    // The others (push, pull, ...) do not tell what they lead to. The light of a key that is held follows its writes.
    this.#operations = all.filter(({ control, op }) => {
      if (control.readable) return op === 'set' || op in TURNS
      return op === 'press' && !control.def.ops.includes('release') && onLight(control)
    })
    const steps = all.flatMap((operation) => operation.steps)
    for (const { ref, key } of steps) {
      this.refs.add(ref)
      if (!key.startsWith('K:')) this.#momentary.add(key)
    }
    // A counter keeps its number.
    for (const { key, numbers, add } of steps) if (add || numbers.some((n) => !n)) this.#momentary.delete(key)
    for (const control of controls.values()) {
      for (const ref of control.refs) {
        const key = keyOf(ref)
        this.refs.add(ref)
        this.#momentary.delete(key)
        this.#readers.set(key, [...(this.#readers.get(key) ?? []), control])
      }
    }
  }

  /** Cold and dark: every control that can be read has a position. */
  reset(): void {
    for (const ref of this.refs) if (!ref.startsWith('K:')) this.#variables.set(ref, 0)
    for (const control of this.#controls.values()) {
      if (!control.readable) continue
      const { states, value: { min = -Infinity, max = Infinity } = {} } = control.def
      if (!states) {
        this.#apply(this.#turnTo(control, (scale, now) => Math.min(Math.max(now * scale, min), max) / scale) ?? [])
        continue
      }
      const wanted = PARKED.filter((label) => states.includes(label))
      if (this.#position(control) === null) wanted.push(...states)
      for (const label of wanted) {
        const changes = this.#changesFor(control, at(label), control.refs, LOST)
        if (!changes) continue
        this.#apply(changes)
        break
      }
    }
  }

  /** Reacts to a write. The variable itself has its new number already; `before` is its old one. */
  write({ ref, value }: SimWrite, numbers = [value], before?: number): void {
    const key = keyOf(ref)
    if (this.#momentary.has(key)) {
      clearTimeout(this.#resets.get(key))
      this.#resets.set(
        key,
        setTimeout(() => this.#variables.set(ref, 0), RESET_MS),
      )
    }
    const past = this.#after(before === undefined ? [] : [[ref, before]])
    const finished = this.#operations.filter((operation) =>
      this.#advance(operation, key, numbers, past, (value ?? 0) - (before ?? 0)),
    )
    // The end of a long sequence can look like a short one, so the longest counts.
    finished.sort((a, b) => a.steps.length - b.steps.length)
    const moved = new Map(finished.map((operation) => [operation.control, operation]))
    // All reactions are worked out before the first change, because two controls may share a toggle and its variable.
    this.#apply([...moved.values()].flatMap((operation) => this.#reactionTo(operation)))
  }

  /** Someone moves the control in the cockpit. */
  move(id: string, value: string | number): void {
    const control = this.#controls.get(id)
    if (!control) throw new Error(`${id} does not exist`)
    const { states, value: { min = -Infinity, max = Infinity } = {} } = control.def
    let changes: Change[] | undefined
    if (states?.some((label) => label === value)) changes = this.#changesFor(control, at(value))
    else if (!states && typeof value === 'number' && value >= min && value <= max)
      changes = this.#turnTo(control, (scale) => value / scale) ?? this.#changesFor(control, at(value))
    if (!changes) throw new Error(`${id} cannot be moved to ${value}`)
    this.#apply(changes)
  }

  stop(): void {
    for (const timer of this.#resets.values()) clearTimeout(timer)
  }

  #apply(changes: Change[]): void {
    for (const [ref, value] of changes) this.#variables.set(ref, value)
  }

  /** Follows an operation through its writes. True when this was the last one. */
  #advance(operation: Operation, key: string, sent: number[], past: Get, counted: number): boolean {
    const { control, steps } = operation
    if (!steps.some((step) => step.key === key)) return false
    const fits = (step: Step | undefined) =>
      step?.key === key &&
      (step.add
        ? same(step.add, counted)
        : [0, 1, 2, 3, 4].every((i) => step.numbers[i] === null || same(step.numbers[i] ?? 0, sent[i] ?? 0)))
    if (!fits(steps[operation.done])) operation.done = 0 // Someone broke the sequence off.
    const step = steps[operation.done]
    if (!step || !fits(step)) return false
    if (!operation.done) operation.lit = control.state(past).lit ?? []
    if (step.numbers.includes(null)) operation.requested = sent[step.numbers.indexOf(null)] ?? 0
    operation.done = (operation.done + 1) % steps.length
    return operation.done === 0
  }

  #reactionTo(operation: Operation): Change[] {
    const { control, op, targets, steps, requested, lit } = operation
    if (op === 'press') {
      const on = onLight(control)
      const wanted = control.def.lights?.filter((legend) => (legend === on) !== lit.includes(legend))
      return this.#changesFor(control, (state) => isDeepStrictEqual(state.lit, wanted), control.refs, LOST) ?? []
    }
    const turn = TURNS[op] ?? 0
    // A variable that the operation writes itself has its number already, so only the others may change.
    const refs = control.refs.filter((ref) => !steps.some(({ key }) => key === keyOf(ref)))
    const { states, value = {} } = control.def
    if (states) {
      const position = this.#position(control)
      const target = turn
        ? states[states.indexOf(String(position)) + turn]
        : targets.find((label) => label !== position)
      return (target !== undefined && this.#changesFor(control, at(target), refs)) || []
    }
    const to = (scale: number, now: number) => (turn ? turned(value, now * scale, turn) / scale : requested)
    return this.#turnTo(control, to, refs) ?? []
  }

  #after(changes: Change[]): Get {
    const changed = new Map(changes.map(([ref, n]) => [keyOf(ref), n]))
    return (ref) => changed.get(keyOf(ref)) ?? this.#variables.get(ref)
  }

  #position(control: Control, changes: Change[] = []): string | number | null {
    return control.state(this.#after(changes)).value
  }

  /**
   * Finds the variable behind the number that a control shows, and gives it the raw number that `to` works out of the
   * scale and of its present raw number. Undefined when no variable leads there.
   */
  #turnTo(control: Control, to: (scale: number, now: number) => number, refs = control.refs): Change[] | undefined {
    for (const ref of refs) {
      const shown = (n: number) => Number(this.#position(control, [[ref, n]]))
      const scale = (shown(2e12) - shown(1e12)) / 1e12
      if (!scale) continue
      const n = Number(to(scale, this.#variables.get(ref)).toFixed(6))
      if (Math.abs(shown(n) - n * scale) < 0.51 * 10 ** -(control.def.value?.decimals ?? 4)) return [[ref, n]]
    }
  }

  /**
   * The fewest changes that bring a control into a state, and among those the ones that disturb the others least.
   * Undefined when nothing leads there with less harm than `limit`.
   */
  #changesFor(
    control: Control,
    isWanted: (state: ControlState) => boolean,
    refs = control.refs,
    limit = Infinity,
  ): Change[] | undefined {
    const leadsThere = (changes: Change[]) => isWanted(control.state(this.#after(changes)))
    if (leadsThere([])) return []
    const own = this.#operations.filter((operation) => operation.control === control)
    const written = own.flatMap(({ steps }) => steps.flatMap(({ numbers }) => numbers.map(Number)))
    for (let count = 1; count <= 3; count++) {
      // A control does not tell which raw numbers it knows. It writes some, and the others are mostly small. One
      // variable alone may also be a percentage or a fraction, but there are too many ways to combine those.
      const small = [...Array(count === 1 ? 101 : 21).keys()].flatMap((n) => (count === 1 ? [n, n / 100] : n))
      const numbers = new Set([...written.flatMap((n) => [n, n + 1, n - 1]), ...small, -1])
      let best: Change[] | undefined
      let least = limit
      for (const changes of choices(refs, count, numbers)) {
        if (!leadsThere(changes)) continue
        const harm = this.#harm(control, changes)
        if (harm >= least) continue
        best = changes
        least = harm
        if (harm === 0) break
      }
      if (best) return best
    }
  }

  #harm(control: Control, changes: Change[]): number {
    const others = new Set(changes.flatMap(([ref]) => this.#readers.get(keyOf(ref)) ?? []))
    others.delete(control)
    return [...others].reduce((harm, other) => {
      const before = other.state(this.#after([]))
      const after = other.state(this.#after(changes))
      if (before.value !== null && after.value === null) return harm + LOST
      return harm + Number(!isDeepStrictEqual(before, after))
    }, 0)
  }
}
