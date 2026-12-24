import assert from 'node:assert/strict'
import { once } from 'node:events'
import { connect as connectTcp, Server } from 'node:net'
import { type TestContext, test } from 'node:test'
import {
  DataRequestFlag,
  SimConnectException as Fault,
  FlowEvent,
  open,
  SimConnectPeriod as Period,
  Protocol,
  RawBuffer,
  type RecvEnumerateInputEvents,
  type RecvSimObjectData,
  type SimConnectConnection,
  type SimConnectPacketBuilder,
  SimConnectDataType as Type,
} from 'node-simconnect'
import { type LoadedAircraft, SimConnectServer, type SimWrite } from '../../src/mock/simconnect-server.ts'

const DEMO: LoadedAircraft = {
  title: 'TouchDeck Demo',
  path: 'SimObjects\\Airplanes\\demo\\aircraft.cfg',
  inputEvents: ['AIRLINER_LS', 'LANDING_GEAR_ParkingBrake'],
}
const FLIGHT = 'flights\\mock\\flight.FLT'
const MENU_FLIGHT = 'flights\\mock\\menu.FLT'
// Hashes that users of MSFS 2024 have published.
const AIRLINER_LS = 8261449209337827810n
const PARKING_BRAKE = 8822175623453154861n
const USER = 0
const UNUSED = 0xffffffff
const CHANGED = DataRequestFlag.DATA_REQUEST_FLAG_CHANGED
const TAGGED = DataRequestFlag.DATA_REQUEST_FLAG_TAGGED
const FRAME_MS = 16
const FENCE = 999
const LIMIT = { timeout: 10_000 }

async function setup(t: TestContext, aircraft: LoadedAircraft | null = DEMO) {
  const server = new SimConnectServer('TouchDeck mock')
  const writes: SimWrite[] = []
  server.on('write', (write) => writes.push(write))
  if (aircraft) server.setAircraft(aircraft)
  const port = await server.listen()
  t.after(() => server.close())
  return { server, port, writes }
}

/** FLOAT64 values, each after its datum id when the message is tagged. */
function readNumbers({ data, flags }: RecvSimObjectData): string {
  const values: string[] = []
  while (data.remaining() > 0) values.push((flags & TAGGED ? `${data.readInt32()}=` : '') + data.readFloat64())
  return values.join(' ')
}

const exceptionLine = (code: Fault, sendId: number, parameter: number) =>
  `exception ${Fault[code]}, packet ${sendId}, parameter ${parameter}`

/** Connects the real client library and logs what it receives, one line per message. */
async function connect(port: number, read = readNumbers) {
  const { recvOpen, handle } = await open('TouchDeck test', Protocol.SunRise, { remote: { host: '127.0.0.1', port } })
  const log: string[] = []
  let passFence = () => {}
  handle.on('exception', ({ exception, sendId, index }) => log.push(exceptionLine(exception, sendId, index >>> 0)))
  handle.on('error', (error: NodeJS.ErrnoException) => log.push(`error ${error.code}`))
  handle.on('quit', () => log.push('quit'))
  handle.on('event', ({ clientEventId, data }) => log.push(`event ${clientEventId}: ${data}`))
  handle.on('eventFilename', ({ clientEventId, fileName }) => log.push(`event ${clientEventId}: ${fileName}`))
  handle.on('flowEvent', ({ flowEventID, fltPath }) => log.push(`flow ${FlowEvent[flowEventID]}: ${fltPath}`))
  handle.on('simObjectData', (message) => log.push(`data ${message.requestID}: ${read(message)}`))
  handle.on('systemState', ({ requestID, dataInteger, dataString }) => {
    if (requestID === FENCE) passFence()
    else log.push(`state ${requestID}: ${dataString || dataInteger}`)
  })
  handle.on('getInputEvent', ({ requestID, value }) => log.push(`value ${requestID}: ${value}`))
  handle.on('subscribeInputEvent', ({ inputEventIdHash, value }) => log.push(`changed ${inputEventIdHash}: ${value}`))
  handle.on('enumerateInputEventParams', ({ inputEventIdHash, value }) =>
    log.push(`type ${inputEventIdHash}: ${value}`),
  )
  const closed = new Promise<void>((resolve) => {
    handle.on('close', () => {
      log.push('closed')
      resolve()
    })
  })
  /** What has come since the last call. By then the server has handled everything this client had sent before. */
  const received = async () => {
    const fence = new Promise<void>((resolve) => {
      passFence = resolve
    })
    handle.requestSystemState(FENCE, 'Sim')
    await Promise.race([fence, closed])
    return log.splice(0)
  }
  return { recvOpen, handle, log, closed, received }
}

/** Defines FLOAT64 variables. The datum id is the place in the list, counted from 1. */
function define(handle: SimConnectConnection, definition: number, ...names: string[]): void {
  for (const [i, name] of names.entries())
    handle.addToDataDefinition(definition, name, 'number', Type.FLOAT64, 0, i + 1)
}

