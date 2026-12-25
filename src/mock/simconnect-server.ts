/**
 * A stand-in for Microsoft Flight Simulator 2024: it speaks the SimConnect network protocol for the calls TouchDeck
 * uses, so that the real client library can be run without a simulator. It knows variables and events, never controls.
 *
 * Where it is simpler than the simulator:
 * - A variable has one number per name and index. The unit of an A: variable is neither checked nor converted.
 * - An A: variable exists once set() has named it, and stays known when the aircraft changes. Any other name is
 *   NAME_UNRECOGNIZED. Every L: variable exists and reads 0 until something writes it. Every K: name is accepted.
 * - TITLE is the only text, and no client can write it.
 * - The simulator is never paused, and the user's aircraft is the only object.
 * - An input event takes and returns one FLOAT64. Subscriptions to input events end when the aircraft changes.
 * - Calls, options, system events and system states that are missing here are answered with an exception.
 */
import { EventEmitter, once } from 'node:events'
import { type AddressInfo, createServer, type Socket } from 'node:net'
import {
  DataRequestFlag,
  DataSetFlag,
  SimConnectException as Fault,
  FlowEvent,
  SimConnectPeriod as Period,
  RecvID,
  SimConnectDataType as Type,
} from 'node-simconnect'

export interface LoadedAircraft {
  title: string
  path: string
  /** Names without "B:". */
  inputEvents: string[]
}

/** A variable that a client wrote, or an event it sent. Spelled as the client did, B: names as in `inputEvents`. */
export interface SimWrite {
  ref: string
  value: number
}

const PROTOCOL = 6
const OPEN = 0x01
/** What MSFS 2024 1.8 announces: application 12.2.282174.999, SimConnect 12.2.0.0, two reserved fields. */
const VERSIONS = [12, 2, 282174, 999, 12, 2, 0, 0, 0, 0]
const USER_AIRCRAFT = 0
/** Stands for "no datum id", "no event group" and "no parameter to blame". */
const UNUSED = 0xffffffff
const MAX_PACKET = 65536
const MAX_ENTRIES = 1000
const MAX_PATH = 260
const FRAME_MS = 16
const LIST_PAGE = 500
const INPUT_EVENT_DOUBLE = 0
const TITLE = 'A:TITLE'
const FLIGHT = 'flights\\mock\\flight.FLT'
const MENU_FLIGHT = 'flights\\mock\\menu.FLT'
const SYSTEM_EVENTS = new Set(['AIRCRAFTLOADED', 'FLIGHTLOADED', 'SIM'])

/** An exception code, and the parameter to blame: counted from 1, without the connection handle. */
type Problem = [code: number, parameter?: number]

interface Call {
  /** Bytes of the whole packet, or the fewest when data of any length follows. */
  size: number
  hasData?: true
  run(client: Client, packet: Buffer): Problem | undefined
}

interface Format {
  size: number
  pack(value: number | string): Buffer
  /** Missing for text. */
  read?(data: Buffer, at: number): number
}

interface Datum {
  id: number
  ref: string
  key: string
  epsilon: number
  format: Format
}

interface Request {
  id: number
  definitionId: number
  definition: Datum[]
  flags: number
  periodMs: number
  sent: Map<Datum, Buffer>
  timer?: NodeJS.Timeout | undefined
}

interface Client {
  socket: Socket
  open: boolean
  definitions: Map<number, Datum[]>
  requests: Map<number, Request>
  /** Simulator events ("K:NAME") and system events ("SIM") share one range of ids. */
  events: Map<number, string>
  flowEvents: boolean
  /** Subscribed input events, with the value that the client knows. */
  inputEvents: Map<bigint, number>
  timer?: NodeJS.Timeout | undefined
}

function field(size: number, fill: (buffer: Buffer) => void): Buffer {
  const buffer = Buffer.alloc(size)
  fill(buffer)
  return buffer
}
const u32 = (value: number) => field(4, (buffer) => buffer.writeUInt32LE(value >>> 0))
const u64 = (value: bigint) => field(8, (buffer) => buffer.writeBigUInt64LE(BigInt.asUintN(64, value)))
const f64 = (value: number) => field(8, (buffer) => buffer.writeDoubleLE(value))
/** Always ends with a zero byte. */
const text = (value: string, size: number) => field(size, (buffer) => buffer.write(value.slice(0, size - 1), 'latin1'))

