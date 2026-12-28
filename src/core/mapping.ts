/**
 * Turns one control definition from `config/aircraft/<family>/controls.json` into something that can
 * be read and operated. The grammar is described in docs/CONTROL_MODEL.md.
 */
import {
  CONFIDENCES,
  CONTROL_TYPES,
  type Confidence,
  type ControlDef,
  type ControlState,
  type ControlType,
  type ErrorCode,
  type Keyboard,
  MAX_ID,
  MAX_POSITION,
  OPS,
  type Op,
  SECTIONS,
  type Section,
  type ValueSpec,
} from '../shared/protocol.ts'

/** Last value the simulator reported for a variable. Undefined means it has not reported one. */
export type Get = (ref: string) => number | undefined

/** `ref` is `L:NAME`, `A:NAME,unit`, `B:NAME` or `K:EVENT`. An event with several numbers has `args`, not `value`. */
/** `add` counts the variable up or down from the value that was read last. */
export type SimAction = { ref: string; value?: number; args?: number[]; add?: number } | { wait: number }

/** An action as written in the file. Null stands for `{VALUE}`, the raw number that is requested. */
type Step = { ref: string; numbers: (number | null)[]; add?: number } | { wait: number }

export type RawRead = string | number | { if: string; then: RawRead; else: RawRead }
export type RawAction = string | string[]
export type RawWrite = RawAction | Record<string, RawAction>

export interface RawControl {
  id: string
  section: Section
  panel: string
  label: string
  type: ControlType
  guard?: boolean
  /** Why the guided check must not touch the control, for example "it stops an engine". */
  risk?: string
  states?: Record<string, number>
  /** `scale` multiplies the simulator value to get the shown value. */
  value?: ValueSpec & { scale?: number }
  read?: RawRead
  write?: RawWrite
  /** Legend to condition: one comparison, or several joined by "&&". */
  lights?: Record<string, string>
  confidence: Confidence
  sources?: string[]
  note?: string
}

export interface RawMcdu {
  /** What the aircraft calls its units, if they are not MCDUs. */
  name?: string
  /** Unit number to action template. `{KEY}` is replaced by the aircraft's name of the key. */
  units: Record<string, RawAction>
  keys: Record<string, string>
  confidence: Confidence
  sources?: string[]
  note?: string
}

export interface Control {
  /** As it is written in the file. */
  raw: RawControl
  def: ControlDef
  /** Every simulator variable this control needs to watch. */
  refs: string[]
  /** The position or number can be read back, so a write can be confirmed. */
  readable: boolean
  state(get: Get): ControlState
  /** Actions for an operation. Throws CommandError when it is not possible. */
  plan(op: Op, value: string | number | undefined, current: string | number | null): SimAction[]
}

export class CommandError extends Error {
  code: ErrorCode
  /** The message without the code. */
  text: string
  constructor(code: ErrorCode, text: string) {
    super(`${code}: ${text}`)
    this.code = code
    this.text = text
  }
}

const EPSILON = 1e-4
const same = (a: number, b: number) => Math.abs(a - b) < EPSILON

/** SimConnect has 256 bytes for a name with everything around it, so here a name ends at 240. */
function parseRef(text: string): string {
  if (text.startsWith('H:'))
    throw new Error(`"${text}" cannot be used: a program outside the simulator cannot send H: events`)
  // A name may contain spaces, but not only spaces, and no second variable: "L:A and L:B" is no name.
  const variable = /^([LB]):(?=.*\w)(?!.* [A-Z]:)([\w .:-]{1,240})$/.exec(text)
  if (variable) return `${variable[1]}:${variable[2]?.trim()}`
  const simvar = /^A:\s*(\w[\w ]{0,239}(?::\d+)?)\s*,\s*(\w[\w ]{0,239})$/.exec(text)
  if (simvar) return `A:${simvar[1]?.trim()},${simvar[2]?.trim()}`
  throw new Error(`cannot read variable "${text}"`)
}

const COMPARE: Record<string, (a: number, b: number) => boolean> = {
  '==': same,
  '!=': (a, b) => !same(a, b),
  '>=': (a, b) => a >= b,
  '<=': (a, b) => a <= b,
  '>': (a, b) => a > b,
  '<': (a, b) => a < b,
}

/** Adds a variable to the watched ones and returns how to read it. */
function watch(text: string, refs: Set<string>): (get: Get) => number | undefined {
  const ref = parseRef(text)
  refs.add(ref)
  if (!/^A:.*,bool(ean)?$/i.test(ref)) return (get) => get(ref)
  // The simulator may report "yes" as -1.
  return (get) => {
    const n = get(ref)
    return n === undefined ? undefined : Number(n !== 0)
  }
}