/** FLOAT64 values for setDataOnSimObject, tagged when they come as [datum id, value]. */
function numbers(...values: (number | [id: number, value: number])[]) {
  const buffer = new RawBuffer(0)
  for (const value of values) {
    if (typeof value !== 'number') buffer.writeInt32(value[0])
    buffer.writeFloat64(typeof value === 'number' ? value : value[1])
  }
  return { buffer, arrayCount: 0, tagged: values.some((value) => typeof value !== 'number') }
}

/** A packet as the client library builds it. */
function packet(call: number, body = Buffer.alloc(0), size = 16 + body.length): Buffer {
  const header = Buffer.alloc(16)
  header.writeInt32LE(size, 0)
  header.writeInt32LE(6, 4)
  header.writeUInt32LE(0xf0000000 + call, 8)
  return Buffer.concat([header, body])
}
const OPEN = packet(0x01, Buffer.alloc(280))
const requestSim = (request: number) =>
  packet(0x35, Buffer.concat([Buffer.of(request, 0, 0, 0), Buffer.from('Sim'.padEnd(256, '\0'))]))
/** Sets the input event AIRLINER_LS to 1. */
const PRESS = Buffer.alloc(20)
PRESS.writeBigUInt64LE(AIRLINER_LS)
PRESS.writeUInt32LE(8, 8)
PRESS.writeDoubleLE(1, 12)

/** Sends bytes without the client library. `closed` gives the answers once the connection has ended. */
async function connectRaw(port: number, ...chunks: Buffer[]) {
  const socket = connectTcp(port, '127.0.0.1').setNoDelay(true)
  await once(socket, 'connect')
  const answers: Buffer[] = []
  socket.on('data', (chunk) => answers.push(chunk))
  socket.on('error', () => {})
  const closed = new Promise<Buffer>((resolve) => socket.on('close', () => resolve(Buffer.concat(answers))))
  for (const chunk of chunks) socket.write(chunk)
  return { socket, closed }
}

test('the handshake carries the name of the server and the version numbers of MSFS 2024', LIMIT, async (t) => {
  const { port } = await setup(t)
  const { applicationName, ...versions } = (await connect(port)).recvOpen
  assert.equal(applicationName, 'TouchDeck mock')
  assert.deepEqual(Object.values(versions), [12, 2, 282174, 999, 12, 2, 0, 0, 0, 0])
})

test('the server listens on 127.0.0.1 and on no other address', LIMIT, async (t) => {
  const listen = t.mock.method(Server.prototype, 'listen')
  const { port } = await setup(t)
  assert.deepEqual(listen.mock.calls[0]?.result?.address(), { address: '127.0.0.1', family: 'IPv4', port })
})

test('every data type is sent the way the client library reads it', LIMIT, async (t) => {
  const { server, port } = await setup(t, { ...DEMO, title: 'x'.repeat(300) })
  const { handle } = await connect(port, () => '')
  server.set('L:ONE', -7.5)
  for (const type of [Type.FLOAT64, Type.INT32]) handle.addToDataDefinition(1, 'L:ONE', 'number', type)
  handle.addToDataDefinition(1, 'Title', null, Type.STRING256)
  const answer = once(handle, 'simObjectData')
  handle.requestDataOnSimObject(5, 1, USER, Period.ONCE)
  const [{ data, ...header }] = (await answer) as [RecvSimObjectData]
  const expected = { requestID: 5, objectID: USER, defineID: 1, flags: 0, entryNumber: 1, outOf: 1, defineCount: 3 }
  assert.deepEqual(header, expected)
  assert.deepEqual([data.readFloat64(), data.readInt32(), data.readString256()], [-7.5, -7, 'x'.repeat(255)])
  assert.equal(data.remaining(), 0)
})

test('the first answer holds every value, later ones the changes of a frame', LIMIT, async (t) => {
  const { server, port } = await setup(t)
  const { handle, received } = await connect(port)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  server.set('L:THREE', 3)
  define(handle, 1, 'L:ONE', 'L:TWO', 'L:THREE')
  handle.requestDataOnSimObject(5, 1, USER, Period.SIM_FRAME, CHANGED | TAGGED)
  handle.requestDataOnSimObject(6, 1, USER, Period.VISUAL_FRAME, CHANGED)
  assert.deepEqual(await received(), ['data 5: 1=0 2=0 3=3', 'data 6: 0 0 3'])

  for (const value of [1, 2, 3]) server.set('l:one', value)
  server.set('L:TWO', 1)
  server.set('L:TWO', 0)
  t.mock.timers.tick(FRAME_MS - 1)
  assert.deepEqual(await received(), [])
  t.mock.timers.tick(1)
  assert.deepEqual(await received(), ['data 5: 1=3', 'data 6: 3 0 3'])

  server.set('L:ONE', 3)
  t.mock.timers.tick(FRAME_MS)
  assert.deepEqual(await received(), [])
})