const textAt = (packet: Buffer, at: number) => packet.toString('latin1', at, at + 256).split('\0')[0] ?? ''

const FORMATS = new Map<number, Format>([
  [Type.INT32, { size: 4, pack: (value) => u32(Number(value)), read: (data, at) => data.readInt32LE(at) }],
  [Type.FLOAT64, { size: 8, pack: (value) => f64(Number(value)), read: (data, at) => data.readDoubleLE(at) }],
  [Type.STRING256, { size: 256, pack: (value) => text(String(value), 256) }],
])

/** The key a variable is stored under: names are case-insensitive, and an A: variable is stored without its unit. */
export const keyOf = (ref: string) =>
  ref
    .replace(/^(A:[^,]*),.*$/i, '$1')
    .trim()
    .toUpperCase()

/** The simulator's own hash of an input event: CRC-64/ECMA-182 of the lower-case name. */
function hashOf(name: string): bigint {
  let crc = 0n
  for (const byte of Buffer.from(name.toLowerCase(), 'latin1')) {
    crc ^= BigInt(byte) << 56n
    for (let bit = 0; bit < 8; bit++) crc = BigInt.asUintN(64, crc << 1n) ^ (crc >> 63n ? 0x42f0e1eba9ea3693n : 0n)
  }
  return crc
}

/** Plain numbers go out as unsigned 32-bit fields. */
function send({ socket }: Client, id: number, ...fields: (number | Buffer)[]): void {
  const body = Buffer.concat(fields.map((value) => (typeof value === 'number' ? u32(value) : value)))
  socket.write(Buffer.concat([u32(12 + body.length), u32(PROTOCOL), u32(id), body]))
}

const isNews = ({ epsilon, format: { read } }: Datum, last: Buffer | undefined, now: Buffer) =>
  !last || (read ? Math.abs(read(now, 0) - read(last, 0)) > epsilon : !now.equals(last))

/**
 * An event that was sent with several numbers has all of them in `numbers`, and the first one in `value`. `before` is
 * what a variable read until this write.
 */
export class SimConnectServer extends EventEmitter<{ write: [write: SimWrite, numbers?: number[], before?: number] }> {
  readonly #name: string
  readonly #server = createServer({ noDelay: true }, (socket) => this.#accept(socket))
  readonly #clients = new Set<Client>()
  readonly #values = new Map<string, number>()
  readonly #knownVariables = new Set<string>()
  #aircraft: LoadedAircraft | null = null
  #inputEvents = new Map<bigint, string>()

