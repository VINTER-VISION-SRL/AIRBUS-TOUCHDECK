import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  DataRequestFlag,
  EventFlag,
  SimConnectException as Fault,
  FlowEvent,
  SimConnectPeriod as Period,
  Protocol,
  RawBuffer,
  SimConnectConnection,
  SimConnectConstants,
  SimConnectDataType as Type,
} from 'node-simconnect'
import type { Detected } from '../shared/protocol.ts'
import { type Bridge, BridgeError, type BridgeEvents } from './bridge.ts'

/** Milliseconds. */
const TIMING = {
  /** From the end of a connection or an attempt to the next attempt. */
  retry: 3_000,
  /** An attempt that has no answer by then is given up. */
  attempt: 10_000,
  /** Between two rounds of questions about the loaded aircraft. */
  settle: 300,
  /** The next round when nothing seems to change, in case the simulator did not tell. */
  check: 5_000,
  /** Rounds without any answer for this long end the connection. A flight that loads may take a while to answer. */
  silence: 30_000,
  /** Between two requests for the list of input events, which may be complete only some time after a load. */
  list: 2_000,
  /** From writing an input event to the question what became of it. */
  readBack: 100,
}

/** The name and the major version that a simulator announces. */
const SIMULATORS: Record<string, string> = {
  'SunRise 12': 'Microsoft Flight Simulator 2024',
  'KittyHawk 11': 'Microsoft Flight Simulator 2020',
}

const USER_AIRCRAFT = SimConnectConstants.OBJECT_ID_USER
/** The ids below belong to the rounds, which use them in turn: an even one for the title and the next for the path. */
const ROUND_IDS = 32
const [TITLE, SIM, AIRCRAFT_LOADED, FLIGHT_LOADED] = [32, 33, 34, 35]

/** Variables in one definition. The simulator takes 1000, but a client gets at most 8192 bytes in one packet. */
const BLOCK = 500
/** Packets that are remembered for a late refusal. The longest watch has to fit in. */
const HISTORY = 5_000
/** Bytes, more than any packet has. Even a list of 10,000 input events is shorter. */
const TOO_LONG = 2 ** 20
/** Only what has changed, each value with its number in the definition. */
const CHANGES = DataRequestFlag.DATA_REQUEST_FLAG_CHANGED | DataRequestFlag.DATA_REQUEST_FLAG_TAGGED

const LIST_ATTEMPTS = 5
/** The type of an input event that holds a number. Any other has no value to show, and may make the library throw. */
const NUMBER = 0

/** Every client gets an event before the simulator does. Programs that replace systems of an aircraft rely on that. */
const HIGHEST_PRIORITY = 1

/** What a packet was about, in case the simulator refuses it. Packets that belong together share one. */
interface Call {
  ref?: string
  isReported?: boolean
}

/** A watched input event. */
interface Input extends Call {
  ref: string
  /** The simulator's id for it, once it is listed. */
  hash?: bigint | undefined
  /** The value reported last. */
  value?: unknown
}

export interface SimConnectOptions {
  /** Leave both out to find a simulator on this PC. */
  host?: string | undefined
  port?: number | undefined
  /** For tests. */
  timing?: Partial<typeof TIMING>
}

/** Finds the simulator, keeps the connection and starts again when it ends. */
export class SimConnectBridge extends EventEmitter<BridgeEvents> implements Bridge {
  readonly #options: SimConnectOptions
  readonly #timing: typeof TIMING
  #refs: string[] = []
  #link: Link | undefined
  /** Ends the running attempt or the open connection. */
  #end: ((reason?: string) => void) | undefined
  #retry: NodeJS.Timeout | undefined
  /** The faults that were reported since the last `closed` of an open connection, without their numbers. */
  readonly #faults = new Set<string>()

  constructor(options: SimConnectOptions = {}) {
    super()
    this.#options = options
    this.#timing = { ...TIMING, ...options.timing }
  }