test('a change counts when it is greater than epsilon', LIMIT, async (t) => {
  const { server, port } = await setup(t)
  const { handle, received } = await connect(port)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  handle.addToDataDefinition(1, 'L:ONE', 'number', Type.FLOAT64, 0.5, 1)
  handle.requestDataOnSimObject(5, 1, USER, Period.SIM_FRAME, CHANGED)
  const seen = await received()
  for (const value of [0.5, 0.75, 1.25, 1.5, 1]) {
    server.set('L:ONE', value)
    t.mock.timers.tick(FRAME_MS)
    seen.push(...(await received()))
  }
  assert.deepEqual(seen, ['data 5: 0', 'data 5: 0.75', 'data 5: 1.5'])
})

test('the period decides when the answers come', LIMIT, async (t) => {
  const { port } = await setup(t)
  const { handle, received } = await connect(port)
  define(handle, 1, 'L:ONE')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  // The request id is always the same, so each case also replaces the one before it.
  const cases: [period: Period, answers: number[]][] = [
    [Period.ONCE, [0]],
    [Period.VISUAL_FRAME, [0, 1, 2, 3]],
    // The exception: ONCE leaves a running request alone.
    [Period.ONCE, [0, 1, 2, 3]],
    [Period.SECOND, [0, 1, 2, 3]],
    [Period.SIM_FRAME, [0, 1, 2, 3]],
    [Period.NEVER, []],
  ]
  for (const [period, expected] of cases) {
    handle.requestDataOnSimObject(5, 1, USER, period)
    const periodMs = period === Period.SECOND ? 1000 : FRAME_MS
    const answers: number[] = []
    for (let i = 0; i < 4; i++) {
      if (i > 0) {
        t.mock.timers.tick(periodMs - 1)
        assert.deepEqual(await received(), [], 'too early')
        t.mock.timers.tick(1)
      }
      if ((await received()).length > 0) answers.push(i)
    }
    assert.deepEqual(answers, expected, Period[period])
  }
})

test('a definition can grow while it is watched, and clearing it ends the request', LIMIT, async (t) => {
  const { server, port } = await setup(t)
  const { handle, received } = await connect(port)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  define(handle, 1, 'L:ONE')
  handle.requestDataOnSimObject(5, 1, USER, Period.SIM_FRAME, CHANGED | TAGGED)
  await received()
  handle.addToDataDefinition(1, 'L:TWO', 'number', Type.FLOAT64, 0, 2)
  await received()
  t.mock.timers.tick(FRAME_MS)
  assert.deepEqual(await received(), ['data 5: 2=0'])

  handle.clearDataDefinition(1)
  await received()
  server.set('L:TWO', 1)
  t.mock.timers.tick(FRAME_MS)
  assert.deepEqual(await received(), [])
})

test('what one client writes is stored, announced and seen by the others', LIMIT, async (t) => {
  const { server, port, writes } = await setup(t)
  const [writer, watcher] = [await connect(port), await connect(port)]
  t.mock.timers.enable({ apis: ['setTimeout'] })
  server.set('A:LIGHT BEACON,bool', 0)
  const stored: number[] = []
  server.on('write', ({ ref }) => stored.push(server.get(ref)))
  define(watcher.handle, 1, 'L:ONE', 'Light Beacon')
  watcher.handle.requestDataOnSimObject(5, 1, USER, Period.SIM_FRAME, CHANGED | TAGGED)
  await watcher.received()

  define(writer.handle, 7, 'L:ONE', 'LIGHT BEACON')
  writer.handle.setDataOnSimObject(7, USER, numbers([2, 1], [1, -4.5]))
  assert.deepEqual(await writer.received(), [])
  t.mock.timers.tick(FRAME_MS)
  assert.deepEqual(await watcher.received(), ['data 5: 1=-4.5 2=1'])

  writer.handle.setDataOnSimObject(7, USER, numbers(6, 0))
  assert.deepEqual(await writer.received(), [])
  t.mock.timers.tick(FRAME_MS)
  assert.deepEqual(await watcher.received(), ['data 5: 1=6 2=0'])

  assert.deepEqual(writes, [
    { ref: 'A:LIGHT BEACON,number', value: 1 },
    { ref: 'L:ONE', value: -4.5 },
    { ref: 'L:ONE', value: 6 },
    { ref: 'A:LIGHT BEACON,number', value: 0 },
  ])
  assert.deepEqual(stored, [1, -4.5, 6, 0])
})