function comparison(text: string, refs: Set<string>): (get: Get) => boolean | undefined {
  const m = /^(.+?)\s*(==|!=|>=|<=|>|<)\s*(-?\d+(?:\.\d+)?)$/.exec(text)
  const number = watch(m?.[1] ?? text, refs)
  const compare = COMPARE[m?.[2] ?? '!=']
  const operand = Number(m?.[3] ?? 0)
  return (get) => {
    const n = number(get)
    return n === undefined ? undefined : compare?.(n, operand)
  }
}

/** Every part must be true. As long as one part is unknown, nobody knows. */
function condition(text: string, refs: Set<string>): (get: Get) => boolean | undefined {
  const parts = text.split('&&').map((part) => comparison(part.trim(), refs))
  return (get) => {
    const results = parts.map((part) => part(get))
    return results.includes(undefined) ? undefined : !results.includes(false)
  }
}

function reader(raw: RawRead, refs: Set<string>): (get: Get) => number | undefined {
  if (typeof raw === 'number') return () => raw
  if (typeof raw === 'string') return watch(raw, refs)
  checkFields(raw, { if: 1, then: 1, else: 1 })
  const test = condition(raw.if, refs)
  const yes = reader(raw.then, refs)
  const no = reader(raw.else, refs)
  return (get) => {
    const result = test(get)
    return result === undefined ? undefined : result ? yes(get) : no(get)
  }
}

/** `bare` is what a target without "=" sends. */
function parseStep(text: string, bare: (number | null)[]): Step {
  const wait = /^wait:(\d+)$/.exec(text)
  if (wait) return { wait: Number(wait[1]) }
  // "L:NAME+=1" and "L:NAME-=1", for buttons and knobs that count.
  const counted = /^(L:[^=]*?)([+-])=1$/.exec(text)
  if (counted) return { ref: parseRef(counted[1] as string), numbers: [], add: counted[2] === '+' ? 1 : -1 }
  const [, target = '', list] = /^([^=]*)(?:=(.*))?$/.exec(text) ?? []
  const event = /^K:[\w.]{1,240}$/.test(target)
  const ref = event ? target : parseRef(target)
  if (list === undefined) return { ref, numbers: bare }
  const numbers = list.split(',').map((part) => {
    const number = part.trim()
    if (number === '{VALUE}') return null
    if (!/^-?\d+(\.\d+)?$/.test(number)) throw new Error(`"${text}" needs a number or {VALUE} after "=" and ","`)
    return Number(number)
  })
  if (numbers.length > 1 && !event) throw new Error(`"${text}": only a K: event takes several numbers`)
  if (numbers.length > 5) throw new Error(`"${text}": an event takes at most five numbers`)
  return { ref, numbers }
}

function parseSteps(raw: RawAction, bare: (number | null)[] = []): Step[] {
  const steps = (Array.isArray(raw) ? raw : [raw]).map((text) => parseStep(text, bare))
  if (!steps.some((step) => 'ref' in step)) throw new Error('a list of actions sends nothing')
  return steps
}

const sendsRequested = (steps: Step[]) => steps.some((s) => 'numbers' in s && s.numbers.includes(null))

const toActions = (steps: Step[], requested = 0): SimAction[] =>
  steps.map((step) => {
    if ('wait' in step) return step
    if (step.add) return { ref: step.ref, add: step.add }
    const args = step.numbers.map((n) => n ?? requested)
    if (args.length > 1) return { ref: step.ref, args }
    return args[0] === undefined ? { ref: step.ref } : { ref: step.ref, value: args[0] }
  })

/** What is wrong, for the person who wrote the file. The engine's own words, "x is not a function", help nobody. */
export const reason = (error: unknown): string =>
  error instanceof TypeError
    ? 'something in it does not have the form that docs/ADDING_AIRCRAFT.md and docs/CONTROL_MODEL.md show'
    : (error as Error).message

export function compileControl(raw: RawControl): Control {
  try {
    return compile(raw)
  } catch (error) {
    throw new Error(`${raw.id}: ${reason(error)}`)
  }
}

/** A misspelt field would be ignored in silence, and a guard or a limit with it. */
const FIELDS: Record<keyof RawControl | 'only', 1> = {
  id: 1,
  section: 1,
  panel: 1,
  label: 1,
  type: 1,
  guard: 1,
  risk: 1,
  states: 1,
  value: 1,
  read: 1,
  write: 1,
  lights: 1,
  confidence: 1,
  sources: 1,
  note: 1,
  only: 1,
}
const VALUE_FIELDS: Record<keyof NonNullable<RawControl['value']>, 1> = {
  min: 1,
  max: 1,
  step: 1,
  wrap: 1,
  unit: 1,
  decimals: 1,
  stepFrom: 1,
  scale: 1,
}

