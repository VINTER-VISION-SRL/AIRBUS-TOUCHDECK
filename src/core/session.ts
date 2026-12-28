import { EventEmitter } from 'node:events'
import { isDeepStrictEqual } from 'node:util'
import { type Bridge, BridgeError } from '../bridge/bridge.ts'
import type { ConnectionState, ControlState, Detected, Op, ServerMessage } from '../shared/protocol.ts'
import { type Aircraft, describeAircraft, detectAircraft } from './aircraft.ts'
import { log } from './log.ts'
import { CommandError, type Control, type SimAction } from './mapping.ts'

/** Pause between two actions on the same control, so the aircraft sees every click. */
const STEP_MS = 40
/** Work that may wait for one control, so nothing moves long after the last touch. 100 clicks take four seconds. */
const MAX_WAITING_MS = 5_000
/** How long the aircraft may take to show a requested position. */
const CONFIRM_MS = 2_000
/** After this long without a link the simulator counts as closed. */
const RECONNECT_GRACE_MS = 10_000
/** After this long without a value of the aircraft the user is told what to do. */
const SLOW_LOAD_MS = 30_000
/** Read with every aircraft, but it belongs to no control, so no tablet hears of it. */
const ON_GROUND = 'A:SIM ON GROUND,Bool'

export interface Command {
  epoch: number
  id: string
  op: Op
  value?: string | number
  /** Repeats `inc` and `dec`. Everything else happens once. */
  count?: number
}

interface Job extends PromiseWithResolvers<boolean> {
  control: Control
  op: Op
  value: string | number | undefined
  count: number
  /** How long it takes. */
  ms: number
}

interface Pending extends PromiseWithResolvers<boolean> {
  value: string | number
  refs: string[]
  timer: NodeJS.Timeout
}

type Status = Extract<ServerMessage, { type: 'status' }>

/** What comes before the packages in the path of an aircraft. It can name the user of the computer. */
const BEFORE_PACKAGES =
  /^(.*[\\/])?(?=(community|official|streamedpackages)\d*[\\/].*simobjects[\\/])|^(.*[\\/])?(?=simobjects[\\/])|^.*[\\/]/i

/** The timer is looked up on each call, so that tests can replace the global one. */
export const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const isAt = ({ def }: Control, actual: string | number | null | undefined, wanted: string | number) =>
  typeof actual === 'number' && typeof wanted === 'number'
    ? Math.abs(actual - wanted) < 0.51 * 10 ** -(def.value?.decimals ?? 4)
    : actual === wanted

/**
 * Keeps the tablets and the simulator in step. The simulator is the only source of state: a command
 * never changes what tablets show, only a value reported by the simulator does.
 */
export class Session extends EventEmitter<{ message: [ServerMessage] }> {
  readonly aircraft: Aircraft[]
  #bridge: Bridge
  #status: Status = { type: 'status', state: 'DISCONNECTED', message: 'TouchDeck is not connected to the simulator.' }
  #simulator: string | undefined
  #detected: Detected | null = null
  #active: Aircraft | null = null
  #manual = false
  /**
   * Changes with every aircraft load that the bridge reports, so a command for the aircraft before is refused. The
   * bridge learns of a load from the simulator, or a few seconds later when it asks.
   */
  #epoch = 0
  #raw = new Map<string, number>()
  #users = new Map<string, Control[]>()
  #states: Record<string, ControlState> = {}
  #lanes = new Map<string, Job[]>()
  #pending = new Map<string, Pending>()
  /**
   * Buttons that are down in the simulator, with what lets go of them: their release, or the rest of a sequence that is
   * in a `wait:`. They outlive a lost link, because nobody can let go of them then.
   */
  #held = new Map<Control, SimAction[]>()
  /** What happens when the status stays as it is for too long. */
  #timer: NodeJS.Timeout | undefined