test('every number type can be written, also as a list of structures', LIMIT, async (t) => {
  const { port, writes } = await setup(t)
  const { handle, received } = await connect(port)
  handle.addToDataDefinition(1, 'L:DOUBLE', 'number', Type.FLOAT64)
  handle.addToDataDefinition(1, 'L:SHORT', 'number', Type.INT32)
  const structures = [1, -1].map((sign) => ({
    readFrom() {},
    writeTo: (builder: SimConnectPacketBuilder) => builder.putFloat64(1.1 * sign).putInt32(3 * sign),
  }))
  handle.setDataOnSimObject(1, USER, structures)
  assert.deepEqual(await received(), [])
  assert.deepEqual(
    writes.map(({ ref, value }) => `${ref} ${value}`),
    ['L:DOUBLE 1.1', 'L:SHORT 3', 'L:DOUBLE -1.1', 'L:SHORT -3'],
  )
})

test('variables: names ignore case, units are not converted, A: must be known, L: starts at 0', LIMIT, async (t) => {
  const { server, port } = await setup(t)
  const { handle, received } = await connect(port)
  server.set('A:General Eng RPM:1,rpm', 700)
  assert.equal(server.get('a:GENERAL ENG RPM:1,percent'), 700)
  assert.equal(server.get('A:GENERAL ENG RPM:2,rpm'), 0)
  assert.throws(() => server.set('L:ONE', Number.NaN), RangeError)

  define(handle, 1, 'general eng rpm:1', 'L:NEVER_WRITTEN')
  const sendId = handle.addToDataDefinition(1, 'GENERAL ENG RPM:2', 'rpm')
  handle.requestDataOnSimObject(5, 1, USER, Period.ONCE, TAGGED)
  assert.deepEqual(await received(), [exceptionLine(Fault.NAME_UNRECOGNIZED, sendId, 2), 'data 5: 1=700 2=0'])
})

test('a key event reaches the mock with its first parameter as a signed number', LIMIT, async (t) => {
  const { port, writes } = await setup(t)
  const { handle, received } = await connect(port)
  handle.mapClientEventToSimEvent(1, 'TOGGLE_BEACON_LIGHTS')
  handle.mapClientEventToSimEvent(2, 'AXIS_SPOILER_SET')
  handle.transmitClientEvent(USER, 1, 0, 1, 16)
  handle.transmitClientEvent(USER, 2, -16383 >>> 0, 1, 16)
  handle.transmitClientEventEx(USER, 2, 1, 16, -5 >>> 0, 77)
  assert.deepEqual(await received(), [])
  assert.deepEqual(writes, [
    { ref: 'K:TOGGLE_BEACON_LIGHTS', value: 0 },
    { ref: 'K:AXIS_SPOILER_SET', value: -16383 },
    { ref: 'K:AXIS_SPOILER_SET', value: -5 },
  ])
})

test('clients notice that an aircraft is loaded, changed and unloaded', LIMIT, async (t) => {
  const { server, port } = await setup(t, null)
  const { handle, received } = await connect(port)
  const names = ['Sim', 'AircraftLoaded', 'FlightLoaded']
  const event = (name: string, value: number | string) => `event ${names.indexOf(name)}: ${value}`
  for (const [id, name] of names.entries()) handle.subscribeToSystemEvent(id, name)
  handle.subscribeToFlowEvent()
  assert.deepEqual(await received(), [event('Sim', 0)], 'the current state')
  const states = () => {
    for (const [id, name] of ['Sim', 'AircraftLoaded'].entries()) handle.requestSystemState(id, name)
    return received()
  }
  assert.deepEqual(await states(), ['state 0: 0', 'state 1: 0'])
  server.setAircraft(null)
  assert.deepEqual(await received(), [], 'there is nothing to unload')

  const loaded = (path: string) => [
    `flow FLT_LOADED: ${FLIGHT}`,
    event('FlightLoaded', FLIGHT),
    event('AircraftLoaded', path),
    event('Sim', 1),
    'flow FLIGHT_START: ',
  ]
  const stopped = event('Sim', 0)
  const menu = ['flow FLIGHT_END: ', 'flow BACK_TO_MAIN_MENU: ', event('FlightLoaded', MENU_FLIGHT)]
  server.setAircraft(DEMO)
  assert.deepEqual(await received(), loaded(DEMO.path))
  assert.deepEqual(await states(), ['state 0: 1', `state 1: ${DEMO.path}`])
  server.setAircraft({ ...DEMO, path: 'other.cfg' })
  assert.deepEqual(await received(), [stopped, ...loaded('other.cfg')])
  server.setAircraft(null)
  assert.deepEqual(await received(), [stopped, ...menu])
})

