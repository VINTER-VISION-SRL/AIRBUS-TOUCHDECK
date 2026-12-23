import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ControlDef, ControlState, Detected, Op, Section, ServerMessage } from '../shared/protocol.ts'
import type { Aircraft } from './aircraft.ts'
import { CommandError, type Control, expandMcdu, type RawControl, type RawMcdu } from './mapping.ts'
import type { Session } from './session.ts'

/** Written by `--verify` and read by scripts/matrix.ts to fill the tables in docs/A320.md, A340.md and A350.md. */
export interface VerifyReport {
  /** Mock reports show that the software works. They say nothing about the real aircraft. */
  mode: 'simulator' | 'mock'
  version: string
  /** ISO time. */
  started: string
  simulator: string
  /** Variant key, for example `a350-900`. */
  aircraft: string
  detected: Detected
  /** The only section that was checked. Missing when it was the whole aircraft. */
  section?: Section
  /** False when the run ended early. The checks that were finished count all the same. */
  complete: boolean
  checks: Check[]
}

export interface Check {
  id: string
  /** What was checked, see fingerprint(). When the mapping changes, the check proves nothing any more. */
  mapping?: string
  /**
   * pass: moved, reported back and put back. fail: see detail. manual: only a person can tell whether it works.
   * skipped: not touched, see detail.
   */
  result: 'pass' | 'fail' | 'manual' | 'skipped'
  /**
   * Did the person at the cockpit see it move, or show the same value? Missing when nobody was asked.
   * Only this proves a mapping: the simulator may store and report a value under a misspelt variable name.
   */
  seen?: boolean
  /** Not proven by `seen`: `value` or lights that always looked as they would with a wrong variable name. */
  unproven?: string[]
  detail?: string
  /** Other controls whose state changed during the check. */
  effects?: string[]
}

export interface VerifyOptions {
  /** Only this section. */
  section?: Section
  /**
   * Asks the person at the cockpit about one control. Without it nobody is asked and no button is pressed.
   * `jumpsBack` names the positions where it did not stay. Only the person can tell a spring from a broken switch.
   * `shown` is what TouchDeck showed. A yes has to cover it, or swapped positions and lights stay hidden.
   */
  ask?: (
    control: ControlDef,
    check: Check,
    jumpsBack?: string,
    shown?: string,
  ) => Promise<boolean | 'repeat' | undefined>
  onCheck?: (check: Check, done: number, total: number) => void
  signal?: AbortSignal
  pauseMs?: number
}

/** The run ended early because the connection or the aircraft is gone. */
export class VerifyStopped extends Error {
  /** Everything that was finished before. */
  checks: Check[]
  constructor(message: string, checks: Check[]) {
    super(message)
    this.checks = checks
  }
}

/** Changes with everything that a control reads or sends. A new label, note or source changes nothing. */
export const fingerprint = ({ type, read, write, states, value, lights }: RawControl): string =>
  createHash('sha256')
    .update(JSON.stringify([type, read, write, states, value, lights]))
    .digest('hex')
    .slice(0, 12)

interface FamilyFiles {
  variants: { key: string }[]
  controls: (RawControl & { only?: string[] })[]
  mcdu?: RawMcdu | null
}

/**
 * Variant key to control id to fingerprint. A loaded aircraft does not keep its mapping as it was written, so the
 * files are read again. A family that cannot be read is left out: loadAircraft() reports it.
 */
export function fingerprints(dir: string): Map<string, Map<string, string>> {
  const found = new Map<string, Map<string, string>>()
  for (const folder of existsSync(dir) ? readdirSync(dir) : []) {
    const read = (name: string): FamilyFiles => JSON.parse(readFileSync(join(dir, folder, name), 'utf8'))
    try {
      const { variants } = read('aircraft.json')
      const { controls, mcdu } = read('controls.json')
      const all: FamilyFiles['controls'] = [...controls, ...(mcdu ? expandMcdu(mcdu) : [])]
      for (const { key } of variants) {
        const own = all.filter(({ only }) => !only || only.includes(key))
        found.set(key, new Map(own.map((control) => [control.id, fingerprint(control)])))
      }
    } catch {}
  }
  return found
}

export const howMany = (n: number) => `${n} control${n === 1 ? '' : 's'}`