  start(): void {
    if (!this.#end && !this.#retry) this.#connect()
  }

  stop(): void {
    clearTimeout(this.#retry)
    this.#retry = undefined
    this.#end?.()
  }

  watch(refs: string[]): void {
    this.#refs = refs
    this.#link?.watch(refs)
  }

  execute(action: { ref: string; value?: number; args?: number[] }): void {
    if (!this.#link) throw new BridgeError('TouchDeck is not connected to the simulator.')
    this.#link.execute(action)
  }

  /** A message, the socket or a timer calls the listeners, and an error in one would end the program. It is reported. */
  override emit<E extends keyof BridgeEvents>(event: E, ...payload: BridgeEvents[E]): boolean {
    try {
      return super.emit<keyof BridgeEvents>(event, ...payload)
    } catch (error) {
      this.#onFault(`TouchDeck made a mistake when it handled "${event}"`, error)
      return true
    }
  }

  /** Reports the same fault only once, whatever its numbers are, and nothing after stop(). */
  #onFault(what: string, error: unknown): void {
    if (!this.#end && !this.#retry) return
    try {
      const message = `${what} (${error instanceof Error ? error.message : String(error)}).`
      const fault = message.replace(/\d+/g, '')
      if (this.#faults.has(fault)) return
      this.#faults.add(fault)
      super.emit('problem', { message })
    } catch {
      // The report failed as well, so there is nobody left to tell.
    }
  }

  #connect(): void {
    const connection = new Connection((error) => {
      if (this.#end === end) this.#onFault('TouchDeck could not read a message from the simulator', error)
    })
    let noAnswer = 'Microsoft Flight Simulator is not running on this PC, or it is still starting.'
    /** Without a reason it is stop() that ends the connection, and there is nothing to report. */
    const end = (reason?: string) => {
      if (this.#end !== end) return
      const wasOpen = this.#link !== undefined
      clearTimeout(timeout)
      this.#link?.close()
      this.#link = undefined
      this.#end = undefined
      connection.close()
      if (reason === undefined) return
      if (wasOpen) this.#faults.clear()
      this.#retry = setTimeout(() => this.#connect(), this.#timing.retry)
      this.emit('closed', { wasOpen, reason })
    }
    const lose = () => end(this.#link ? 'The connection to the simulator was lost.' : noAnswer)
    const timeout = setTimeout(lose, this.#timing.attempt)
    this.#end = end
    // The listeners stay for good, because a connection can report an error after its end.
    connection.on('error', lose)
    connection.on('close', lose)
    connection.on('quit', () => end('The simulator was closed.'))
    connection.on('exception', ({ exception }) => {
      if (!this.#link && exception === Fault.VERSION_MISMATCH)
        end('This simulator is too old. TouchDeck needs Microsoft Flight Simulator 2024.')
    })
    connection.once('open', ({ applicationName, applicationVersionMajor }) => {
      // The library cannot be stopped while it looks for a simulator on this PC. It connects even after close().
      if (this.#end !== end) return connection.close()
      clearTimeout(timeout)
      this.#link = new Link(connection, this, this.#timing)
      this.#link.watch(this.#refs)
      this.emit('open', SIMULATORS[`${applicationName} ${applicationVersionMajor}`] ?? applicationName)
    })
    this.emit('connecting')
    if (this.#end !== end) return
    try {
      const { host = '127.0.0.1', port } = this.#options
      const remote = port === undefined ? configuredAddress() : { host, port }
      if (remote)
        noAnswer = `No simulator answers at ${remote.host}:${remote.port}. Check that it is running, that the address is right and that SimConnect.xml on that PC allows the connection.`
      connection.connect(remote && { remote })
    } catch (error) {
      end((error as Error).message)
    }
  }
}

/**
 * The address in SimConnect.cfg, which the library would read as well. But a mistake in the file ends the program
 * there, with a rejected promise that nobody can catch.
 */
function configuredAddress(): { host: string; port: number } | undefined {
  const folders = { 'the folder TouchDeck was started from': process.cwd(), 'your user folder': homedir() }
  for (const [place, folder] of Object.entries(folders)) {
    let text: string
    try {
      text = readFileSync(join(folder, 'SimConnect.cfg'), 'utf8')
    } catch {
      continue
    }
    const section = /^\s*\[SimConnect(?:\.0)?\]([^[]*)/im.exec(text)?.[1] ?? ''
    const host = /^\s*Address[ \t]*=[ \t]*([^\s;]+)/im.exec(section)?.[1]
    const port = Number(/^\s*Port[ \t]*=[ \t]*(\d+)/im.exec(section)?.[1])
    if (host && port > 0 && port < 65536) return { host, port }
    // Without the path, because the tablets show this and the path has the name of the user in it.
    throw new Error(`SimConnect.cfg in ${place} has no usable Address and Port. Correct the file or delete it.`)
  }
}

const notKnown = (ref: string) => `The simulator does not know ${ref}.`
const notListed = (ref: string) => `The simulator does not list ${ref} for this aircraft.`

/**
 * The library reads a message and calls the listeners in one go. An error there would end the program, and the message
 * would stay the next one for good. So the error stops here, and the next message is read.
 */
// @ts-expect-error The types call _handleMessage private.
class Connection extends SimConnectConnection {
  /** Rounds of questions since the last message of any kind. */
  unanswered = 0
  readonly #onFault: (error: unknown) => void

  constructor(onFault: (error: unknown) => void) {
    super('TouchDeck', Protocol.SunRise)
    this.#onFault = onFault
    const socket = this._clientSocket as unknown as { _socket: EventEmitter; _onReadable(): void; _dataBuffer: Buffer }
    socket._socket.removeAllListeners('readable').on('readable', () => {
      try {
        socket._onReadable()
        // The library waits for the rest of this packet, however long that takes.
        const next = socket._dataBuffer
        if (next.length >= 4 && next.readUInt32LE() > TOO_LONG) throw new Error('its length cannot be right')
      } catch (error) {
        // Nothing after a wrong length can be read. It may also come from another program at the address.
        onFault(error)
        this.emit('error', error as Error)
      }
    })
  }

  override _handleMessage(message: unknown): void {
    this.unanswered = 0
    try {
      // @ts-expect-error The same.
      super._handleMessage(message)
    } catch (error) {
      this.#onFault(error)
    }
  }
}

/** Everything that belongs to one open connection. It is thrown away when the connection ends. */
class Link {
  readonly #connection: Connection
  readonly #bridge: SimConnectBridge
  readonly #timing: typeof TIMING
  readonly #timers = new Map<string, NodeJS.Timeout>()
  #isClosed = false

  #round = 0
  #answers: Partial<Detected> = {}
  /** What the last complete round found, unless something has changed since then. */
  #found: string | undefined
  #reported: string | undefined
  /** The reported aircraft is gone or was loaded again. The next report says which. */
  #isOutdated = false
  #isInMenu = false

  /** For requests, definitions and events. No id is used again, so a late answer to an older one is recognised. */
  #lastId = FLIGHT_LOADED
  readonly #calls = new Map<number, Call>()
  readonly #rounds: Call = {}
  /** The watched variables, by the id of their definition and request. */
  readonly #blocks = new Map<number, string[]>()
  /** The definition or event id of everything that was written before. */
  readonly #ids = new Map<string, number>()
  /** Names that the simulator does not know, until another aircraft is loaded. */
  readonly #unknown = new Set<string>()

  /** For requests of the list of input events, 0 without an aircraft. */
  #listId = 0
  /** The input events of this aircraft: "B:" and the name in capital letters, and the simulator's id for it. */
  readonly #hashes = new Map<string, bigint>()
  /** By the id of the questions for their value. */
  readonly #inputs = new Map<number, Input>()

  constructor(connection: Connection, bridge: SimConnectBridge, timing: typeof TIMING) {
    this.#connection = connection
    this.#bridge = bridge
    this.#timing = timing
    connection.on('event', ({ clientEventId, data }) => {
      if (clientEventId === SIM && data === 1) this.#isInMenu = false
      this.#lookAgain()
    })
    connection.on('eventFilename', ({ clientEventId }) => {
      if (clientEventId === AIRCRAFT_LOADED) this.#isInMenu = false
      this.#lookAgain(clientEventId === AIRCRAFT_LOADED)
    })
    connection.on('flowEvent', ({ flowEventID }) => {
      if (flowEventID === FlowEvent.FLIGHT_START) this.#isInMenu = false
      if (flowEventID === FlowEvent.BACK_TO_MAIN_MENU) {
        this.#isInMenu = true
        this.#report(null)
      }
      this.#lookAgain(flowEventID === FlowEvent.FLT_LOADED || flowEventID === FlowEvent.FLIGHT_START)
    })
    connection.on('simObjectData', ({ requestID, defineCount, data }) => {
      if (requestID === this.#round) return this.#onAnswer({ title: data.readString256() })
      const refs = this.#blocks.get(requestID)
      if (!refs) return
      const values: [ref: string | undefined, value: number][] = []
      // Microsoft's pages disagree about what is counted, so the end of the data is an end as well.
      for (let count = 0; count < defineCount && data.remaining() >= 12; count++)
        values.push([refs[data.readInt32()], data.readFloat64()])
      this.#tell(values)
    })
    connection.on('systemState', ({ requestID, dataString }) => {
      if (requestID === this.#round + 1) this.#onAnswer({ path: dataString })
    })
    connection.on('inputEventsList', ({ requestID, inputEventDescriptors }) => {
      if (requestID !== this.#listId) return
      for (const { name, inputEventIdHash, type } of inputEventDescriptors)
        if (type === NUMBER) this.#hashes.set(`B:${name}`.toUpperCase(), inputEventIdHash)
      for (const input of this.#inputs.values()) {
        if (input.hash !== undefined) continue
        input.hash = this.#hashes.get(input.ref.toUpperCase())
        if (input.hash === undefined) continue
        this.#note(input, connection.subscribeInputEvent(input.hash))
        // A subscription starts with the next change.
        this.#ask(input.hash)
      }
    })
    connection.on('getInputEvent', ({ requestID, value }) => {
      const input = this.#inputs.get(requestID)
      if (input) this.#onInput(input, value)
    })
    connection.on('subscribeInputEvent', ({ inputEventIdHash, value }) => {
      for (const input of this.#inputs.values()) if (input.hash === inputEventIdHash) this.#onInput(input, value)
    })
    connection.on('exception', ({ exception, exceptionName, sendId }) => {
      const call = this.#calls.get(sendId)
      if (!call || call.isReported) return
      call.isReported = true
      const { ref } = call
      if (!ref) this.#warn(`The simulator does not report the state of the aircraft (${exceptionName}).`)
      else if (exception === Fault.NAME_UNRECOGNIZED) {
        this.#ids.delete(ref)
        this.#unknown.add(ref)
        this.#warn(notKnown(ref), ref)
      } else this.#warn(`The simulator refused ${ref} (${exceptionName}).`, ref)
    })
    connection.subscribeToSystemEvent(SIM, 'Sim')
    connection.subscribeToSystemEvent(AIRCRAFT_LOADED, 'AircraftLoaded')
    connection.subscribeToSystemEvent(FLIGHT_LOADED, 'FlightLoaded')
    connection.subscribeToFlowEvent()
    connection.addToDataDefinition(TITLE, 'TITLE', null, Type.STRING256)
    this.#lookAgain()
  }

  close(): void {
    this.#isClosed = true
    for (const timer of this.#timers.values()) clearTimeout(timer)
  }

  watch(refs: string[]): void {
    for (const id of this.#blocks.keys()) {
      this.#connection.requestDataOnSimObject(id, id, USER_AIRCRAFT, Period.NEVER)
      this.#connection.clearDataDefinition(id)
    }
    this.#blocks.clear()
    // First, so that input events can be written as soon as the first values are there.
    this.#watchInputs(refs.filter((ref) => ref.startsWith('B:')))
    const variables = refs.filter((ref) => !ref.startsWith('B:'))
    for (let start = 0; start < variables.length; start += BLOCK) {
      const id = ++this.#lastId
      const block = variables.slice(start, start + BLOCK)
      this.#blocks.set(id, block)
      for (const [index, ref] of block.entries()) this.#define(id, { ref }, index)
      // The simulator goes on drawing pictures while it is paused, so this period goes on as well.
      this.#note({}, this.#connection.requestDataOnSimObject(id, id, USER_AIRCRAFT, Period.VISUAL_FRAME, CHANGES))
    }
  }

  execute({ ref, value = 0, args = [value] }: { ref: string; value?: number; args?: number[] }): void {
    // It is meant for the reported aircraft, and the next one may use the same name for something else.
    if (this.#isOutdated && this.#listId) throw new BridgeError('The aircraft is still loading. Try again in a moment.')
    if (this.#unknown.has(ref)) throw new BridgeError(notKnown(ref))
    const call = { ref }
    if (ref.startsWith('B:')) {
      const hash = this.#hashes.get(ref.toUpperCase())
      if (hash === undefined) {
        if (this.#listId) this.#connection.enumerateInputEvents(this.#listId)
        throw new BridgeError(`${notListed(ref)} If it is still loading, try again in a moment.`)
      }
      this.#note(call, this.#connection.setInputEvent(hash, value))
      // The simulator does not tell a client about its own changes. Asked twice, for a switch that takes its time.
      for (const times of [1, 10]) this.#after(`${ref} ${times}`, times * this.#timing.readBack, () => this.#ask(hash))
      return
    }
    const isEvent = ref.startsWith('K:')
    let id = this.#ids.get(ref)
    if (id === undefined) {
      id = ++this.#lastId
      this.#ids.set(ref, id)
      if (isEvent) this.#note(call, this.#connection.mapClientEventToSimEvent(id, ref.slice(2)))
      else this.#define(id, call)
    }
    if (isEvent) {
      // The library takes whole numbers from 0 to 2^32 - 1. The simulator reads the upper half as negative.
      const [a = 0, b = 0, c = 0, d = 0, e = 0] = args.map((number) => Math.round(number) >>> 0)
      const { EVENT_FLAG_GROUPID_IS_PRIORITY: flag } = EventFlag
      this.#note(call, this.#connection.transmitClientEventEx(USER_AIRCRAFT, id, HIGHEST_PRIORITY, flag, a, b, c, d, e))
    } else {
      const buffer = new RawBuffer(8)
      buffer.writeFloat64(value)
      this.#note(call, this.#connection.setDataOnSimObject(id, USER_AIRCRAFT, { buffer, arrayCount: 0, tagged: false }))
    }
  }

  #watchInputs(refs: string[]): void {
    if (this.#inputs.size) this.#connection.unsubscribeInputEvent(0n) // all
    this.#inputs.clear()
    for (const ref of refs) this.#inputs.set(++this.#lastId, { ref })
    this.#list()
  }

  /** The list may grow while the aircraft loads, so it is read a few times, and as long as something is missing. */
  #list(attempt = 1): void {
    const missing = [...this.#inputs.values()].filter(({ hash }) => hash === undefined)
    const isLate = attempt > LIST_ATTEMPTS
    if (!this.#listId || (isLate && !missing.length)) return
    // Not noted: an aircraft without input events answers with an exception.
    this.#connection.enumerateInputEvents(this.#listId)
    this.#after('list', isLate ? this.#timing.check : this.#timing.list, () => this.#list(attempt + 1))
    if (attempt === LIST_ATTEMPTS + 1) for (const { ref } of missing) this.#warn(notListed(ref), ref)
  }

  #ask(hash: bigint): void {
    for (const [id, input] of this.#inputs)
      if (input.hash === hash) this.#note(input, this.#connection.getInputEvent(id, hash))
  }

  #onInput(input: Input, value: unknown): void {
    if (value === input.value) return
    input.value = value
    this.#tell([[input.ref, value]])
  }

  #define(id: number, call: Call & { ref: string }, index = 0): void {
    const [name = '', unit = 'number'] = call.ref.replace(/^A:/, '').split(',')
    this.#note(call, this.#connection.addToDataDefinition(id, name, unit, Type.FLOAT64, 0, index))
  }

  #note(call: Call, sendId: number): void {
    this.#calls.set(sendId, call)
    const [oldest = 0] = this.#calls.keys()
    if (this.#calls.size > HISTORY) this.#calls.delete(oldest)
  }

  #warn(message: string, ref?: string): void {
    if (!this.#isClosed) this.#bridge.emit('problem', { message, ...(ref && { ref }) })
  }

  #tell(entries: [ref: string | undefined, value: unknown][]): void {
    const values: Record<string, number> = {}
    for (const [ref, value] of entries) {
      if (ref === undefined || typeof value !== 'number' || !Number.isFinite(value)) continue
      // For a truth value only 0 is certain: true may be 1 or -1.
      values[ref] = value && /,\s*bool(ean)?$/i.test(ref) ? 1 : value
    }
    if (!this.#isClosed && Object.keys(values).length) this.#bridge.emit('values', values)
  }

  /** One timer per name: a new one replaces the last one. */
  #after(name: string, ms: number, run: () => void): void {
    clearTimeout(this.#timers.get(name))
    if (!this.#isClosed) this.#timers.set(name, setTimeout(run, ms))
  }

  /** Something may have changed, so two more rounds have to agree. */
  #lookAgain(isOutdated = false): void {
    this.#isOutdated ||= isOutdated
    this.#found = undefined
    this.#after('look', this.#timing.settle, () => this.#look())
  }

  #look(): void {
    // A simulator that hangs, or a network that swallows everything, leaves the connection open. Rounds are counted and
    // not the time, because a computer that was asleep has asked nothing.
    if (this.#connection.unanswered++ * this.#timing.check >= this.#timing.silence) {
      this.#connection.emit('close')
      return
    }
    this.#round = (this.#round + 2) % ROUND_IDS
    this.#answers = {}
    this.#note(this.#rounds, this.#connection.requestDataOnSimObject(this.#round, TITLE, USER_AIRCRAFT, Period.ONCE))
    this.#note(this.#rounds, this.#connection.requestSystemState(this.#round + 1, 'AircraftLoaded'))
    // Not every input event announces its changes. Not noted: a refusal only says that the aircraft is about to go.
    for (const [id, { hash }] of this.#inputs) if (hash !== undefined) this.#connection.getInputEvent(id, hash)
    this.#after('look', this.#timing.check, () => this.#look())
  }

  #onAnswer(answer: Partial<Detected>): void {
    const { title, path } = Object.assign(this.#answers, answer)
    if (title === undefined || path === undefined) return
    const aircraft = title && path && !this.#isInMenu ? { title, path } : null
    const found = JSON.stringify(aircraft)
    if (found === this.#found) {
      this.#report(aircraft)
      return
    }
    this.#found = found
    this.#isOutdated ||= found !== this.#reported
    this.#after('look', this.#timing.settle, () => this.#look())
  }

  #report(aircraft: Detected | null): void {
    const reported = JSON.stringify(aircraft)
    if (this.#isClosed || (reported === this.#reported && !(aircraft && this.#isOutdated))) return
    this.#reported = reported
    this.#isOutdated = false
    this.#unknown.clear()
    this.#hashes.clear()
    this.#listId = aircraft ? ++this.#lastId : 0
    this.#watchInputs([...this.#inputs.values()].map(({ ref }) => ref))
    this.#bridge.emit('aircraft', aircraft)
  }
}