test('another aircraft brings its title, and variables that start again at 0', LIMIT, async (t) => {
  const { server, port } = await setup(t)
  const { handle, received } = await connect(port, ({ defineID, data }) =>
    String(defineID === 1 ? data.readString256() : data.readFloat64()),
  )
  t.mock.timers.enable({ apis: ['setTimeout'] })
  server.set('A:FLAPS HANDLE INDEX,number', 3)
  handle.addToDataDefinition(1, 'TITLE', null, Type.STRING256)
  define(handle, 2, 'FLAPS HANDLE INDEX')
  for (const id of [1, 2]) handle.requestDataOnSimObject(id, id, USER, Period.SIM_FRAME, CHANGED)
  assert.deepEqual(await received(), ['data 1: TouchDeck Demo', 'data 2: 3'])

  server.setAircraft({ ...DEMO, title: 'TouchDeck Demo Two' })
  t.mock.timers.tick(FRAME_MS)
  assert.deepEqual(await received(), ['data 1: TouchDeck Demo Two', 'data 2: 0'])
  assert.equal(server.get('A:FLAPS HANDLE INDEX,number'), 0)
  define(handle, 3, 'FLAPS HANDLE INDEX')
  assert.deepEqual(await received(), [], 'the variable still exists')
})

test('input events are listed in pages, with the hashes of the simulator', LIMIT, async (t) => {
  const published = {
    AIRLINER_LS,
    LANDING_GEAR_ParkingBrake: PARKING_BRAKE,
    AS1000_MID_COM_1_Mic: 11675888408130357189n,
    ELECTRICAL_SWITCH_BATTERY_MASTER: 6437187992459564835n,
    HANDLING_ElevatorTrim_1: 18030404428114905164n,
  }
  const names = [...Object.keys(published), ...Array.from({ length: 1000 }, (_, i) => `DEMO_${i}`)]
  const { port } = await setup(t, { ...DEMO, inputEvents: names })
  const { handle, received } = await connect(port)
  const pages: string[] = []
  const events: RecvEnumerateInputEvents['inputEventDescriptors'] = []
  handle.on('inputEventsList', ({ requestID, entryNumber, outOf, inputEventDescriptors }) => {
    pages.push(`request ${requestID}, page ${entryNumber} of ${outOf}: ${inputEventDescriptors.length}`)
    events.push(...inputEventDescriptors)
  })
  handle.enumerateInputEvents(8)
  assert.deepEqual(await received(), [])
  assert.deepEqual(pages, ['request 8, page 0 of 3: 500', 'request 8, page 1 of 3: 500', 'request 8, page 2 of 3: 5'])
  assert.deepEqual(
    events.map(({ name }) => name),
    names,
  )
  assert.deepEqual(
    events.slice(0, 5).map((event) => event.inputEventIdHash),
    Object.values(published),
  )
  assert.ok(events.every(({ type }) => type === 0))
})

test('input events can be read, written and watched', LIMIT, async (t) => {
  const { server, port, writes } = await setup(t)
  const [writer, watcher] = [await connect(port), await connect(port)]
  t.mock.timers.enable({ apis: ['setTimeout'] })
  server.set('B:AIRLINER_LS', 1)
  writer.handle.enumerateInputEventParams(AIRLINER_LS)
  writer.handle.getInputEvent(8, AIRLINER_LS)
  writer.handle.subscribeInputEvent(0n)
  assert.deepEqual(await writer.received(), [`type ${AIRLINER_LS}: ;FLOAT64`, 'value 8: 1'])
  watcher.handle.subscribeInputEvent(PARKING_BRAKE)
  assert.deepEqual(await watcher.received(), [])
  const changes = async () => {
    await Promise.all([writer.received(), watcher.received()])
    t.mock.timers.tick(FRAME_MS)
    return Promise.all([writer.received(), watcher.received()])
  }

  writer.handle.setInputEvent(AIRLINER_LS, 2.5)
  writer.handle.setInputEvent(PARKING_BRAKE, 1)
  assert.deepEqual(await changes(), [[], [`changed ${PARKING_BRAKE}: 1`]], 'nobody is told about his own change')
  assert.deepEqual(writes, [
    { ref: 'B:AIRLINER_LS', value: 2.5 },
    { ref: 'B:LANDING_GEAR_ParkingBrake', value: 1 },
  ])
  assert.equal(server.get('b:airliner_ls'), 2.5)

  server.set('B:AIRLINER_LS', 0)
  server.set('B:landing_gear_parkingbrake', 0)
  const [lsOff, brakeOff] = [`changed ${AIRLINER_LS}: 0`, `changed ${PARKING_BRAKE}: 0`]
  assert.deepEqual(await changes(), [[lsOff, brakeOff], [brakeOff]])

  writer.handle.unsubscribeInputEvent(PARKING_BRAKE)
  watcher.handle.unsubscribeInputEvent(0n)
  watcher.handle.setInputEvent(PARKING_BRAKE, 2)
  await changes()
  for (const name of DEMO.inputEvents) server.set(`B:${name}`, 3)
  assert.deepEqual(await changes(), [[`changed ${AIRLINER_LS}: 3`], []])

  server.setAircraft(DEMO)
  server.set('B:AIRLINER_LS', 1)
  assert.deepEqual(await changes(), [[], []], 'subscriptions end with the aircraft')
  server.setAircraft({ ...DEMO, inputEvents: [] })
  const sendId = writer.handle.enumerateInputEvents(8)
  assert.deepEqual(await writer.received(), [exceptionLine(Fault.ERROR, sendId, UNUSED)])
})