export function checkFields<T extends object>(entry: T, known: Record<keyof T, 1>): void {
  for (const field of Object.keys(entry)) if (!Object.hasOwn(known, field)) throw new Error(`unknown field "${field}"`)
}

function compile(raw: RawControl): Control {
  if (!/^[a-z0-9]+(\.[a-z0-9_]+)+$/.test(raw.id)) throw new Error('the id must look like "elec.bat1"')
  if (raw.id.length > MAX_ID) throw new Error(`the id has more than ${MAX_ID} characters`)
  checkFields(raw, FIELDS)
  checkFields(raw.value ?? {}, VALUE_FIELDS)
  if (!CONTROL_TYPES.includes(raw.type)) throw new Error(`unknown type "${raw.type}"`)
  if (!SECTIONS.includes(raw.section)) throw new Error(`unknown section "${raw.section}"`)
  if (!raw.panel || !raw.label) throw new Error('panel and label are required')
  // The tablet could not draw a control with one of these mistakes, and the whole page would stay empty.
  if (typeof raw.label !== 'string') throw new Error('"label" must be a text')
  if (raw.risk !== undefined && (typeof raw.risk !== 'string' || !raw.risk))
    throw new Error('"risk" must be a text, for example "it stops an engine"')
  const { unit, wrap, stepFrom, decimals = 0, ...numbers } = raw.value ?? {}
  for (const [field, number] of Object.entries({ decimals, ...numbers, ...raw.states }))
    if (typeof number !== 'number') throw new Error(`"${field}" must be a number, without quotes`)
  if (Number(numbers.min) > Number(numbers.max)) throw new Error('"min" is greater than "max"')
  if (decimals < 0 || decimals > 100) throw new Error('"decimals" must be from 0 to 100')
  if (stepFrom) {
    checkFields(stepFrom, { id: 1, at: 1 })
    for (const [position, size] of Object.entries(stepFrom.at)) {
      const steps = size / (numbers.step ?? 1)
      if (typeof size !== 'number' || !(size > 0) || !same(steps, Math.round(steps)))
        throw new Error(`"stepFrom" for "${position}" must be a multiple of "step"`)
    }
  }
  if (!CONFIDENCES.includes(raw.confidence)) throw new Error('confidence must be high, medium or low')
  if ((raw.type === 'toggle' || raw.type === 'selector') && !raw.states) throw new Error('states are required')

  const refs = new Set<string>()
  const read = raw.read === undefined ? undefined : reader(raw.read, refs)
  const lights = Object.entries(raw.lights ?? {}).map(([legend, text]) => ({ legend, on: condition(text, refs) }))

  const states = raw.states && Object.entries(raw.states)
  // JavaScript moves number-like keys to the front, so those lists are put back in raw order.
  if (states?.some(([label]) => /^\d+$/.test(label))) states.sort((a, b) => a[1] - b[1])
  const rawOf = new Map(states)
  for (const [i, [label, number]] of (states ?? []).entries()) {
    if (label.length > MAX_POSITION) throw new Error(`the position "${label}" has more than ${MAX_POSITION} characters`)
    if (states?.slice(0, i).some(([, other]) => same(other, number)))
      throw new Error(`two positions have the number ${number}`)
  }

  // Writes are split into plain operations and, for `set`, one action list per position.
  const ops = new Map<Op, Step[]>()
  const perState = new Map<string, Step[]>()
  let toggle: Step[] | undefined
  const settable = Boolean(states || raw.value)
  if (typeof raw.write === 'string' || Array.isArray(raw.write)) {
    const steps = parseSteps(raw.write, settable ? [null] : [])
    ops.set(settable && sendsRequested(steps) ? 'set' : 'press', steps)
  } else if (raw.write) {
    for (const [key, action] of Object.entries(raw.write)) {
      if (key === 'toggle') toggle = parseSteps(action)
      else if ((OPS as readonly string[]).includes(key))
        ops.set(key as Op, parseSteps(action, key === 'set' ? [null] : []))
      else if (rawOf.has(key)) perState.set(key, parseSteps(action, [null]))
      else throw new Error(`write key "${key}" is neither an operation nor a position`)
    }
    // Only one way to a position can count, and the other one would be ignored in silence.
    const [position] = perState.keys()
    const second = position ?? (toggle && ['set', 'press'].find((op) => ops.has(op as Op)))
    if (second !== undefined && (toggle || ops.has('set')))
      throw new Error(`"${toggle ? 'toggle' : 'set'}" cannot stand next to "${second}"`)
    if (toggle && states && states.length !== 2) throw new Error('"toggle" needs two positions')
    // Without a readable state nobody can tell whether a toggle is needed, so it becomes a plain press.
    if (toggle) ops.set(read && states ? 'set' : 'press', toggle)
    else if (perState.size) ops.set('set', [])
  }
  // What is counted has to be read first.
  for (const steps of [...ops.values(), ...perState.values()])
    for (const step of steps) if ('add' in step && step.add) refs.add(step.ref)
  if (raw.type === 'display' && ops.size) throw new Error('a display cannot be written')
  for (const [op, steps] of ops)
    if (sendsRequested(steps) && !(op === 'set' && settable))
      throw new Error(`{VALUE} is the requested position or number, and "${op}" has none here`)
  if (ops.has('release') && !ops.has('press')) throw new Error('"release" needs a "press"')
  // Without limits a tablet could send every number there is.
  if (ops.has('set') && !states && (numbers.min === undefined || numbers.max === undefined))
    throw new Error('a number that can be set needs "min" and "max"')

  const { scale = 1, ...value } = raw.value ?? {}
  if (!scale) throw new Error('scale must not be 0')
  const shown = (n: number) => Number((n * scale).toFixed(value.decimals ?? 4))
  const canRead = Boolean(read || lights.length)

  const def: ControlDef = {
    id: raw.id,
    section: raw.section,
    panel: raw.panel,
    label: raw.label,
    type: raw.type,
    capability: canRead ? (ops.size ? 'READ_WRITE' : 'READ') : ops.size ? 'WRITE' : 'UNSUPPORTED',
    ops: OPS.filter((op) => ops.has(op)),
    ...(raw.guard && { guard: true }),
    ...(states && { states: states.map(([label]) => label) }),
    ...(raw.value && { value }),
    ...(lights.length && { lights: lights.map((l) => l.legend) }),
    confidence: raw.confidence,
    ...(raw.note && { note: raw.note }),
  }

  return {
    raw,
    def,
    refs: [...refs],
    readable: Boolean(read),
    state(get) {
      const n = read?.(get)
      const position = n === undefined ? null : states ? (states.find(([, r]) => same(r, n))?.[0] ?? null) : shown(n)
      const on = lights.map((light) => light.on(get))
      // A light is dark when the simulator says so, not when it has said nothing.
      if (!on.length || on.includes(undefined)) return { value: position }
      return { value: position, lit: lights.filter((_, i) => on[i]).map(({ legend }) => legend) }
    },
    plan(op, requested, current) {
      const steps = ops.get(op)
      if (!steps) throw new CommandError('UNSUPPORTED', `${raw.label} does not support "${op}"`)
      if (op !== 'set') return toActions(steps)
      if (states) {
        const target = rawOf.get(requested as string) // a position is a name, so the number 1 is not "1"
        if (target === undefined) throw new CommandError('BAD_VALUE', `${raw.label} has no position "${requested}"`)
        if (toggle) {
          if (current === null) throw new CommandError('NOT_READY', `the state of ${raw.label} is not known yet`)
          return current === requested ? [] : toActions(toggle, target)
        }
        const own = perState.size ? perState.get(requested as string) : steps
        if (!own) throw new CommandError('UNSUPPORTED', `${raw.label} cannot be moved to "${requested}"`)
        return toActions(own, target)
      }
      const { min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY } = value
      if (typeof requested !== 'number' || !(requested >= min && requested <= max))
        throw new CommandError('BAD_VALUE', `${raw.label} does not accept "${requested}"`)
      return toActions(steps, Number((requested / scale).toFixed(6)))
    },
  }
}

