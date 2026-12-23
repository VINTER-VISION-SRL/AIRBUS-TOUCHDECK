/**
 * Turns one control definition from `config/aircraft/<family>/controls.json` into something that can
 * be read and operated. The grammar is described in docs/CONTROL_MODEL.md.
 */
import {
  CONTROL_TYPES,
  type Confidence,
  type ControlDef,
  type ControlState,
  type ControlType,
  type ErrorCode,
  OPS,
  type Op,
  SECTIONS,
  type Section,
  type ValueSpec,
} from '../shared/protocol.ts'

/** Last value the simulator reported for a variable. Undefined means it has not reported one. */
export type Get = (ref: string) => number | undefined

/** `ref` is `L:NAME`, `A:NAME,unit`, `B:NAME`, `K:EVENT` or `H:EVENT`. */
export type SimAction = { ref: string; value?: number } | { wait: number }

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
  states?: Record<string, number>
  /** `scale` multiplies the simulator value to get the shown value. */
  value?: ValueSpec & { scale?: number }
  read?: RawRead
  write?: RawWrite
  lights?: Record<string, string>
  confidence: Confidence
  sources?: string[]
  note?: string
}

export interface RawMcdu {
  /** Unit number to action template. `{KEY}` is replaced by the aircraft's name of the key. */
  units: Record<string, string>
  keys: Record<string, string>
  confidence?: Confidence
  sources?: string[]
  note?: string
}

export interface Control {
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
  constructor(code: ErrorCode, message: string) {
    super(`${code}: ${message}`)
    this.code = code
  }
}

const EPSILON = 1e-4
const same = (a: number, b: number) => Math.abs(a - b) < EPSILON