  readonly #calls = new Map<number, Call>([
    [OPEN, { size: 296, run: (client) => this.#open(client) }],
    [0x04, { size: 276, run: (client, packet) => this.#mapEvent(client, packet) }],
    [0x05, { size: 36, run: (client, packet) => this.#transmitEvent(client, packet, [24]) }],
    [0x0c, { size: 544, run: (client, packet) => this.#addToDefinition(client, packet) }],
    [0x0d, { size: 20, run: (client, packet) => this.#clearDefinition(client, packet) }],
    [0x0e, { size: 48, run: (client, packet) => this.#requestData(client, packet) }],
    [0x10, { size: 36, hasData: true, run: (client, packet) => this.#setData(client, packet) }],
    [0x17, { size: 276, run: (client, packet) => this.#subscribeSystemEvent(client, packet) }],
    [0x35, { size: 276, run: (client, packet) => this.#requestSystemState(client, packet) }],
    [0x44, { size: 52, run: (client, packet) => this.#transmitEvent(client, packet, [32, 36, 40, 44, 48]) }],
    [0x4f, { size: 20, run: (client, packet) => this.#listInputEvents(client, packet) }],
    [0x50, { size: 28, run: (client, packet) => this.#getInputEvent(client, packet) }],
    [0x51, { size: 28, hasData: true, run: (client, packet) => this.#setInputEvent(client, packet) }],
    [0x52, { size: 24, run: (client, packet) => this.#subscribeInputEvent(client, packet) }],
    [0x53, { size: 24, run: (client, packet) => this.#unsubscribeInputEvent(client, packet) }],
    [0x54, { size: 24, run: (client, packet) => this.#describeInputEvent(client, packet) }],
    [0x5c, { size: 16, run: (client) => this.#subscribeFlowEvents(client) }],
  ])

  constructor(applicationName: string) {
    super()
    this.#name = applicationName
  }

  async listen(port = 0): Promise<number> {
    this.#server.listen(port, '127.0.0.1')
    await once(this.#server, 'listening')
    return (this.#server.address() as AddressInfo).port
  }

  get(ref: string): number {
    return this.#values.get(keyOf(ref)) ?? 0
  }

  /** A change made in the cockpit: subscribed clients are told, and no 'write' event follows. */
  set(ref: string, value: number): void {
    if (!Number.isFinite(value)) throw new RangeError(`${ref} cannot be ${value}`)
    const key = keyOf(ref)
    this.#knownVariables.add(key)
    this.#values.set(key, value)
    this.#tellChanges()
  }

  /** Loads an aircraft, or unloads it with null. Every variable reads 0 afterwards. */
  setAircraft(aircraft: LoadedAircraft | null): void {
    const previous = this.#aircraft
    this.#aircraft = aircraft
    this.#values.clear()
    this.#inputEvents = new Map(aircraft?.inputEvents.map((name) => [hashOf(name), name]))
    for (const client of this.#clients) client.inputEvents.clear()
    if (previous) this.#tellSystemEvent('SIM', 0)
    if (aircraft) {
      this.#tellFlowEvent(FlowEvent.FLT_LOADED, FLIGHT)
      this.#tellSystemEvent('FLIGHTLOADED', FLIGHT)
      this.#tellSystemEvent('AIRCRAFTLOADED', aircraft.path)
      this.#tellSystemEvent('SIM', 1)
      this.#tellFlowEvent(FlowEvent.FLIGHT_START)
    } else if (previous) {
      this.#tellFlowEvent(FlowEvent.FLIGHT_END)
      this.#tellFlowEvent(FlowEvent.BACK_TO_MAIN_MENU)
      this.#tellSystemEvent('FLIGHTLOADED', MENU_FLIGHT)
    }
    this.#tellChanges()
  }

  /** Cuts every connection the way a crash would: no goodbye. */
  dropClients(): void {
    for (const client of this.#clients) {
      this.#forget(client)
      client.socket.resetAndDestroy()
    }
  }

  async close(): Promise<void> {
    const closed = new Promise<void>((resolve) => this.#server.close(() => resolve()))
    for (const client of this.#clients) {
      this.#forget(client)
      // A client that has stopped reading would never take the goodbye, and closing would wait for it.
      if (client.socket.writableLength > 0) client.socket.destroy()
      else {
        send(client, RecvID.ID_QUIT)
        client.socket.destroySoon()
      }
    }
    await closed
  }

  #accept(socket: Socket): void {
    const client: Client = {
      socket,
      open: false,
      definitions: new Map(),
      requests: new Map(),
      events: new Map(),
      flowEvents: false,
      inputEvents: new Map(),
    }
    let received = Buffer.alloc(0)
    this.#clients.add(client)
    // 'close' follows every error, and there is nobody to report it to.
    socket.on('error', () => {})
    socket.on('close', () => this.#forget(client))
    socket.on('data', (chunk) => {
      received = Buffer.concat([received, chunk])
      // Handling a packet can end this connection, also through a 'write' listener.
      while (this.#clients.has(client) && received.length >= 4) {
        const size = received.readUInt32LE(0)
        if (size < 16 || size > MAX_PACKET) {
          this.#cut(client)
          return
        }
        if (received.length < size) return
        const packet = received.subarray(0, size)
        received = received.subarray(size)
        this.#handle(client, packet)
      }
    })
  }

  #cut(client: Client): void {
    this.#forget(client)
    client.socket.destroy()
  }

  #forget(client: Client): void {
    this.#clients.delete(client)
    clearTimeout(client.timer)
    for (const request of client.requests.values()) clearTimeout(request.timer)
  }

  #handle(client: Client, packet: Buffer): void {
    const number = packet.readUInt32LE(8) - 0xf0000000
    const call = this.#calls.get(number)
    const hasWrongSize = call && (call.hasData ? packet.length < call.size : packet.length !== call.size)
    if (number < 0 || hasWrongSize) {
      this.#cut(client)
      return
    }
    let problem: Problem | undefined = [Fault.UNOPENED]
    if (client.open || number === OPEN) problem = call ? call.run(client, packet) : [Fault.ERROR]
    if (problem) send(client, RecvID.ID_EXCEPTION, problem[0], packet.readUInt32LE(12), problem[1] ?? UNUSED)
  }

  #open(client: Client): undefined {
    client.open = true
    send(client, RecvID.ID_OPEN, text(this.#name, 256), ...VERSIONS)
  }

  // Variables

  #valueOf(key: string): number | string {
    return key === TITLE ? (this.#aircraft?.title ?? '') : (this.#values.get(key) ?? 0)
  }

  #write(ref: string, value: number): void {
    const before = this.get(ref)
    this.#values.set(keyOf(ref), value)
    this.#tellChanges()
    this.emit('write', { ref, value }, undefined, before)
  }

  #addToDefinition(client: Client, packet: Buffer): Problem | undefined {
    const definitionId = packet.readUInt32LE(16)
    const definition = client.definitions.get(definitionId) ?? []
    const name = textAt(packet, 20)
    const isLocal = /^L:./i.test(name)
    const key = (isLocal ? name : `A:${name}`).trim().toUpperCase()
    const format = FORMATS.get(packet.readUInt32LE(532))
    const id = packet.readUInt32LE(540)
    if (definition.length >= MAX_ENTRIES) return [Fault.ERROR, 1]
    if (!isLocal && key !== TITLE && !this.#knownVariables.has(key)) return [Fault.NAME_UNRECOGNIZED, 2]
    if (!format || (key === TITLE) === (format.read !== undefined)) return [Fault.INVALID_DATA_TYPE, 4]
    if (id !== UNUSED && definition.some((datum) => datum.id === id)) return [Fault.DUPLICATE_ID, 6]
    const ref = isLocal ? name : `A:${name},${textAt(packet, 276)}`
    definition.push({ id, ref, key, epsilon: packet.readFloatLE(536), format })
    client.definitions.set(definitionId, definition)
    this.#tellChanges()
  }

  #clearDefinition(client: Client, packet: Buffer): Problem | undefined {
    const id = packet.readUInt32LE(16)
    if (!client.definitions.delete(id)) return [Fault.UNRECOGNIZED_ID, 1]
    for (const request of client.requests.values()) if (request.definitionId === id) this.#stop(client, request)
  }

  #requestData(client: Client, packet: Buffer): Problem | undefined {
    const id = packet.readUInt32LE(16)
    const definitionId = packet.readUInt32LE(20)
    const definition = client.definitions.get(definitionId)
    const period = packet.readUInt32LE(28)
    if (!definition) return [Fault.UNRECOGNIZED_ID, 2]
    if (packet.readUInt32LE(24) !== USER_AIRCRAFT) return [Fault.UNRECOGNIZED_ID, 3]
    if (period > Period.SECOND) return [Fault.ERROR, 4]
    // Answers that begin later, leave periods out or end by themselves.
    if (packet.subarray(36).some((byte) => byte !== 0)) return [Fault.ERROR, 6]
    const request: Request = {
      id,
      definitionId,
      definition,
      flags: packet.readUInt32LE(32),
      periodMs: period === Period.SECOND ? 1000 : FRAME_MS,
      sent: new Map(),
    }
    if (period === Period.ONCE) {
      this.#sendData(client, request)
      return
    }
    const running = client.requests.get(id)
    if (running) this.#stop(client, running)
    if (period === Period.NEVER) return
    client.requests.set(id, request)
    this.#answer(client, request)
  }

  #stop(client: Client, request: Request): void {
    clearTimeout(request.timer)
    client.requests.delete(request.id)
  }

  #schedule(client: Client, request: Request): void {
    request.timer ??= setTimeout(() => {
      request.timer = undefined
      this.#answer(client, request)
    }, request.periodMs)
  }

  #answer(client: Client, request: Request): void {
    this.#sendData(client, request)
    if (!(request.flags & DataRequestFlag.DATA_REQUEST_FLAG_CHANGED)) this.#schedule(client, request)
  }

  #sendData(client: Client, { id, definitionId, definition, flags, sent }: Request): void {
    const isTagged = (flags & DataRequestFlag.DATA_REQUEST_FLAG_TAGGED) !== 0
    let items = definition.map((datum) => ({ datum, value: datum.format.pack(this.#valueOf(datum.key)) }))
    if (flags & DataRequestFlag.DATA_REQUEST_FLAG_CHANGED) {
      const news = items.filter(({ datum, value }) => isNews(datum, sent.get(datum), value))
      if (news.length === 0) return
      if (isTagged) items = news
    }
    for (const { datum, value } of items) sent.set(datum, value)
    const data = items.flatMap(({ datum, value }) => (isTagged ? [u32(datum.id), value] : [value]))
    // The object is number 1 of 1.
    send(client, RecvID.ID_SIMOBJECT_DATA, id, USER_AIRCRAFT, definitionId, flags, 1, 1, items.length, ...data)
  }

  #setData(client: Client, packet: Buffer): Problem | undefined {
    const definition = client.definitions.get(packet.readUInt32LE(16))
    const isTagged = (packet.readUInt32LE(24) & DataSetFlag.TAGGED) !== 0
    const count = Math.max(1, packet.readUInt32LE(28))
    const data = packet.subarray(36)
    if (!definition) return [Fault.UNRECOGNIZED_ID, 1]
    if (packet.readUInt32LE(20) !== USER_AIRCRAFT) return [Fault.UNRECOGNIZED_ID, 2]
    if (count * packet.readUInt32LE(32) !== data.length) return [Fault.SIZE_MISMATCH, 5]
    // Everything is read before anything is written, so that a bad packet changes nothing.
    const writes: [ref: string, value: number][] = []
    for (let at = 0; at < data.length; ) {
      let datum = definition[writes.length % definition.length]
      if (isTagged) {
        if (at + 4 > data.length) return [Fault.SIZE_MISMATCH, 5]
        const id = data.readUInt32LE(at)
        datum = definition.find((entry) => entry.id === id)
        at += 4
      }
      if (!datum) return [Fault.DATUM_ID, 6]
      const { size, read } = datum.format
      if (!read) return [Fault.DATA_ERROR, 6]
      if (at + size > data.length) return [Fault.SIZE_MISMATCH, 5]
      const value = read(data, at)
      if (!Number.isFinite(value)) return [Fault.DATA_ERROR, 6]
      writes.push([datum.ref, value])
      at += size
    }
    if (!isTagged && writes.length !== definition.length * count) return [Fault.SIZE_MISMATCH, 5]
    for (const [ref, value] of writes) this.#write(ref, value)
  }

  /** Several changes in a row become one message per request, about a frame later. */
  #tellChanges(): void {
    for (const client of this.#clients) {
      // A request that is answered every period has its timer running already.
      for (const request of client.requests.values()) this.#schedule(client, request)
      if (client.inputEvents.size > 0) client.timer ??= setTimeout(() => this.#tellInputEvents(client), FRAME_MS)
    }
  }

  // Simulator events

  #mapEvent(client: Client, packet: Buffer): Problem | undefined {
    const id = packet.readUInt32LE(16)
    const name = textAt(packet, 20)
    if (client.events.has(id)) return [Fault.EVENT_ID_DUPLICATE, 1]
    if (name === '') return [Fault.ERROR, 2]
    client.events.set(id, `K:${name}`)
  }

  #transmitEvent(client: Client, packet: Buffer, numbersAt: number[]): Problem | undefined {
    const ref = client.events.get(packet.readUInt32LE(20))
    if (packet.readUInt32LE(16) !== USER_AIRCRAFT) return [Fault.UNRECOGNIZED_ID, 1]
    if (!ref?.startsWith('K:')) return [Fault.UNRECOGNIZED_ID, 2]
    const numbers = numbersAt.map((at) => packet.readInt32LE(at))
    this.emit('write', { ref, value: numbers[0] ?? 0 }, numbers)
  }

  // System state

  #subscribeSystemEvent(client: Client, packet: Buffer): Problem | undefined {
    const id = packet.readUInt32LE(16)
    const name = textAt(packet, 20).toUpperCase()
    if (client.events.has(id)) return [Fault.EVENT_ID_DUPLICATE, 1]
    if (!SYSTEM_EVENTS.has(name)) return [Fault.NAME_UNRECOGNIZED, 2]
    client.events.set(id, name)
    // This one reports its current state at once.
    if (name === 'SIM') send(client, RecvID.ID_EVENT, UNUSED, id, this.#aircraft ? 1 : 0)
  }

  #tellSystemEvent(name: string, value: number | string): void {
    for (const client of this.#clients) {
      for (const [id, subscribed] of client.events) {
        if (subscribed !== name) continue
        if (typeof value === 'number') send(client, RecvID.ID_EVENT, UNUSED, id, value)
        else send(client, RecvID.ID_EVENT_FILENAME, UNUSED, id, 0, text(value, MAX_PATH), 0)
      }
    }
  }

  #subscribeFlowEvents(client: Client): undefined {
    client.flowEvents = true
  }

  #tellFlowEvent(event: number, flight = ''): void {
    for (const client of this.#clients) {
      if (client.flowEvents) send(client, RecvID.ID_FLOW_EVENT, event, text(flight, 256))
    }
  }

  #requestSystemState(client: Client, packet: Buffer): Problem | undefined {
    const name = textAt(packet, 20).toUpperCase()
    if (name !== 'AIRCRAFTLOADED' && name !== 'SIM') return [Fault.NAME_UNRECOGNIZED, 2]
    const [integer, path] = name === 'SIM' ? [this.#aircraft ? 1 : 0, ''] : [0, this.#aircraft?.path ?? '']
    send(client, RecvID.ID_SYSTEM_STATE, packet.readUInt32LE(16), integer, 0, text(path, MAX_PATH))
  }

  // Input events

  #listInputEvents(client: Client, packet: Buffer): Problem | undefined {
    const events = [...this.#inputEvents]
    const pages = Math.ceil(events.length / LIST_PAGE)
    // MSFS 2024 has no empty list: an aircraft without input events gives this unspecific exception.
    if (pages === 0) return [Fault.ERROR]
    for (let page = 0; page < pages; page++) {
      const part = events.slice(page * LIST_PAGE, (page + 1) * LIST_PAGE)
      const items = part.flatMap(([hash, name]) => [text(name, 64), u64(hash), u32(INPUT_EVENT_DOUBLE)])
      send(client, RecvID.ID_ENUMERATE_INPUT_EVENTS, packet.readUInt32LE(16), part.length, page, pages, ...items)
    }
  }

  #getInputEvent(client: Client, packet: Buffer): Problem | undefined {
    const name = this.#inputEvents.get(packet.readBigUInt64LE(20))
    if (name === undefined) return [Fault.GET_INPUT_EVENT_FAILED, 2]
    const value = f64(this.get(`B:${name}`))
    send(client, RecvID.ID_GET_INPUT_EVENT, packet.readUInt32LE(16), INPUT_EVENT_DOUBLE, value)
  }

  #setInputEvent(client: Client, packet: Buffer): Problem | undefined {
    const hash = packet.readBigUInt64LE(16)
    const name = this.#inputEvents.get(hash)
    if (name === undefined) return [Fault.SET_INPUT_EVENT_FAILED, 1]
    if (packet.readUInt32LE(24) !== 8 || packet.length !== 36) return [Fault.SIZE_MISMATCH, 2]
    const value = packet.readDoubleLE(28)
    if (!Number.isFinite(value)) return [Fault.DATA_ERROR, 3]
    // MSFS 2024 does not tell a client about its own change.
    if (client.inputEvents.has(hash)) client.inputEvents.set(hash, value)
    this.#write(`B:${name}`, value)
  }

  #subscribeInputEvent(client: Client, packet: Buffer): Problem | undefined {
    const wanted = packet.readBigUInt64LE(16)
    for (const hash of wanted === 0n ? this.#inputEvents.keys() : [wanted]) {
      const name = this.#inputEvents.get(hash)
      if (name === undefined) return [Fault.GET_INPUT_EVENT_FAILED, 1]
      client.inputEvents.set(hash, this.get(`B:${name}`))
    }
  }

  #unsubscribeInputEvent(client: Client, packet: Buffer): undefined {
    const hash = packet.readBigUInt64LE(16)
    if (hash === 0n) client.inputEvents.clear()
    else client.inputEvents.delete(hash)
  }

  #tellInputEvents(client: Client): void {
    client.timer = undefined
    for (const [hash, known] of client.inputEvents) {
      const value = this.get(`B:${this.#inputEvents.get(hash)}`)
      if (value === known) continue
      client.inputEvents.set(hash, value)
      send(client, RecvID.ID_SUBSCRIBE_INPUT_EVENT, u64(hash), INPUT_EVENT_DOUBLE, f64(value))
    }
  }

  #describeInputEvent(client: Client, packet: Buffer): Problem | undefined {
    const hash = packet.readBigUInt64LE(16)
    if (!this.#inputEvents.has(hash)) return [Fault.GET_INPUT_EVENT_FAILED, 1]
    send(client, RecvID.ID_ENUMERATE_INPUT_EVENT_PARAMS, u64(hash), text(';FLOAT64', MAX_PATH))
  }
}