test('a wrong call is answered with the code, the packet and the parameter', LIMIT, async (t) => {
  const { server, port, writes } = await setup(t)
  const { handle, received } = await connect(port)
  define(handle, 1, 'L:ONE')
  handle.addToDataDefinition(2, 'TITLE', null, Type.STRING256)
  handle.mapClientEventToSimEvent(1, 'GEAR_TOGGLE')
  handle.subscribeToSystemEvent(2, 'AircraftLoaded')
  assert.deepEqual(await received(), [])
  const zeros = (size: number, tagged: boolean) => {
    const buffer = new RawBuffer(0)
    buffer.write(Buffer.alloc(size))
    return { buffer, arrayCount: 0, tagged }
  }
  const cases: [call: () => number, code: Fault, parameter: number][] = [
    [() => handle.addToDataDefinition(1, 'NO SUCH NAME', 'number'), Fault.NAME_UNRECOGNIZED, 2],
    [() => handle.addToDataDefinition(1, 'L:TWO', null, Type.STRING256), Fault.INVALID_DATA_TYPE, 4],
    [() => handle.addToDataDefinition(1, 'TITLE', null, Type.FLOAT64), Fault.INVALID_DATA_TYPE, 4],
    [() => handle.addToDataDefinition(1, 'L:TWO', null, Type.XYZ), Fault.INVALID_DATA_TYPE, 4],
    [() => handle.addToDataDefinition(1, 'L:TWO', null, Type.FLOAT64, 0, 1), Fault.DUPLICATE_ID, 6],
    [() => handle.clearDataDefinition(9), Fault.UNRECOGNIZED_ID, 1],
    [() => handle.requestDataOnSimObject(5, 9, USER, Period.ONCE), Fault.UNRECOGNIZED_ID, 2],
    [() => handle.requestDataOnSimObject(5, 1, 77, Period.ONCE), Fault.UNRECOGNIZED_ID, 3],
    [() => handle.requestDataOnSimObject(5, 1, USER, 5 as Period), Fault.ERROR, 4],
    [() => handle.requestDataOnSimObject(5, 1, USER, Period.SECOND, 0, 1), Fault.ERROR, 6],
    [() => handle.requestDataOnSimObject(5, 1, USER, Period.SECOND, 0, 0, 1), Fault.ERROR, 6],
    [() => handle.requestDataOnSimObject(5, 1, USER, Period.SECOND, 0, 0, 0, 1), Fault.ERROR, 6],
    [() => handle.setDataOnSimObject(9, USER, numbers(1)), Fault.UNRECOGNIZED_ID, 1],
    [() => handle.setDataOnSimObject(1, 77, numbers(1)), Fault.UNRECOGNIZED_ID, 2],
    [() => handle.setDataOnSimObject(1, USER, zeros(0, false)), Fault.SIZE_MISMATCH, 5],
    [() => handle.setDataOnSimObject(1, USER, zeros(4, false)), Fault.SIZE_MISMATCH, 5],
    [() => handle.setDataOnSimObject(1, USER, zeros(2, true)), Fault.SIZE_MISMATCH, 5],
    [() => handle.setDataOnSimObject(1, USER, numbers(1, 2)), Fault.SIZE_MISMATCH, 5],
    // The library announces twice as many bytes as it sends here.
    [() => handle.setDataOnSimObject(1, USER, { ...numbers(1, 2), arrayCount: 2 }), Fault.SIZE_MISMATCH, 5],
    [() => handle.setDataOnSimObject(1, USER, numbers([1, 1], [9, 1])), Fault.DATUM_ID, 6],
    [() => handle.setDataOnSimObject(1, USER, numbers([1, 1], [1, Number.NaN])), Fault.DATA_ERROR, 6],
    [() => handle.setDataOnSimObject(2, USER, numbers(1)), Fault.DATA_ERROR, 6],
    [() => handle.mapClientEventToSimEvent(1, 'GEAR_UP'), Fault.EVENT_ID_DUPLICATE, 1],
    [() => handle.mapClientEventToSimEvent(3, ''), Fault.ERROR, 2],
    [() => handle.transmitClientEvent(USER, 9, 0, 1, 16), Fault.UNRECOGNIZED_ID, 2],
    [() => handle.transmitClientEvent(USER, 2, 0, 1, 16), Fault.UNRECOGNIZED_ID, 2],
    [() => handle.transmitClientEvent(77, 1, 0, 1, 16), Fault.UNRECOGNIZED_ID, 1],
    [() => handle.subscribeToSystemEvent(1, 'Sim'), Fault.EVENT_ID_DUPLICATE, 1],
    [() => handle.subscribeToSystemEvent(3, 'NoSuchEvent'), Fault.NAME_UNRECOGNIZED, 2],
    [() => handle.requestSystemState(5, 'NoSuchState'), Fault.NAME_UNRECOGNIZED, 2],
    [() => handle.getInputEvent(5, 1n), Fault.GET_INPUT_EVENT_FAILED, 2],
    [() => handle.setInputEvent(1n, 1), Fault.SET_INPUT_EVENT_FAILED, 1],
    [() => handle.setInputEvent(AIRLINER_LS, 'text'), Fault.SIZE_MISMATCH, 2],
    [() => handle.setInputEvent(AIRLINER_LS, Number.NaN), Fault.DATA_ERROR, 3],
    [() => handle.subscribeInputEvent(1n), Fault.GET_INPUT_EVENT_FAILED, 1],
    [() => handle.enumerateInputEventParams(1n), Fault.GET_INPUT_EVENT_FAILED, 1],
    // This mock has no notification groups.
    [() => handle.addClientEventToNotificationGroup(1, 1, false), Fault.ERROR, UNUSED],
  ]
  for (const [call, code, parameter] of cases) {
    const sendId = call()
    assert.deepEqual(await received(), [exceptionLine(code, sendId, parameter)], String(call))
  }
  assert.deepEqual([writes, server.get('L:ONE')], [[], 0])
})