function parseRef(text: string): string {
  const variable = /^([LB]):([\w .:-]+)$/.exec(text)
  if (variable) return `${variable[1]}:${variable[2]?.trim()}`
  const simvar = /^A:([\w ]+(?::\d+)?)\s*,\s*([\w ]+)$/.exec(text)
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

function condition(text: string, refs: Set<string>): (get: Get) => boolean | undefined {
  const m = /^(.+?)\s*(==|!=|>=|<=|>|<)\s*(-?\d+(?:\.\d+)?)$/.exec(text)
  const ref = parseRef(m?.[1] ?? text)
  refs.add(ref)
  const compare = COMPARE[m?.[2] ?? '!=']
  const operand = Number(m?.[3] ?? 0)
  return (get) => {
    const v = get(ref)
    return v === undefined ? undefined : compare?.(v, operand)
  }
}

function reader(raw: RawRead, refs: Set<string>): (get: Get) => number | undefined {
  if (typeof raw === 'number') return () => raw
  if (typeof raw === 'string') {
    const ref = parseRef(raw)
    refs.add(ref)
    return (get) => get(ref)
  }
  const test = condition(raw.if, refs)
  const yes = reader(raw.then, refs)
  const no = reader(raw.else, refs)
  return (get) => {
    const result = test(get)
    return result === undefined ? undefined : result ? yes(get) : no(get)
  }
}

/** Parsed action. Without `value` it sends the raw number of the requested state. */
function parseAction(text: string): SimAction {
  const wait = /^wait:(\d+)$/.exec(text)
  if (wait) return { wait: Number(wait[1]) }
  const m = /^([^=]+?)(?:=(-?\d+(?:\.\d+)?))?$/.exec(text)
  const target = m?.[1] ?? ''
  const ref = /^[KH]:[\w.]+$/.test(target) ? target : parseRef(target)
  return m?.[2] === undefined ? { ref } : { ref, value: Number(m[2]) }
}

const parseActions = (raw: RawAction): SimAction[] => (Array.isArray(raw) ? raw : [raw]).map(parseAction)

const withValue = (actions: SimAction[], raw: number): SimAction[] =>
  actions.map((a) => ('wait' in a || a.value !== undefined ? a : { ref: a.ref, value: raw }))

export function compileControl(raw: RawControl): Control {
  try {
    return compile(raw)
  } catch (error) {
    throw new Error(`${raw.id}: ${(error as Error).message}`)
  }
}

function compile(raw: RawControl): Control {
  if (!/^[a-z0-9]+(\.[a-z0-9_]+)+$/.test(raw.id)) throw new Error('the id must look like "elec.bat1"')
  if (!CONTROL_TYPES.includes(raw.type)) throw new Error(`unknown type "${raw.type}"`)
  if (!SECTIONS.includes(raw.section)) throw new Error(`unknown section "${raw.section}"`)
  if (!raw.panel || !raw.label) throw new Error('panel and label are required')
  if ((raw.type === 'toggle' || raw.type === 'selector') && !raw.states) throw new Error('states are required')

  const refs = new Set<string>()
  const read = raw.read === undefined ? undefined : reader(raw.read, refs)
  const lights = Object.entries(raw.lights ?? {}).map(([legend, text]) => ({ legend, on: condition(text, refs) }))

  const states = raw.states && Object.entries(raw.states)
  // JavaScript moves number-like keys to the front, so those lists are put back in raw order.
  if (states?.some(([label]) => /^\d+$/.test(label))) states.sort((a, b) => a[1] - b[1])
  const rawOf = new Map(states)

  // Writes are split into plain operations and, for `set`, one action list per position.
  const ops = new Map<Op, SimAction[]>()
  const perState = new Map<string, SimAction[]>()
  let toggle: SimAction[] | undefined
  if (typeof raw.write === 'string' || Array.isArray(raw.write)) {
    const actions = parseActions(raw.write)
    const takesValue = actions.some((a) => 'ref' in a && a.value === undefined && !a.ref.startsWith('H:'))
    ops.set((states || raw.value) && takesValue ? 'set' : 'press', actions)
  } else if (raw.write) {
    for (const [key, action] of Object.entries(raw.write)) {
      const actions = parseActions(action)
      if (key === 'toggle') toggle = actions
      else if ((OPS as readonly string[]).includes(key)) ops.set(key as Op, actions)
      else if (rawOf.has(key)) perState.set(key, actions)
      else throw new Error(`write key "${key}" is neither an operation nor a position`)
    }
    // Without a readable state nobody can tell whether a toggle is needed, so it becomes a plain press.
    if (toggle) ops.set(read && states?.length === 2 ? 'set' : 'press', toggle)
    else if (perState.size) ops.set('set', [])
  }
  if (raw.type === 'display' && ops.size) throw new Error('a display cannot be written')

  const { scale = 1, ...value } = raw.value ?? {}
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
    def,
    refs: [...refs],
    readable: Boolean(read),
    state(get) {
      const n = read?.(get)
      const position = n === undefined ? null : states ? (states.find(([, r]) => same(r, n))?.[0] ?? null) : shown(n)
      return lights.length
        ? { value: position, lit: lights.filter((l) => l.on(get)).map((l) => l.legend) }
        : { value: position }
    },
    plan(op, requested, current) {
      const actions = ops.get(op)
      if (!actions) throw new CommandError('UNSUPPORTED', `${raw.label} does not support "${op}"`)
      if (op !== 'set') return actions
      if (states) {
        const target = rawOf.get(String(requested))
        if (target === undefined) throw new CommandError('BAD_VALUE', `${raw.label} has no position "${requested}"`)
        if (toggle) {
          if (current === null) throw new CommandError('NOT_READY', `the state of ${raw.label} is not known yet`)
          return current === requested ? [] : toggle
        }
        if (!perState.size) return withValue(actions, target)
        const own = perState.get(String(requested))
        if (!own) throw new CommandError('UNSUPPORTED', `${raw.label} cannot be moved to "${requested}"`)
        return withValue(own, target)
      }
      const { min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY } = value
      if (typeof requested !== 'number' || !(requested >= min && requested <= max))
        throw new CommandError('BAD_VALUE', `${raw.label} does not accept "${requested}"`)
      return withValue(actions, Number((requested / scale).toFixed(6)))
    },
  }
}

/** A keyboard is one template and a list of keys, so it does not need one entry per key in the file. */
export function expandMcdu(mcdu: RawMcdu): RawControl[] {
  return Object.entries(mcdu.units).flatMap(([unit, template]) =>
    Object.entries(mcdu.keys).map(([key, name]) => ({
      id: `mcdu${unit}.${key.toLowerCase()}`,
      section: 'mcdu' as const,
      panel: `MCDU ${unit}`,
      label: key,
      type: 'button' as const,
      write: template.replace('{KEY}', name),
      confidence: mcdu.confidence ?? ('medium' as const),
    })),
  )
}
