import type { ControlDef, ControlState, Detected, Op, ServerMessage } from '../shared/protocol.ts'
import type { Aircraft } from './aircraft.ts'
import { CommandError, type Control } from './mapping.ts'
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
  checks: Check[]
}

export interface Check {
  id: string
  /**
   * pass: moved, reported back and put back. fail: see detail. manual: nothing to read back.
   * skipped: not touched, see detail.
   */
  result: 'pass' | 'fail' | 'manual' | 'skipped'
  /**
   * Did the person at the cockpit see it move, or show the same value? Missing when nobody was asked.
   * Only this proves a mapping: the simulator may store and report a value under a misspelt variable name.
   */
  seen?: boolean
  detail?: string
  /** Other controls whose state changed during the check. */
  effects?: string[]
}

export interface VerifyOptions {
  /** Asks the person at the cockpit about one control. Without it nobody is asked and no button is pressed. */
  ask?: (control: ControlDef, check: Check) => Promise<boolean | 'repeat' | undefined>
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

/** The detail of a control that is not back in its original position starts with this. */
export const NOT_PUT_BACK = 'NOT PUT BACK'

/** A person has to check these: they can ruin the flight or cannot be undone. Ids look like `eng.master1`. */
const RISKY = /^(fire|evac|gear|eng\.(master|man_start))/
/** How long to wait for a step or a late report. Longer than the session waits, or slow controls seem to stay away. */
const REACT_MS = 3_000
/** Pressing a button or knob once. A pair is always finished, so no button stays pressed. */
const PRESSES: Op[][] = [['press', 'release'], ['inc', 'dec'], ['push'], ['pull']]
const WORDS: Partial<Record<Op, string>> = { inc: 'step up', dec: 'step down' }
/** What a person calls an operation. */
export const nameOf = (op: Op) => WORDS[op] ?? op
const NO_VALUE = 'no value from the simulator, or one TouchDeck does not know'
const NO_ANSWER = 'the simulator did not report it back'

type Finding = Pick<Check, 'result' | 'detail'>
type Position = ControlState['value']

/**
 * - skip: never touched, because it is risky
 * - hand: never touched, because its position cannot be read and so not be put back
 * - read: only shown
 * - press: operated, but there is no position to read back
 * - move: moved and put back
 */
export type Kind = 'skip' | 'hand' | 'read' | 'press' | 'move'

export function kindOf({ def: { id, guard, ops }, readable }: Control): Kind {
  if (guard || RISKY.test(id)) return 'skip'
  if (!ops.length) return 'read'
  if (readable && (ops.includes('set') || (ops.includes('inc') && ops.includes('dec')))) return 'move'
  return ops.includes('set') ? 'hand' : 'press'
}

/** What verify() checks, in its order. Without power nothing else can be seen, so those switches come last. */
export function checklist(aircraft: Aircraft): Control[] {
  const isPower = ({ def }: Control) => Number(def.id.startsWith('elec.'))
  return [...aircraft.controls.values()]
    .filter(({ def }) => def.capability !== 'UNSUPPORTED')
    .sort((a, b) => isPower(a) - isPower(b))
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

/** What a person reads on the control, for example `28.1 V` or `AUTO, FAULT lit`. */
function describe({ value: spec }: ControlDef, { value, lit }: ControlState): string {
  const shown = value === null ? '' : `${value} ${spec?.unit ?? ''}`.trim()
  const lights = lit?.length ? `${lit.join(' and ')} lit` : ''
  return [shown, lights].filter(Boolean).join(', ') || (lit ? 'nothing lit' : 'no value')
}

/**
 * Operates one control after another and records what the simulator reports back. Every control that can be read
 * returns to its original position. Throws VerifyStopped when the connection or the aircraft is lost.
 */
export async function verify(
  session: Session,
  // The simulator needs a few frames to show that a position does not last.
  { ask, onCheck, signal, pauseMs = ask ? 1_000 : 100 }: VerifyOptions = {},
): Promise<Check[]> {
  const ready = readyAircraft(session)
  if (!ready) throw new Error('No aircraft is ready. Load a flight with a supported aircraft first.')
  const { epoch } = ready
  const states = { ...ready.states }
  const list = checklist(ready.aircraft)
  const checks: Check[] = []

  /** Controls that changed during the current check. */
  const changed = new Set<string>()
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
    for (const id of Object.keys(m.values)) changed.add(id)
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

  function look({ def, readable }: Control): Finding {
    const now = state(def.id)
    if (readable && now.value === null) return { result: 'fail', detail: NO_VALUE }
    // A dark light looks the same as a light the simulator knows nothing about.
    if (!readable && !now.lit?.length) return { result: 'manual', detail: 'no light was on, so nothing was compared' }
    return { result: 'pass', detail: describe(def, now) }
  }

  async function press({ def }: Control): Promise<Finding> {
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
    return { result: 'manual', ...(after !== before && { detail: `before the press: ${before}, after it: ${after}` }) }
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
      if (bySet ? after !== target : after === before || after === null) return 'it did not stay there'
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

    unfinished = ` ${def.panel} / ${def.label} may not be back at ${home}.`
    const problems: string[] = []
    let unreported = false
    for (const target of targets) {
      if (halt.aborted) break
      const before = now()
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
      if (problem) problems.push(`${target ?? nameOf(there)}: ${problem}`)
    }

    // A step that was not reported may have happened all the same, so it is undone too. A switch that only toggles is
    // toggled once more, because `set` sends it nothing while it seems to be at home.
    unreported &&= now() === original
    const again = unreported && !homeActions.length
    if (bySet || unreported || now() !== original)
      await send(id, back, again ? targets[0] : bySet ? original : undefined).catch(() => {})
    // If nothing had moved before, this did, and the simulator may report it late.
    if (unreported) await until(() => now() !== original)
    let restored = await isHome()
    // Only the step down has moved it, so it was at an end stop. That is no mistake unless the file names another one.
    if (!restored && unreported && there === 'inc' && rank(now()) < rank(original)) {
      await send(id, there).catch(() => {})
      restored = await isHome()
      if (restored && endless) problems.length = 0
    }
    if (!restored) problems.unshift(`${NOT_PUT_BACK}, move it to ${home} by hand`)
    if (problems.length) return { result: 'fail', detail: problems.join('; ') }
    const untried = [
      ...others.filter((other) => !targets.includes(other)),
      ...ops.filter((op) => op !== there && op !== back).map(nameOf),
    ]
    return { result: 'pass', ...(untried.length && { detail: `not tried: ${untried.join(', ')}` }) }
  }

  const examiners: Record<Kind, (control: Control, original: Position) => Finding | Promise<Finding>> = {
    skip: () => ({ result: 'skipped', detail: 'not touched, please check it by hand' }),
    hand: () => ({ result: 'manual', detail: 'not moved, because its position cannot be read and so not be put back' }),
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
      changed.clear()
      sent = false
      const finding = await examiners[kind](control, original)
      unfinished = ''
      const effects = [...changed].filter((other) => other !== id)
      const check: Check = { id, ...finding, ...(effects.length && { effects }) }
      if (halt.aborted) return !lost.signal.aborted && check.detail?.startsWith(NOT_PUT_BACK) ? check : undefined

      // Without a movement or a value there is nothing to see.
      const visible = sent || check.result === 'pass'
      const seen = ask && visible ? await Promise.race([ask(control.def, check), halted]) : undefined
      if (seen !== 'repeat') return { ...check, ...(seen !== undefined && { seen }) }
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