/** The detail of a control that is not back in its original position starts with this. */
export const NOT_PUT_BACK = 'NOT PUT BACK'

/**
 * A person has to check these: they can move the aircraft, ruin the flight or cannot be undone. The buttons that
 * disconnect the autopilot and the autothrust are not among them: in a parked aircraft they only make a sound.
 */
const NEVER: [ids: RegExp, why: string][] = [
  [/^(fire|evac|cargo\..*(agent|disch))/, 'it is for a fire or an evacuation'],
  [/^gear/, 'it belongs to the landing gear'],
  [/^(brk\.park|ground\.chock)/, 'the aircraft could roll away'],
  [/^ground\.push/, 'it moves the aircraft'],
  [/^eng\.(master|man_start|start|thr|rev)/, 'it starts, stops or drives an engine'],
  [/^(hyd\.rat|emer\.(?!gen\d_line))/, 'it is for emergency power and cannot be put back'],
  [/^elec\.idg/, 'a disconnected generator drive stays disconnected'],
  [/^fuel\.jett/, 'it dumps fuel'],
  [/^press\.ditch/, 'it is for a landing on water'],
  [/^oxy\.(mask|pax)/, 'it drops the oxygen masks'],
]
/**
 * What the other controls need, the mildest first: an inertial unit that was off has to be aligned again, which takes
 * minutes, an APU has to be started again, and a GPU connected again.
 */
const NEEDED = ['adirs.', 'elec.', 'apu.', 'ground.gpu']
/** How long to wait for a step or a late report. Longer than the session waits, or slow controls seem to stay away. */
const REACT_MS = 3_000
/** Pressing a button or knob once. A pair is always finished, so no button stays pressed. */
const PRESSES: Op[][] = [['press', 'release'], ['inc', 'dec'], ['push'], ['pull']]
const WORDS: Partial<Record<Op, string>> = { inc: 'step up', dec: 'step down' }
/** What a person calls an operation. */
export const nameOf = (op: Op) => WORDS[op] ?? op
const NO_VALUE = 'no value from the simulator, or one TouchDeck does not know'
const NO_ANSWER = 'the simulator did not report it back'
const GONE = 'it did not stay there'

interface Finding extends Pick<Check, 'result' | 'detail'> {
  /** It did not stay at `from`: a spring or a broken switch. `detail` is for the case that a person saw it move. */
  spring?: { from: string; detail: string }
  /** What TouchDeck showed, for the person to compare with the cockpit. */
  shown?: string
}
type Position = ControlState['value']

/**
 * - skip: never touched, because it is risky
 * - hand: never touched, because its position cannot be read and so not be put back
 * - read: only shown
 * - press: operated, but there is no position to read back
 * - move: moved and put back
 */
export type Kind = 'skip' | 'hand' | 'read' | 'press' | 'move'

/** Why the check never touches a control. Undefined when it may. */
const dangerOf = ({ id, guard }: ControlDef) =>
  NEVER.find(([ids]) => ids.test(id))?.[1] ?? (guard ? 'it is under a guard' : undefined)

export function kindOf({ def, readable }: Control): Kind {
  const { ops } = def
  if (!ops.length) return 'read'
  if (dangerOf(def)) return 'skip'
  if (readable && (ops.includes('set') || (ops.includes('inc') && ops.includes('dec')))) return 'move'
  return ops.includes('set') ? 'hand' : 'press'
}

/** What verify() checks, in its order. Without power or alignment little can be seen, so those switches come last. */
export function checklist(aircraft: Aircraft, section?: Section): Control[] {
  const rank = ({ def }: Control) => NEEDED.findIndex((start) => def.id.startsWith(start))
  return [...aircraft.controls.values()]
    .filter(({ def }) => def.capability !== 'UNSUPPORTED' && (!section || def.section === section))
    .sort((a, b) => rank(a) - rank(b))
}

/** The aircraft that can be checked now. */
export function readyAircraft(session: Session) {
  const [status, loaded, known] = session.snapshot()
  if (status?.type !== 'status' || status.state !== 'AIRCRAFT_READY') return undefined
  if (loaded?.type !== 'aircraft' || known?.type !== 'state') return undefined
  const aircraft = session.aircraft.find(({ key }) => key === loaded.aircraft?.key)
  const { simulator = 'unknown', detected = { title: '', path: '' } } = status
  return aircraft && { aircraft, epoch: loaded.epoch, states: known.values, simulator, detected }
}