test('a definition takes 1000 entries and not one more', LIMIT, async (t) => {
  const { port } = await setup(t)
  const { handle, received } = await connect(port)
  define(handle, 1, ...Array.from({ length: 1000 }, (_, i) => `L:VAR_${i}`))
  const sendId = handle.addToDataDefinition(1, 'L:TOO_MUCH', 'number')
  handle.requestDataOnSimObject(5, 1, USER, Period.ONCE)
  const zeros = Array(1000).fill(0).join(' ')
  assert.deepEqual(await received(), [exceptionLine(Fault.ERROR, sendId, 1), `data 5: ${zeros}`])
})

test('nothing runs while nothing changes, or for a client that has left', LIMIT, async (t) => {
  const { server, port } = await setup(t)
  const { handle, received, closed } = await connect(port)
  const other = await connect(port)
  const timers = t.mock.method(globalThis, 'setTimeout').mock
  define(handle, 1, 'L:ONE')
  handle.requestDataOnSimObject(5, 1, USER, Period.SIM_FRAME, CHANGED)
  await received()
  assert.equal(timers.callCount(), 0)
  const update = once(handle, 'simObjectData')
  for (const value of [1, 2, 3]) server.set('L:ONE', value)
  await update
  assert.deepEqual(await received(), ['data 5: 3'])
  assert.equal(timers.callCount(), 1)

  handle.close()
  await closed
  // The server needs a moment longer than the client to see the end of the connection.
  for (let i = 0; i < 3; i++) await other.received()
  server.set('L:ONE', 4)
  assert.equal(timers.callCount(), 1)
})

test('packets are found wherever TCP cuts the stream', LIMIT, async (t) => {
  const { port } = await setup(t)
  const { received } = await connect(port)
  const stream = Buffer.concat([OPEN, requestSim(1), requestSim(2)])
  const merged = await connectRaw(port, stream)
  const split = await connectRaw(port)
  for (const byte of stream) {
    split.socket.write(Buffer.of(byte))
    // An answer to another client shows that the server has read this byte.
    await received()
  }
  merged.socket.end()
  split.socket.end()
  const answers = await merged.closed
  // Every message starts with its size, the protocol and its number. A system state goes on with the request and 1.
  const fields = (start: number, count: number) =>
    Array.from({ length: count }, (_, i) => answers.readUInt32LE(start + 4 * i))
  assert.deepEqual(fields(0, 3), [308, 6, 2])
  assert.deepEqual(fields(308, 5), [284, 6, 15, 1, 1])
  assert.deepEqual(fields(308 + 284, 5), [284, 6, 15, 2, 1])
  assert.equal(answers.length, 308 + 284 + 284)
  assert.deepEqual(await split.closed, answers)
})