  constructor(bridge: Bridge, aircraft: Aircraft[]) {
    super()
    this.#bridge = bridge
    this.aircraft = aircraft
    bridge.on('connecting', () => {
      if (this.#status.state === 'DISCONNECTED') this.#setStatus('CONNECTING', 'Connecting to the simulator…')
    })
    bridge.on('open', (simulator) => {
      this.#simulator = simulator
      this.#setStatus('CONNECTED', 'Connected. Load a flight to begin.')
    })
    bridge.on('closed', (info) => this.#onClosed(info))
    bridge.on('aircraft', (detected) => this.#onAircraft(detected))
    bridge.on('values', (values) => this.#onValues(values))
    bridge.on('problem', (info) => this.#onProblem(info))
  }

  start() {
    this.#bridge.start()
  }

  stop() {
    this.#letGo()
    this.#setStatus('DISCONNECTED', 'TouchDeck is not connected to the simulator.')
    this.#cancel(new CommandError('NOT_READY', 'TouchDeck is closing'))
    this.#bridge.stop()
  }

  /** False too when the simulator does not say where the aircraft is. */
  get inTheAir(): boolean {
    return this.#raw.get(ON_GROUND) === 0
  }

  /** True for a button of the loaded aircraft that stays down until it is let go of. */
  canBeHeld(id: string): boolean {
    return this.#active?.controls.get(id)?.def.ops.includes('release') ?? false
  }

  /** Everything a tablet needs after it connects. */
  snapshot(): ServerMessage[] {
    return [this.#status, this.#aircraftMessage(), this.#stateMessage(this.#states, true)]
  }

  /**
   * Resolves to true once the simulator reports the requested position, or to false when the control
   * has no readable position. Rejects with a CommandError.
   */
  async command({ epoch, id, op, value, count = 1 }: Command): Promise<boolean> {
    this.#check(epoch)
    const control = this.#active?.controls.get(id)
    if (!control) throw new CommandError('UNKNOWN_CONTROL', `This aircraft has no control "${id}"`)
    const actions = control.plan(op, value, this.#expected(control)) // refuses a bad request before it is queued
    const turns = op === 'inc' || op === 'dec'
    const steps = turns ? count : 1
    const ms = steps * actions.reduce((sum, action) => sum + ('wait' in action ? action.wait : 0), STEP_MS)

    // Plain keys share a lane with their panel, so that what is typed arrives in that order, also when a key comes twice.
    const key = control.def.section === 'mcdu' || ms === STEP_MS
    const line = control.def.ops.join() === 'press' && key ? control.def.panel : id
    const queue = this.#lanes.get(line)
    const last = queue?.at(-1)
    if (last?.op === op && (op === 'set' || op === 'release')) {
      last.value = value
      last.ms = ms
      return last.promise
    }

    const waiting = queue?.reduce((sum, job) => sum + job.ms, ms) ?? ms
    // A single step may start at once, however long it takes. A release always gets through: no button may stay down.
    // A whole typed line takes longer where the aircraft wants each key held a moment.
    const most = control.def.section === 'mcdu' ? 2 * MAX_WAITING_MS : MAX_WAITING_MS
    if (waiting > most && (queue || steps > 1) && op !== 'release')
      throw new CommandError('NOT_READY', `Too many commands for ${control.def.label} at once, try again in a moment`)

    if (turns && last?.op === op) {
      last.count += steps
      last.ms += ms
      return last.promise
    }
    const job: Job = { control, op, value, count: steps, ms, ...Promise.withResolvers<boolean>() }
    if (queue) queue.push(job)
    else {
      const lane = [job]
      this.#lanes.set(line, lane)
      void this.#drain(line, lane)
    }
    return job.promise
  }

  /** Manual choice for an aircraft that was not recognised. Null returns to automatic detection. */
  select(key: string | null) {
    // After a lost link the old aircraft is still in #detected, but nobody knows yet whether it is back.
    if (!this.#detected || !this.#status.state.startsWith('AIRCRAFT_'))
      throw new CommandError('NOT_READY', 'Load a flight first')
    const known = detectAircraft(this.aircraft, this.#detected)
    if (known) throw new CommandError('UNSUPPORTED', `The simulator reports ${known.name}, so it cannot be changed`)
    const chosen = key === null ? null : this.aircraft.find((a) => a.key === key)
    if (chosen === undefined) throw new CommandError('BAD_VALUE', `Unknown aircraft "${key}"`)
    this.#letGo()
    if (chosen) this.#load(chosen, true)
    else this.#unsupported(this.#detected)
  }

  // --- simulator events ---

  #onClosed({ wasOpen, reason }: { wasOpen: boolean; reason: string }) {
    if (this.#status.state === 'DISCONNECTED') return // the answer to stop(), at once or later
    if (wasOpen) {
      this.#cancel(new CommandError('NOT_READY', 'The connection to the simulator was lost'))
      this.#setStatus('RECONNECTING', 'The connection to the simulator was lost. Reconnecting…', { reason })
      this.#timer = setTimeout(() => this.#unavailable(reason), RECONNECT_GRACE_MS)
    } else if (this.#status.state === 'CONNECTING') {
      this.#unavailable(reason)
    }
  }

  #unavailable(reason: string) {
    this.#simulator = undefined
    this.#detected = null
    this.#unload()
    this.#setStatus(
      'SIMULATOR_UNAVAILABLE',
      'MSFS is not connected. Start Microsoft Flight Simulator 2024; TouchDeck will connect by itself.',
      { reason },
    )
  }

  #onAircraft(detected: Detected | null) {
    const reload = this.#manual && isDeepStrictEqual(detected, this.#detected)
    this.#detected = detected
    if (!detected) {
      this.#unload()
      return this.#setStatus('CONNECTED', 'Connected. Load a flight to begin.')
    }
    if (reload && this.#active) return this.#load(this.#active, true)
    const found = detectAircraft(this.aircraft, detected)
    if (found) this.#load(found, false)
    else this.#unsupported(detected)
  }

  #unsupported(detected: Detected) {
    this.#held.clear()
    this.#unload()
    this.#setStatus('AIRCRAFT_UNSUPPORTED', `"${detected.title}" is not recognised, so its controls are switched off.`)
  }

  #load(aircraft: Aircraft, manual: boolean) {
    for (const held of this.#held.keys()) if (aircraft.controls.get(held.def.id) !== held) this.#held.delete(held)
    this.#reset(aircraft, manual)
    const loading = (message: string) =>
      this.#setStatus('AIRCRAFT_LOADING', message, { aircraft: aircraft.key, manual })
    loading(`Loading ${aircraft.name}…`)
    this.#timer = setTimeout(
      loading,
      SLOW_LOAD_MS,
      `The ${aircraft.name} does not report its switches yet. Start the flight and wait until you sit in the cockpit; if you are already there, load the flight again.`,
    )
    this.#bridge.watch([ON_GROUND, ...this.#users.keys()])
    if (!this.#users.size) this.#ready() // no value will ever come
  }

  #unload() {
    if (!this.#active) return
    this.#reset(null, false)
    this.#bridge.watch([])
  }

  #reset(aircraft: Aircraft | null, manual: boolean) {
    this.#epoch++
    this.#cancel(new CommandError('STALE_AIRCRAFT', 'The aircraft has changed'))
    this.#active = aircraft
    this.#manual = manual
    this.#raw.clear()
    this.#users.clear()
    this.#states = {}
    for (const control of aircraft?.controls.values() ?? []) {
      this.#states[control.def.id] = control.state(this.#get)
      for (const ref of control.refs) {
        const users = this.#users.get(ref)
        if (users) users.push(control)
        else this.#users.set(ref, [control])
      }
    }
    this.emit('message', this.#aircraftMessage())
    this.emit('message', this.#stateMessage(this.#states, true))
  }

  #onValues(values: Record<string, number>) {
    const touched = new Set<Control>()
    for (const [ref, value] of Object.entries(values)) {
      this.#raw.set(ref, value)
      for (const control of this.#users.get(ref) ?? []) touched.add(control)
    }
    if (!touched.size) return

    const changed: Record<string, ControlState> = {}
    for (const control of touched) {
      const { id } = control.def
      const next = control.state(this.#get)
      if (!isDeepStrictEqual(this.#states[id], next)) {
        this.#states[id] = next
        changed[id] = next
      }
      const pending = this.#pending.get(id)
      if (pending && isAt(control, next.value, pending.value)) this.#settle(id)?.resolve(true)
    }
    if (Object.keys(changed).length) this.emit('message', this.#stateMessage(changed, false))
    if (this.#status.state === 'AIRCRAFT_LOADING') this.#ready()
  }

  #ready() {
    this.#setStatus('AIRCRAFT_READY', `${this.#active?.name} is ready.`)
    this.#letGo() // of what was down when the link broke
  }

  #onProblem({ ref, message }: { ref?: string; message: string }) {
    log.write('warn', 'simulator', message, ref ? { ref } : undefined)
    if (!ref) return
    for (const [id, pending] of this.#pending)
      if (pending.refs.includes(ref)) this.#settle(id)?.reject(new CommandError('SIMULATOR_ERROR', message))
  }

  // --- commands ---

  /** Asked again after every pause, because the link may break and the aircraft may change meanwhile. */
  #check(epoch: number) {
    if (this.#status.state !== 'AIRCRAFT_READY') throw new CommandError('NOT_READY', 'No aircraft is ready')
    if (epoch !== this.#epoch) throw new CommandError('STALE_AIRCRAFT', 'The aircraft has changed')
  }

  /** Position the control is heading for, which is ahead of the simulator while a command is on its way. */
  #expected({ def }: Control) {
    return this.#pending.get(def.id)?.value ?? this.#states[def.id]?.value ?? null
  }

  async #drain(line: string, lane: Job[]) {
    const epoch = this.#epoch
    for (let job = lane.shift(); job; job = lane.shift()) {
      const { control } = job
      try {
        const sent = await this.#perform(control, job, epoch)
        job.resolve(job.op === 'set' && control.readable ? this.#confirm(control, job.value ?? '', sent) : false)
      } catch (error) {
        job.reject(error)
      }
      await delay(STEP_MS)
    }
    if (this.#lanes.get(line) === lane) this.#lanes.delete(line)
  }

  /** A counted write is made from the value that was read last. */
  #write(action: Exclude<SimAction, { wait: number }>): void {
    let write = action
    if (action.add !== undefined) {
      const value = (this.#raw.get(action.ref) ?? 0) + action.add
      this.#raw.set(action.ref, value) // the next count must not wait for the report of this one
      write = { ref: action.ref, value }
    }
    this.#bridge.execute(write as Parameters<Bridge['execute']>[0])
  }

  /** What the link refuses comes in plain words and is the answer for the pilot. Any other error is only for the log. */
  #execute(action: Exclude<SimAction, { wait: number }>): void {
    try {
      this.#write(action)
    } catch (error) {
      throw error instanceof BridgeError ? new CommandError('SIMULATOR_ERROR', error.message) : error
    }
  }

  /** At once and without the pauses: what waits in a lane ends with the old layout or the old link. */
  #letGo() {
    for (const [{ def }, actions] of this.#held)
      try {
        for (const action of actions) if ('ref' in action) this.#write(action)
      } catch (error) {
        log.write('warn', 'control', `${def.id} was not released: ${(error as Error).message}`)
      }
    this.#held.clear()
  }

  async #perform(control: Control, { op, value, count }: Job, epoch: number): Promise<SimAction[]> {
    const { id, ops } = control.def
    if (op === 'release' && !this.#held.has(control)) return [] // it is up already, and a second release may do harm
    const holds = ops.includes('release')
    if (op === 'press' && holds) this.#held.set(control, control.plan('release', undefined, null))
    let actions: SimAction[] = []
    for (let i = 0; i < count; i++) {
      if (i) await delay(STEP_MS)
      actions = control.plan(op, value, this.#expected(control))
      for (const [at, action] of actions.entries()) {
        this.#check(epoch)
        if ('wait' in action) {
          if (!holds) this.#held.set(control, actions.slice(at + 1))
          await delay(action.wait)
        } else this.#execute(action)
      }
      if (!holds) this.#held.delete(control)
    }
    this.#check(epoch)
    if (op === 'release') this.#held.delete(control)
    log.write('debug', 'control', `${id} ${op}`, { ...(value !== undefined && { value }), count, sent: actions })
    return actions
  }

  #confirm(control: Control, value: string | number, sent: SimAction[]): Promise<boolean> {
    const { id, label } = control.def
    const older = this.#pending.get(id)
    if (!older && isAt(control, this.#states[id]?.value, value)) return Promise.resolve(true)
    const next: Pending = {
      ...Promise.withResolvers<boolean>(),
      value,
      refs: sent.flatMap((a) => ('ref' in a ? [a.ref] : [])),
      timer: setTimeout(() => {
        this.#pending.delete(id)
        const actual = this.#states[id]?.value ?? null
        if (isAt(control, actual, value)) return next.resolve(true)
        log.write('warn', 'sync', `${id} did not move`, { wanted: value, actual })
        next.reject(new CommandError('NO_RESPONSE', `${label} did not move. Is the simulator paused?`))
      }, CONFIRM_MS),
    }
    if (older) {
      clearTimeout(older.timer)
      older.resolve(next.promise) // the last request decides
    }
    this.#pending.set(id, next)
    return next.promise
  }

  #settle(id: string): Pending | undefined {
    const pending = this.#pending.get(id)
    clearTimeout(pending?.timer)
    this.#pending.delete(id)
    return pending
  }

  #cancel(error: CommandError) {
    for (const lane of this.#lanes.values()) for (const job of lane.splice(0)) job.reject(error)
    this.#lanes.clear()
    for (const id of [...this.#pending.keys()]) this.#settle(id)?.reject(error)
  }

  // --- messages ---

  #get = (ref: string) => this.#raw.get(ref)

  #aircraftMessage(): ServerMessage {
    const aircraft = this.#active && describeAircraft(this.#active, this.#manual)
    return { type: 'aircraft', epoch: this.#epoch, aircraft }
  }

  #stateMessage(values: Record<string, ControlState>, full: boolean): ServerMessage {
    return { type: 'state', epoch: this.#epoch, full, values }
  }

  #setStatus(state: ConnectionState, message: string, data?: Record<string, unknown>) {
    clearTimeout(this.#timer)
    this.#status = {
      type: 'status',
      state,
      message,
      ...(this.#simulator && { simulator: this.#simulator }),
      ...(this.#detected && {
        detected: { ...this.#detected, path: this.#detected.path.replace(BEFORE_PACKAGES, '') },
      }),
    }
    log.write('info', 'connection', `${state}: ${message}`, data)
    this.emit('message', this.#status)
  }
}