// Looked up on each call so tests can replace the global timer.
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const reason = (error: unknown) =>
  error instanceof CommandError && error.code === 'NO_RESPONSE'
    ? NO_ANSWER
    : (error as Error).message.replace(/^[A-Z_]+: /, '')

/** What a person reads on the control, for example `28.1 V` or `AUTO (FAULT lit)`. */
function describe({ value: spec }: ControlDef, { value, lit }: ControlState): string {
  const shown = value === null ? '' : `${value} ${spec?.unit ?? ''}`.trim()
  const lights = lit && (lit.length ? `${lit.join(' and ')} lit` : 'nothing lit')
  return shown && lights ? `${shown} (${lights})` : shown || lights || 'no value'
}

/** What a control shows when the simulator knows none of its variables: it reports 0 for a wrong name. */
const blankOf = ({ state }: Control): ControlState => state(() => 0)

/** What always looked as it would with a wrong variable name, so a person cannot confirm it. */
function unprovenIn(control: Control, shown: ControlState[]): string[] {
  const blank = blankOf(control)
  const same = (light: string) => shown.every(({ lit }) => lit?.includes(light) === blank.lit?.includes(light))
  return [
    ...(control.readable && shown.every(({ value }) => value === null || value === blank.value) ? ['value'] : []),
    ...(control.def.lights ?? []).filter(same),
  ]
}

/**
 * Operates one control after another and records what the simulator reports back. Every control that can be read
 * returns to its original position. Throws VerifyStopped when the connection or the aircraft is lost.
 */