/** The units of a keyboard. Each one has a panel of its own. */
export function keyboardUnits({ name = 'MCDU', units }: RawMcdu): Keyboard[] {
  if (typeof name !== 'string' || !name.trim()) throw new Error('"name" must be a text, for example "MCDU"')
  return Object.keys(units).map((unit) => ({ panel: `${name} ${unit}`, name, unit }))
}

/** A keyboard is one template and a list of keys, so it does not need one entry per key in the file. */
export function expandMcdu(mcdu: RawMcdu): RawControl[] {
  checkFields(mcdu, { name: 1, units: 1, keys: 1, confidence: 1, sources: 1, note: 1 })
  const { units, keys, confidence, sources, note } = mcdu
  if (Array.isArray(keys)) throw new Error('keys must be an object like { "DIR": "DIR" }, not a list')
  for (const [unit, write] of Object.entries(units))
    if (![write].flat().some((action) => action.includes('{KEY}')))
      throw new Error(`unit ${unit} has no {KEY}, so all its keys would do the same`)
  return keyboardUnits(mcdu).flatMap(({ panel, unit }) =>
    Object.entries(keys).map(([key, name]) => ({
      id: `mcdu${unit}.${key.toLowerCase()}`,
      section: 'mcdu' as const,
      panel,
      label: key,
      type: 'button' as const,
      write: Array.isArray(units[unit])
        ? units[unit].map((action) => action.replace('{KEY}', name))
        : (units[unit] as string).replace('{KEY}', name),
      confidence,
      sources,
      note,
    })),
  )
}