test('a broken or hostile packet ends only its own connection', LIMIT, async (t) => {
  const { port, writes } = await setup(t)
  const { received } = await connect(port)
  const noCall = requestSim(1)
  noCall.writeUInt32LE(0x35, 8)
  const hostile: Record<string, Buffer> = {
    'size 0': packet(0x35, Buffer.alloc(260), 0),
    'smaller than a header': packet(0x35, Buffer.alloc(260), 15),
    'larger than any packet': packet(0x35, Buffer.alloc(260), 65537),
    'negative size': packet(0x35, Buffer.alloc(260), -1),
    'too short for the call': packet(0x0e, Buffer.alloc(8)),
    'too long for the call': packet(0x35, Buffer.alloc(264)),
    'no call number': noCall,
    'another protocol': Buffer.from('GET / HTTP/1.1\r\n\r\n'),
  }
  for (const [name, bytes] of Object.entries(hostile)) {
    const { closed } = await connectRaw(port, Buffer.concat([OPEN, bytes, packet(0x51, PRESS)]))
    await closed
    assert.deepEqual([await received(), writes], [[], []], name)
  }
  // A packet that never ends and a client that crashes do no harm either.
  const cutOff = await connectRaw(port, OPEN, requestSim(1).subarray(0, 100))
  cutOff.socket.end()
  assert.equal((await cutOff.closed).length, 308)
  const crashed = await connectRaw(port, OPEN)
  crashed.socket.resetAndDestroy()
  await crashed.closed
  assert.deepEqual(await received(), [])
})

test('nonsense in a well-formed packet is survived, and nothing is served before the handshake', LIMIT, async (t) => {
  const { port, writes } = await setup(t)
  const sizes = { 4: 276, 5: 36, 12: 544, 13: 20, 14: 48, 16: 44, 23: 276, 53: 276, 68: 52, 79: 20, 80: 28 }
  const calls = Object.entries({ ...sizes, 0: 16, 81: 36, 82: 24, 83: 24, 84: 24, 92: 16, 200: 100 })
  const nonsense = calls.map(([call, size]) => packet(Number(call), Buffer.alloc(size - 16, 0xff)))
  nonsense.push(packet(0x51, PRESS.subarray(0, 16)))
  const opened = await connectRaw(port, OPEN, ...nonsense, requestSim(7))
  opened.socket.end()
  const answers = await opened.closed
  assert.deepEqual([answers.readUInt32LE(answers.length - 276), answers.readUInt32LE(answers.length - 272)], [15, 7])

  const unopened = await connectRaw(port, ...nonsense, requestSim(7))
  unopened.socket.end()
  const refusals = await unopened.closed
  assert.equal(refusals.length, 24 * (nonsense.length + 1))
  for (let at = 0; at < refusals.length; at += 24) {
    assert.deepEqual([refusals.readUInt32LE(at + 8), refusals.readUInt32LE(at + 12)], [1, Fault.UNOPENED])
  }
  assert.deepEqual(writes, [])
})

test('dropClients cuts every connection without a goodbye, and clients can come back', LIMIT, async (t) => {
  const { server, port } = await setup(t)
  const clients = [await connect(port), await connect(port)]
  server.dropClients()
  for (const { closed, log } of clients) {
    await closed
    assert.deepEqual(log, ['error ECONNRESET', 'closed'])
  }
  const { received } = await connect(port)
  assert.deepEqual(await received(), [])
})

test('after dropClients nothing counts any more, not even what has already arrived', LIMIT, async (t) => {
  const { server, port, writes } = await setup(t)
  server.once('write', () => server.dropClients())
  const { closed } = await connectRaw(port, Buffer.concat([OPEN, packet(0x51, PRESS), packet(0x51, PRESS)]))
  await closed
  assert.deepEqual(writes, [{ ref: 'B:AIRLINER_LS', value: 1 }])
})

test('close says goodbye to every client, stops every timer and frees the port', LIMIT, async (t) => {
  const { server, port } = await setup(t)
  const { handle, received, closed, log } = await connect(port)
  const raw = await connectRaw(port)
  define(handle, 1, 'L:ONE')
  handle.requestDataOnSimObject(5, 1, USER, Period.SECOND)
  handle.subscribeInputEvent(0n)
  await received()
  for (const value of [1, 2]) server.set('B:AIRLINER_LS', value)
  assert.ok(process.getActiveResourcesInfo().includes('Timeout'))
  const isClosed = server.close()
  assert.ok(!process.getActiveResourcesInfo().includes('Timeout'))
  await isClosed
  await closed
  assert.deepEqual(log, ['quit', 'closed'])
  await raw.closed
  await assert.rejects(connect(port))
})

test('close does not wait for a client that has stopped reading', LIMIT, async (t) => {
  const inputEvents = Array.from({ length: 1000 }, (_, i) => `DEMO_${i}`)
  const { server, port } = await setup(t, { ...DEMO, inputEvents })
  const listInputEvents = packet(0x4f, Buffer.alloc(4))
  // The answers have 15 MB, far more than the operating system takes for a client that does not read.
  const { socket } = await connectRaw(port, Buffer.concat([OPEN, ...Array(200).fill(listInputEvents)]))
  await once(socket, 'data')
  socket.pause()
  await server.close()
  socket.destroy()
})