export async function verify(
  session: Session,
  // The simulator needs a few frames to show that a position does not last.
  { section, ask, onCheck, signal, pauseMs = ask ? 1_000 : 100 }: VerifyOptions = {},
): Promise<Check[]> {
  const ready = readyAircraft(session)
  if (!ready) throw new Error('No aircraft is ready. Load a flight with a supported aircraft first.')
  const { epoch } = ready
  const states = { ...ready.states }
  const list = checklist(ready.aircraft, section)
  const checks: Check[] = []

  /** Controls that changed during the current check, each with everything that was reported. */
  const changed = new Map<string, ControlState[]>()
  let sent = false
  /** What the person must know when the connection is lost now. */
  let unfinished = ''

  const lost = new AbortController()
  const halt = AbortSignal.any(signal ? [signal, lost.signal] : [lost.signal])
  const halted = new Promise<undefined>((resolve) => halt.addEventListener('abort', () => resolve(undefined)))
  const onMessage = (m: ServerMessage) => {
    if (m.type === 'aircraft') lost.abort('The flight was restarted or closed, or another aircraft was loaded.')
    if (m.type === 'status' && m.state !== 'AIRCRAFT_READY')
      lost.abort(`The connection to the simulator was lost.${unfinished}`)
    if (m.type !== 'state') return
    Object.assign(states, m.values)
    for (const [id, next] of Object.entries(m.values)) changed.set(id, [...(changed.get(id) ?? []), next])
  }

  const state = (id: string): ControlState => states[id] ?? { value: null }
  const pause = () => Promise.race([delay(pauseMs), halted])
  const send = (id: string, op: Op, value?: string | number) => {
    sent = true
    return session.command({ epoch, id, op, value })
  }
  /** Waits for a reaction. It goes on when the person stops the run, because the control must be put back. */
  const until = async (done: () => boolean) => {
    for (let left = REACT_MS; left > 0 && !done() && !lost.signal.aborted; left -= 50) await delay(50)
    return done()
  }

  function look(control: Control): Finding {
    const { def, readable } = control
    const now = state(def.id)
    if (readable && now.value === null) return { result: 'fail', detail: NO_VALUE }
    const shown = describe(def, now)
    if (shown !== describe(def, blankOf(control))) return { result: 'pass', detail: shown, shown }
    return { result: 'manual', detail: `${shown}, as with a wrong variable name`, shown }
  }

  async function press({ def, readable }: Control): Promise<Finding> {
    if (!ask) return { result: 'manual', detail: 'not pressed, because nobody was asked to watch' }
    const before = describe(def, state(def.id))
    const problems: string[] = []
    for (const pair of PRESSES) {
      if (halt.aborted) break
      for (const op of pair.filter((half) => def.ops.includes(half))) {
        await send(def.id, op).catch((error) => problems.push(`${nameOf(op)}: ${reason(error)}`))
        await pause()
      }
    }
    if (problems.length) return { result: 'fail', detail: problems.join('; ') }
    const after = describe(def, state(def.id))
    // The person answers once for all of them.
    const tried = def.ops.filter((op) => op !== 'release').map(nameOf)
    const detail = [
      ...(tried.length > 1 ? [`tried: ${tried.join(', ')}`] : []),
      ...(after !== before ? [`before the press: ${before}, after it: ${after}`] : []),
    ].join('; ')
    return { result: 'manual', ...(detail && { detail }), ...((readable || def.lights) && { shown: after }) }
  }

  async function move({ def, plan }: Control, original: Position): Promise<Finding> {
    if (original === null) return { result: 'fail', detail: NO_VALUE }
    const { id, ops, states: positions, value: { step = 1, max = Number.POSITIVE_INFINITY, decimals = 4 } = {} } = def
    const home = describe(def, { value: original })
    const now = () => state(id).value
    const up = positions ? original !== positions.at(-1) : Number(original) + step <= max
    const next = Number((Number(original) + (up ? step : -step)).toFixed(decimals))
    const rank = (position: Position) => (positions ? positions.indexOf(String(position)) : Number(position))
    /** Nobody knows where such a knob stops, or whether it goes on from 359 to 0. */
    const endless = !positions && max === Number.POSITIVE_INFINITY

    // `set` goes to every other position, or one step further. Without `set` the control only knows steps.
    const bySet = ops.includes('set')
    const [there, back]: [Op, Op] = bySet ? ['set', 'set'] : up ? ['inc', 'dec'] : ['dec', 'inc']
    const others = bySet ? (positions ?? [next]).filter((position) => position !== original) : [undefined]
    /** Undefined when TouchDeck cannot move the control there. */
    const actions = (target?: string | number) => {
      try {
        return plan(there, target, original)
      } catch {
        return undefined
      }
    }
    const targets = others.filter(actions)
    const homeActions = actions(original)
    if (!targets.length || !homeActions)
      return { result: 'skipped', detail: `not moved, because TouchDeck cannot move it away from ${home} and back` }

    /** What is wrong with the position after a move that was reported. */
    const misplaced = (before: Position, target?: string | number) => {
      const after = now()
      // Some variables take any value for a moment, then the aircraft sets the old one again.
      if (bySet ? after !== target : after === before || after === null) return GONE
      if (bySet || before === null) return ''
      const turn = rank(after) - rank(before)
      // A big jump may be the way from 359 to 0.
      return turn > 0 === up || (endless && Math.abs(turn) > step) ? '' : `it went from ${before} to ${after}`
    }
    /** Is it back, and does it stay there? */
    const isHome = async () => {
      await pause()
      return until(() => now() === original)
    }

    /** A korry, a lever and a number that is set have no spring. */
    const canSpring = !['korry', 'lever'].includes(def.type) && (positions !== undefined || !bySet)

    unfinished = ` ${def.panel} / ${def.label} may not be back at ${home}.`
    const problems: string[] = []
    /** Where it jumped back by itself, or never went. */
    const springs: string[] = []
    /** Was one of these positions never reported? Then it may be a switch that does nothing. */
    let hidden = false
    let unreported = false
    /** What TouchDeck showed wherever it went. */
    const route: string[] = []
    for (const target of targets) {
      if (halt.aborted) break
      const before = now()
      const known = changed.get(id)?.length ?? 0
      let problem = ''
      try {
        // The session confirms a position, but not a step.
        const confirmed = await send(id, there, target)
        if (!confirmed && !(await until(() => now() !== null && now() !== before))) problem = NO_ANSWER
      } catch (error) {
        problem = reason(error)
      }
      unreported = problem !== ''
      await pause()
      problem ||= misplaced(before, target)
      if (!problem) {
        route.push(describe(def, state(id)))
        continue
      }
      const name = `${target ?? nameOf(there)}`
      problems.push(`${name}: ${problem}`)
      if (!canSpring || ![NO_ANSWER, GONE].includes(problem) || ![before, original].includes(now())) continue
      springs.push(name)
      const reported = changed.get(id)?.slice(known) ?? []
      hidden ||= !reported.some(({ value }) => (bySet ? value === target : value !== null && value !== before))
    }

    // A step that was not reported may have happened all the same, so it is undone too. A switch that only toggles is
    // toggled once more, because `set` sends it nothing while it seems to be at home.
    unreported &&= now() === original
    const again = unreported && !homeActions.length
    const undo = bySet || unreported || now() !== original
    if (undo) await send(id, back, again ? targets[0] : bySet ? original : undefined).catch(() => {})
    // If nothing had moved before, this did, and the simulator may report it late.
    if (unreported) await until(() => now() !== original)
    let restored = await isHome()
    // Only the step down has moved it, so it was at an end stop. That is no mistake unless the file names another one.
    if (!restored && unreported && there === 'inc' && rank(now()) < rank(original)) {
      route.push(describe(def, state(id)))
      await send(id, there).catch(() => {})
      restored = await isHome()
      springs.length = 0 // it stayed down until it was sent up again
      if (restored && endless) problems.length = 0
    }
    if (!restored) problems.unshift(`${NOT_PUT_BACK}, move it to ${home} by hand`)
    const untried = [
      ...others.filter((other) => !targets.includes(other)),
      ...ops.filter((op) => op !== there && !(undo && op === back)).map(nameOf),
    ]
    const rest = untried.length ? [`not tried: ${untried.join(', ')}`] : []
    const shown = [...route, `back to ${describe(def, state(id))}`].join(', then ')
    if (!problems.length) return { result: 'pass', ...(rest.length && { detail: rest.join() }), shown }
    const detail = problems.join('; ')
    if (springs.length < problems.length) return { result: 'fail', detail }
    const from = springs.join(', ')
    const spring = { from, detail: [`jumps back by itself: ${from}`, ...rest].join('; ') }
    return hidden ? { result: 'fail', detail, spring } : { result: 'manual', detail: spring.detail, spring }
  }

  const examiners: Record<Kind, (control: Control, original: Position) => Finding | Promise<Finding>> = {
    skip: ({ def }) => ({ result: 'skipped', detail: `not touched, because ${dangerOf(def)}` }),
    hand: () => ({
      result: 'skipped',
      detail: 'not moved, because its position cannot be read and so not be put back',
    }),
    read: look,
    press,
    move,
  }

  /** Undefined when the run was stopped before the check was finished. */
  async function examine(control: Control): Promise<Check | undefined> {
    const { id } = control.def
    const kind = kindOf(control)
    let original: Position = null
    for (;;) {
      if (kind === 'move' || (kind === 'press' && ask)) await pause()
      if (halt.aborted) return undefined
      // Kept for a repeat: after a failed attempt to put it back, the control is not in its original position.
      original ??= state(id).value
      const before = state(id)
      changed.clear()
      sent = false
      const { spring, shown, ...finding } = await examiners[kind](control, original)
      unfinished = ''
      const effects = [...changed.keys()].filter((other) => other !== id)
      const check: Check = { id, ...finding, ...(effects.length && { effects }) }
      if (halt.aborted) return !lost.signal.aborted && check.detail?.startsWith(NOT_PUT_BACK) ? check : undefined

      // Without a movement or a value there is nothing to see.
      const visible = sent || (kind === 'read' && check.result !== 'fail')
      const unproven = unprovenIn(control, [before, ...(changed.get(id) ?? [])])
      const answer =
        ask && visible ? await Promise.race([ask(control.def, check, spring?.from, shown), halted]) : undefined
      if (answer === 'repeat') continue
      // The person cannot confirm a display that proves nothing, but can say that the cockpit shows something else.
      const seen = answer && kind === 'read' && check.result === 'manual' ? undefined : answer
      return {
        ...check,
        ...(seen && spring && { result: 'pass' as const, detail: spring.detail }),
        ...(seen && unproven.length && { unproven }),
        ...(seen !== undefined && { seen }),
      }
    }
  }

  session.on('message', onMessage)
  try {
    for (const control of list) {
      const check = await examine(control)
      if (!check) break
      checks.push(check)
      onCheck?.(check, checks.length, list.length)
    }
  } finally {
    session.off('message', onMessage)
  }
  if (lost.signal.aborted) throw new VerifyStopped(lost.signal.reason, checks)
  return checks
}
