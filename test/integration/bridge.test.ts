import assert from 'node:assert/strict'
import { type EventEmitter, once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createServer, type Socket } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { type TestContext, test } from 'node:test'
import { setImmediate, setTimeout } from 'node:timers/promises'
import {
  DataRequestFlag,
  EventFlag,
  SimConnectException as Fault,
  FlowEvent,
  SimConnectPeriod as Period,
  RawBuffer,
  RecvID,
  SimConnectConnection,
} from 'node-simconnect'
import { type Bridge, BridgeError, type BridgeEvents } from '../../src/bridge/bridge.ts'
import { SimConnectBridge, type SimConnectOptions } from '../../src/bridge/simconnect.ts'
import { type LoadedAircraft, SimConnectServer } from '../../src/mock/simconnect-server.ts'

/** Short times keep the tests quick. An attempt keeps its time, because Windows needs 2 s to refuse a connection. */
const FAST = { retry: 20, attempt: 10_000, settle: 10, check: 50, list: 20, readBack: 20 }
const LIMIT = { timeout: 10_000 }
const LOCALHOST = '127.0.0.1'
const EVENTS = ['connecting', 'open', 'closed', 'aircraft', 'values', 'problem'] as const

type Event = keyof BridgeEvents
type Action = Parameters<Bridge['execute']>[0]
type Payload<E extends Event> = BridgeEvents[E] extends [infer P] ? P : undefined

const processProblems: unknown[] = []
for (const event of ['unhandledRejection', 'uncaughtExceptionMonitor', 'warning'])
  process.on(event, (problem: unknown) => processProblems.push(problem))

/** Starts a bridge and keeps everything it reports, from the first moment on. */
function startBridge(t: TestContext, options: SimConnectOptions) {
  const bridge = new SimConnectBridge({ ...options, timing: { ...FAST, ...options.timing } })
  const log: [event: Event, payload: unknown][] = []
  for (const event of EVENTS) bridge.on(event, (...payload: unknown[]) => log.push([event, payload[0]]))
  const all = <E extends Event>(event: E) =>
    log.filter(([name]) => name === event).map(([, payload]) => payload as Payload<E>)
  const taken = new Map<Event, number>()
  /** The next report of this kind that no earlier call has returned, also when it came before this call. */
  const next = async <E extends Event>(event: E): Promise<Payload<E>> => {
    const index = taken.get(event) ?? 0
    taken.set(event, index + 1)
    while (all(event).length <= index) await once(bridge, event)
    return all(event)[index] as Payload<E>
  }
  t.after(() => bridge.stop())
  bridge.start()
  return { bridge, log, all, next }
}

async function startSimulator(t: TestContext, name = 'TouchDeck mock') {
  const server = new SimConnectServer(name)
  const port = await server.listen()
  t.after(() => server.close())
  return { server, port }
}

/** A packet as a simulator sends it: texts take 256 bytes, numbers take four. */
function packet(id: RecvID, ...fields: (string | number)[]): Buffer {
  const body = fields.map((value) => {
    const bytes = Buffer.alloc(typeof value === 'string' ? 256 : 4)
    if (typeof value === 'string') bytes.write(value)
    else bytes.writeUInt32LE(value)
    return bytes
  })
  const header = Buffer.alloc(12)
  header.writeUInt32LE(12 + Buffer.concat(body).length, 0)
  header.writeUInt32LE(6, 4)
  header.writeUInt32LE(id, 8)
  return Buffer.concat([header, ...body])
}

/** Of MSFS 2024 and its SimConnect, and two reserved fields. */
const VERSIONS = [12, 2, 282174, 999, 12, 2, 0, 0, 0, 0]

/** Accepts connections and answers the first packet of each with these bytes, or with silence. */
async function startRawServer(t: TestContext, answer?: Buffer) {
  const sockets: Socket[] = []
  const server = createServer((socket) => {
    sockets.push(socket)
    socket.on('error', () => {})
    socket.once('data', () => answer && socket.write(answer))
  }).listen(0, LOCALHOST)
  await once(server, 'listening')
  t.after(() => {
    server.close()
    for (const socket of sockets) socket.destroy()
  })
  return { server, sockets, port: (server.address() as AddressInfo).port }
}

/** The connection of the bridge, to hand it messages that the protocol server does not send. */
function captureConnection(t: TestContext) {
  const connect = t.mock.method(SimConnectConnection.prototype, 'connect')
  return () => connect.mock.calls.at(-1)?.this as SimConnectConnection
}

/** Gives the bridge one announcement at a time. The protocol server always sends all that belong to a change. */
function captureSignals(t: TestContext) {
  const connection = captureConnection(t)
  const subscribe = t.mock.method(SimConnectConnection.prototype, 'subscribeToSystemEvent')
  const subscribeToFlow = t.mock.method(SimConnectConnection.prototype, 'subscribeToFlowEvent')
  const idOf = (wanted: string) => {
    const call = subscribe.mock.calls.find(({ arguments: [, name] }) => name === wanted)
    assert.ok(call, `nobody has asked for ${wanted}`)
    return call.arguments[0]
  }
  return {
    connection,
    sim: (data: 0 | 1) => connection().emit('event', { clientEventId: idOf('Sim'), data } as never),
    loaded: (name: 'AircraftLoaded' | 'FlightLoaded') =>
      connection().emit('eventFilename', { clientEventId: idOf(name) } as never),
    flow: (flowEventID: FlowEvent) => {
      assert.equal(subscribeToFlow.mock.callCount(), 1)
      connection().emit('flowEvent', { flowEventID, fltPath: '' })
    },
  }
}

/** For what no event announces. */
async function until(isTrue: () => boolean) {
  while (!isTrue()) await setImmediate()
}

const timersAndSockets = () =>
  process.getActiveResourcesInfo().filter((name) => name === 'Timeout' || name.startsWith('TCPSocket')).length

test('a simulator that is not running yet is found once it has started', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  await server.close()
  const { log, next } = startBridge(t, { host: LOCALHOST, port })
  const { wasOpen, reason } = await next('closed')
  assert.equal(wasOpen, false)
  assert.match(reason, new RegExp(`^No simulator answers at ${LOCALHOST}:${port}\\. `))
  assert.doesNotMatch(reason, /ECONN|Error/)
  await next('closed')
  await server.listen(port)
  assert.equal(await next('open'), 'TouchDeck mock')
  const events = log.map(([event]) => event)
  assert.deepEqual(events.slice(0, 4), ['connecting', 'closed', 'connecting', 'closed'])
  assert.deepEqual(events.slice(-2), ['connecting', 'open'])
})

test('after a crash and after a normal end the bridge connects again on the same port', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const { next } = startBridge(t, { host: LOCALHOST, port })
  await next('open')
  server.dropClients()
  assert.deepEqual(await next('closed'), { wasOpen: true, reason: 'The connection to the simulator was lost.' })
  await next('open')
  await server.close()
  assert.deepEqual(await next('closed'), { wasOpen: true, reason: 'The simulator was closed.' })
  await server.listen(port)
  await next('open')
})

test('a connection that ends without a word is lost as well', LIMIT, async (t) => {
  const { sockets, port } = await startRawServer(t, packet(RecvID.ID_OPEN, 'SunRise', ...VERSIONS))
  const rounds = countRounds(t)
  // Nothing is sent after the end, because that would be an error.
  const { next } = startBridge(t, { host: LOCALHOST, port, timing: { check: 60_000 } })
  await next('open')
  await rounds(1) // It asks for the aircraft, although nothing has been announced.
  sockets[0]?.end()
  assert.deepEqual(await next('closed'), { wasOpen: true, reason: 'The connection to the simulator was lost.' })
})

test('a simulator that falls silent is lost as well, although its connection stays open', LIMIT, async (t) => {
  const { sockets, port } = await startRawServer(t, packet(RecvID.ID_OPEN, 'SunRise', ...VERSIONS))
  const { next } = startBridge(t, { host: LOCALHOST, port, timing: { check: 10, silence: 100 } })
  await next('open')
  const isLeft = once(sockets[0] as Socket, 'close')
  assert.deepEqual(await next('closed'), { wasOpen: true, reason: 'The connection to the simulator was lost.' })
  await isLeft
  await next('open')
})

test('a simulator that answers is kept, with an aircraft and without one', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const rounds = countRounds(t)
  const { all, next } = startBridge(t, { host: LOCALHOST, port, timing: { check: 10, silence: 300 } })
  await next('open')
  // More rounds than the bridge allows without an answer. A busy computer may answer a few of them late.
  await rounds(40)
  server.setAircraft(ONE)
  await next('aircraft')
  await rounds(40)
  assert.deepEqual(all('closed'), [])
})

test('an attempt that gets no answer is given up and repeated', LIMIT, async (t) => {
  const { sockets, server, port } = await startRawServer(t)
  const { next } = startBridge(t, { host: LOCALHOST, port, timing: { attempt: 50 } })
  await once(server, 'connection')
  const isLeft = once(sockets[0] as Socket, 'close')
  const { wasOpen, reason } = await next('closed')
  assert.equal(wasOpen, false)
  assert.match(reason, /^No simulator answers at /)
  await isLeft
  await next('closed')
  assert.ok(sockets.length >= 2)
})

test('stop() ends an attempt, an open connection and the wait for the next attempt', LIMIT, async (t) => {
  const { sockets, server, port } = await startRawServer(t)
  const simulator = await startSimulator(t)
  const connection = captureConnection(t)
  const isFree = (before: number) => until(() => timersAndSockets() <= before)

  let before = timersAndSockets()
  const attempt = startBridge(t, { host: LOCALHOST, port })
  await once(server, 'connection')
  attempt.bridge.stop()
  await once(sockets[0] as Socket, 'close')
  await isFree(before)
  // The search for a simulator on this PC cannot be stopped, so an attempt may still connect after its end.
  const close = t.mock.method(connection(), 'close')
  connection().emit('open', { applicationName: 'SunRise', applicationVersionMajor: 12 } as never)
  assert.equal(close.mock.callCount(), 1)
  assert.deepEqual(attempt.log, [['connecting', undefined]])

  before = timersAndSockets()
  const open = startBridge(t, { host: LOCALHOST, port: simulator.port })
  await open.next('open')
  open.bridge.stop()
  const reports = open.log.length
  await isFree(before)
  assert.equal(open.log.length, reports)

  before = timersAndSockets()
  await simulator.server.close()
  const waiting = startBridge(t, { host: LOCALHOST, port: simulator.port, timing: { retry: 60_000 } })
  await waiting.next('closed')
  waiting.bridge.stop()
  await isFree(before)
  assert.deepEqual(
    waiting.log.map(([event]) => event),
    ['connecting', 'closed'],
  )
})

test('stop() works in the middle of every report, and start() works again after it', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const connect = t.mock.method(SimConnectConnection.prototype, 'connect')
  const { bridge, log, next } = startBridge(t, { host: LOCALHOST, port })
  bridge.start()
  await next('open')
  for (const [event, connections] of [
    ['connecting', 0],
    ['open', 1],
  ] as const) {
    bridge.stop()
    log.length = 0
    connect.mock.resetCalls()
    const isStopped = once(bridge, event).then(() => bridge.stop())
    bridge.once(event, () => bridge.stop())
    bridge.start()
    await isStopped
    assert.equal(log.at(-1)?.[0], event)
    assert.equal(connect.mock.callCount(), connections)
  }
  bridge.start()
  await once(bridge, 'open')
  bridge.once('closed', () => bridge.stop())
  server.dropClients()
  await once(bridge, 'closed')
  assert.deepEqual(log.at(-1), ['closed', { wasOpen: true, reason: 'The connection to the simulator was lost.' }])
  bridge.start()
  bridge.start()
  await once(bridge, 'open')
  assert.equal(log.filter(([event]) => event === 'connecting').length, 3)
})

test('the version numbers give the name of a simulator, and nothing else is shown as one', LIMIT, async (t) => {
  const versions = (major: number, minor: number) => [major, minor, 282174, 999, major, minor, 0, 0, 0, 0]
  for (const [announced, numbers, name] of [
    ['SunRise', versions(12, 2), 'Microsoft Flight Simulator 2024'],
    ['SunRise', versions(12, 0), 'Microsoft Flight Simulator 2024'],
    ['KittyHawk', versions(11, 0), 'Microsoft Flight Simulator 2020'],
    ['SunRise', versions(13, 0), 'SunRise'],
    ['TouchDeck mock', versions(12, 2), 'TouchDeck mock'],
  ] as const) {
    const { port } = await startRawServer(t, packet(RecvID.ID_OPEN, announced, ...numbers))
    const { bridge, next } = startBridge(t, { host: LOCALHOST, port })
    assert.equal(await next('open'), name)
    bridge.stop()
  }
})

test('a simulator that refuses the protocol is called too old', LIMIT, async (t) => {
  const { port } = await startRawServer(t, packet(RecvID.ID_EXCEPTION, Fault.VERSION_MISMATCH, 0, 0))
  const { next } = startBridge(t, { host: LOCALHOST, port })
  const { wasOpen, reason } = await next('closed')
  assert.equal(wasOpen, false)
  assert.match(reason, /too old.*Microsoft Flight Simulator 2024/)

  const other = await startRawServer(t, packet(RecvID.ID_EXCEPTION, Fault.ERROR, 0, 0))
  const attempt = startBridge(t, { host: LOCALHOST, port: other.port, timing: { attempt: 50 } })
  assert.match((await attempt.next('closed')).reason, /^No simulator answers at /)
})

test('without an address the library looks for a simulator on this PC', LIMIT, async (t) => {
  useFolders(t)
  // The search itself would find a simulator that runs on the PC of a developer.
  const connect = t.mock.method(SimConnectConnection.prototype, 'connect', function (this: SimConnectConnection) {
    this.emit('error', new Error('connect ECONNREFUSED'))
    this.emit('close')
  })
  const { all, next } = startBridge(t, { host: undefined, port: undefined })
  const { wasOpen, reason } = await next('closed')
  assert.equal(wasOpen, false)
  assert.match(reason, /^Microsoft Flight Simulator is not running on this PC/)
  assert.deepEqual(connect.mock.calls[0]?.arguments, [undefined])
  await next('closed')
  assert.equal(all('closed').length, connect.mock.callCount())
})

/** Runs the test with an empty current folder and an empty home folder. The library looks for SimConnect.cfg in both. */
function useFolders(t: TestContext): void {
  const folder = mkdtempSync(join(tmpdir(), 'touchdeck-'))
  const home = mkdtempSync(join(folder, 'home-'))
  const { HOME, USERPROFILE } = process.env
  const before = process.cwd()
  Object.assign(process.env, { HOME: home, USERPROFILE: home })
  process.chdir(folder)
  t.after(() => {
    process.chdir(before)
    for (const [name, value] of Object.entries({ HOME, USERPROFILE })) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    rmSync(folder, { recursive: true })
  })
}

test(
  'SimConnect.cfg gives the address, and a broken file is reported instead of ending the program',
  LIMIT,
  async (t) => {
    const { port } = await startSimulator(t)
    useFolders(t)
    const other = '[SimConnect.1]\nAddress=192.0.2.1\nPort=500\n'
    const atHome = `${other}[simconnect]\naddress = ${LOCALHOST}; mine\nport = ${port}\n`
    const useless = async (place: string) => {
      const { bridge, next } = startBridge(t, {})
      const { wasOpen, reason } = await next('closed')
      bridge.stop()
      assert.equal(wasOpen, false)
      // The full path would show the user name of the person who sends in the log.
      const text = `SimConnect.cfg in ${place} has no usable Address and Port. Correct the file or delete it.`
      assert.equal(reason, text)
    }
    writeFileSync(join(homedir(), 'SimConnect.cfg'), other)
    await useless('your user folder')
    writeFileSync(join(homedir(), 'SimConnect.cfg'), atHome)
    assert.equal(await startBridge(t, {}).next('open'), 'TouchDeck mock')
    // The current folder comes first, also with a file that is of no use.
    const file = join(process.cwd(), 'SimConnect.cfg')
    const broken = [
      'Port=500',
      'Address=a',
      'Address=a\nPort=Custom/SimConnect',
      'Address=a\nPort=0',
      'Address=a\nPort=65536',
    ]
    for (const text of ['', other, ...broken.map((lines) => `[SimConnect]\n${lines}\n${other}`)]) {
      writeFileSync(file, text)
      await useless('the folder TouchDeck was started from')
    }
    writeFileSync(file, `\ufeff[SimConnect.0]\r\nProtocol=IPv4\r\nPort=${port}\r\nAddress=${LOCALHOST}\r\n`)
    assert.equal(await startBridge(t, {}).next('open'), 'TouchDeck mock')
  },
)

test('an impossible port is reported instead of ending the program', LIMIT, async (t) => {
  const { wasOpen, reason } = await startBridge(t, { host: LOCALHOST, port: 70_000 }).next('closed')
  assert.equal(wasOpen, false)
  assert.match(reason, /70000/)
})

const DEMO = 'SimObjects\\Airplanes\\touchdeck-demo\\aircraft.cfg'
const ONE: LoadedAircraft = { title: 'Demo One', path: DEMO, inputEvents: [] }
const TWO: LoadedAircraft = { title: 'Demo Two', path: DEMO, inputEvents: [] }
const OTHER: LoadedAircraft = { title: 'Other', path: 'SimObjects\\Airplanes\\other\\aircraft.cfg', inputEvents: [] }
const detected = ({ title, path }: LoadedAircraft) => ({ title, path })

/** Waits until the bridge has asked for the aircraft this many times more. */
function countRounds(t: TestContext) {
  const ask = t.mock.method(SimConnectConnection.prototype, 'requestSystemState')
  return (more: number) => {
    const goal = ask.mock.callCount() + more
    return until(() => ask.mock.callCount() >= goal)
  }
}

test('the aircraft is reported after a load, a switch, a reload, an unload and a new connection', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const rounds = countRounds(t)
  const { all, next } = startBridge(t, { host: LOCALHOST, port })
  assert.equal(await next('aircraft'), null)
  for (const aircraft of [ONE, TWO, TWO, OTHER, null, ONE]) {
    server.setAircraft(aircraft)
    assert.deepEqual(await next('aircraft'), aircraft && detected(aircraft))
  }
  await rounds(4)
  assert.equal(all('aircraft').length, 7, 'an aircraft that stays is not reported again')
  server.dropClients()
  assert.deepEqual(await next('aircraft'), detected(ONE))
})

test('a title and a path of different aircraft are not reported', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const { all, next } = startBridge(t, { host: LOCALHOST, port })
  assert.equal(await next('aircraft'), null)
  let rounds = 0
  server.setAircraft({
    ...OTHER,
    // The change is half done in the first round: the path is new, the title is still the old one.
    get title() {
      return rounds++ === 0 ? ONE.title : OTHER.title
    },
  })
  await next('aircraft')
  assert.deepEqual(all('aircraft'), [null, detected(OTHER)])
  assert.ok(rounds >= 3)
})

test('an aircraft that is about to go is not reported as loaded again', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  server.setAircraft(ONE)
  const { all, next } = startBridge(t, { host: LOCALHOST, port })
  await next('aircraft')
  let rounds = 0
  server.setAircraft({
    inputEvents: [],
    // The change is announced too early: in the first round everything is still the old one.
    get title() {
      return rounds++ === 0 ? ONE.title : OTHER.title
    },
    get path() {
      return rounds < 2 ? ONE.path : OTHER.path
    },
  })
  await next('aircraft')
  assert.deepEqual(all('aircraft'), [detected(ONE), detected(OTHER)])
})

test('a late answer to an older round is ignored', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  server.setAircraft(ONE)
  const connection = captureConnection(t)
  const { all, next } = startBridge(t, { host: LOCALHOST, port })
  let [isLate, last] = [false, 0]
  connection().on('systemState', (answer) => {
    if (isLate) return
    isLate = true
    if (last) {
      connection().emit('systemState', { ...answer, requestID: last, dataString: OTHER.path })
      connection().emit('simObjectData', { requestID: last - 1, data: { readString256: () => OTHER.title } } as never)
    }
    last = answer.requestID
    isLate = false
  })
  await next('aircraft')
  assert.deepEqual(all('aircraft'), [detected(ONE)])
})

test('a change is noticed even when the simulator announces nothing', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  t.mock.method(SimConnectConnection.prototype, 'subscribeToSystemEvent', () => 0)
  const aircraft = { ...ONE }
  server.setAircraft(aircraft)
  const { next } = startBridge(t, { host: LOCALHOST, port })
  assert.deepEqual(await next('aircraft'), detected(ONE))
  aircraft.title = TWO.title
  assert.deepEqual(await next('aircraft'), detected(TWO))
})

test('any announcement is enough to notice a change at once', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const { flow, loaded, sim } = captureSignals(t)
  const aircraft = { ...ONE }
  server.setAircraft(aircraft)
  const { next } = startBridge(t, { host: LOCALHOST, port, timing: { check: 60_000 } })
  assert.deepEqual(await next('aircraft'), detected(ONE))
  const signs = [() => sim(0), () => sim(1), () => loaded('FlightLoaded'), () => flow(FlowEvent.TELEPORT_DONE)]
  for (const [index, sign] of signs.entries()) {
    aircraft.title = `Demo ${index}`
    sign()
    assert.deepEqual(await next('aircraft'), detected(aircraft))
  }
})

test(
  'an aircraft that stays is asked for only now and then, and the connection has no time limit',
  LIMIT,
  async (t) => {
    const { server, port } = await startSimulator(t)
    server.setAircraft(ONE)
    const connection = captureConnection(t)
    const ask = t.mock.method(SimConnectConnection.prototype, 'requestSystemState')
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { all, next } = startBridge(t, { host: LOCALHOST, port })
    await next('open')
    await once(connection(), 'event')
    for (const rounds of [1, 2]) {
      t.mock.timers.tick(FAST.settle)
      assert.equal(ask.mock.callCount(), rounds)
      await once(connection(), 'systemState')
    }
    assert.deepEqual(all('aircraft'), [detected(ONE)])
    t.mock.timers.tick(FAST.check - 1)
    assert.equal(ask.mock.callCount(), 2)
    t.mock.timers.tick(1)
    assert.equal(ask.mock.callCount(), 3)
    t.mock.timers.tick(FAST.attempt)
    assert.deepEqual(all('closed'), [])
  },
)

test('a refused question about the aircraft is one problem, however often it is asked', LIMIT, async (t) => {
  const { port } = await startSimulator(t)
  const connection = captureConnection(t)
  const ask = t.mock.method(SimConnectConnection.prototype, 'requestSystemState')
  const { all } = startBridge(t, { host: LOCALHOST, port })
  for (const rounds of [1, 2]) {
    await until(() => ask.mock.callCount() >= rounds)
    const sendId = ask.mock.calls.at(-1)?.result
    connection().emit('exception', { exception: Fault.ERROR, exceptionName: 'ERROR', sendId, index: 0 } as never)
  }
  assert.deepEqual(all('problem'), [{ message: 'The simulator does not report the state of the aircraft (ERROR).' }])
})

test('an action for the last aircraft is refused until the next one is reported', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const { connection, flow, loaded, sim } = captureSignals(t)
  const { bridge, next } = startBridge(t, { host: LOCALHOST, port, timing: { check: 5 } })
  const isRefused = () => {
    try {
      bridge.execute({ ref: 'L:KNOB' })
      return false
    } catch (error) {
      assert.match(String(error), /The aircraft is still loading\. Try again in a moment\./)
      return true
    }
  }
  assert.equal(await next('aircraft'), null)
  server.setAircraft(ONE)
  await once(connection(), 'eventFilename')
  assert.equal(isRefused(), false, 'there was no last aircraft')
  assert.deepEqual(await next('aircraft'), detected(ONE))

  // These do not mean that an aircraft has been loaded.
  for (const sign of [() => sim(0), () => sim(1), () => loaded('FlightLoaded'), () => flow(FlowEvent.TELEPORT_DONE)]) {
    sign()
    assert.equal(isRefused(), false)
  }

  const aircraft = { ...TWO }
  // The documentation does not say which events come in which case, so each of them is enough, and none is needed.
  const changes = [
    () => server.setAircraft(aircraft),
    () => loaded('AircraftLoaded'),
    () => flow(FlowEvent.FLT_LOADED),
    () => flow(FlowEvent.FLIGHT_START),
    () => {
      aircraft.title = 'Demo Three'
    },
  ]
  for (const change of changes) {
    change()
    await until(isRefused)
    assert.deepEqual(await next('aircraft'), detected(aircraft))
    assert.equal(isRefused(), false)
  }
})

test('in the main menu there is no aircraft, even while the simulator still names the last one', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  server.setAircraft(ONE)
  const { flow, loaded, sim } = captureSignals(t)
  const rounds = countRounds(t)
  const { all, next } = startBridge(t, { host: LOCALHOST, port })
  assert.deepEqual(await next('aircraft'), detected(ONE))
  for (const start of [() => flow(FlowEvent.FLIGHT_START), () => loaded('AircraftLoaded'), () => sim(1)]) {
    flow(FlowEvent.FLIGHT_END)
    flow(FlowEvent.BACK_TO_MAIN_MENU)
    assert.equal(all('aircraft').at(-1), null, 'the tablet is told at once')
    assert.equal(await next('aircraft'), null)
    // The menu has a flight of its own.
    flow(FlowEvent.FLT_LOADED)
    loaded('FlightLoaded')
    sim(0)
    await rounds(3)
    assert.equal(all('aircraft').at(-1), null)
    start()
    assert.deepEqual(await next('aircraft'), detected(ONE))
  }
})

const numbered = (name: string, count: number) => Array.from({ length: count }, (_, index) => `${name} ${index}`)

test('each watched variable is reported once, and afterwards only when it changes', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const current = {
    'A:INDICATED ALTITUDE,feet': 1234.5,
    'A:GENERAL ENG THROTTLE LEVER POSITION:2,percent': 40,
    'L:KNOB': -2,
    'L:NEVER WRITTEN': 0,
  }
  for (const [ref, value] of Object.entries(current)) if (value) server.set(ref, value)
  const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port })
  bridge.watch(Object.keys(current))
  assert.deepEqual(await next('values'), current)
  server.set('L:NOT WATCHED', 5)
  server.set('L:KNOB', 3)
  assert.deepEqual(await next('values'), { 'L:KNOB': 3 })
  server.set('A:INDICATED ALTITUDE,feet', 1235)
  assert.deepEqual(await next('values'), { 'A:INDICATED ALTITUDE,feet': 1235 })
  assert.deepEqual(all('problem'), [])
})

test('a new watch replaces the old one, even while values of the old one are under way', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const connection = captureConnection(t)
  const request = t.mock.method(SimConnectConnection.prototype, 'requestDataOnSimObject')
  const clear = t.mock.method(SimConnectConnection.prototype, 'clearDataDefinition')
  // More than one packet can hold. The second one arrives right after the watch has been replaced.
  const [old, refs] = [numbered('L:OLD', 600), numbered('L:NEW', 600)]
  for (const ref of old) server.set(ref, 9)
  const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port })
  bridge.watch(old)
  bridge.once('values', () => bridge.watch(refs))
  for (let packets = 0; packets < 3; packets++) await next('values')
  assert.deepEqual(Object.assign({}, ...all('values').slice(1)), Object.fromEntries(refs.map((ref) => [ref, 0])))
  // Each old request is ended right before its definition goes.
  const ended = request.mock.calls.filter(({ arguments: [, , , period] }) => period === Period.NEVER)
  assert.equal(ended.length, 2)
  assert.deepEqual(
    clear.mock.calls.map(({ arguments: [id], result }) => [id, result]),
    ended.map(({ arguments: [id], result = 0 }) => [id, result + 1]),
  )

  let packets = 0
  connection().on('simObjectData', ({ requestID }) => {
    if (requestID >= 32) packets++ // the ones below are for the title
  })
  server.set('L:OLD 1', 1)
  server.set('L:NEW 1', 1)
  assert.deepEqual(await next('values'), { 'L:NEW 1': 1 })
  assert.equal(packets, 1, 'the simulator has stopped to send the old ones')

  bridge.watch(['L:NEW 1'])
  assert.deepEqual(await next('values'), { 'L:NEW 1': 1 }, 'every watch gets the current values')
  bridge.watch([])
  server.set('L:NEW 1', 2)
  bridge.watch(['L:LAST'])
  assert.deepEqual(await next('values'), { 'L:LAST': 0 })
  server.set('L:LAST', 1)
  assert.deepEqual(await next('values'), { 'L:LAST': 1 })
})

test('more than 1000 variables are watched, and only the unknown ones are a problem', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const known = numbered('L:KNOB', 1200)
  for (const [index, ref] of known.entries()) server.set(ref, index)
  const unknown = ['A:FIRST UNKNOWN,number', 'A:LAST UNKNOWN,Bool']
  const request = t.mock.method(SimConnectConnection.prototype, 'requestDataOnSimObject')
  const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port })
  bridge.watch([unknown[0] as string, ...known, unknown[1] as string])
  for (let packets = 0; packets < 3; packets++) await next('values')
  assert.deepEqual(
    all('values').flatMap((values) => Object.entries(values)),
    known.map((ref, index) => [ref, index]),
  )
  assert.ok(all('values').every((values) => Object.keys(values).length <= 500))
  assert.deepEqual(
    all('problem'),
    unknown.map((ref) => ({ ref, message: `The simulator does not know ${ref}.` })),
  )
  for (const ref of ['L:KNOB 0', 'L:KNOB 700', 'L:KNOB 1199']) {
    server.set(ref, -1)
    assert.deepEqual(await next('values'), { [ref]: -1 })
  }
  // Pictures are still drawn while the simulator is paused, so this is the period that goes on.
  const watches = request.mock.calls.map(({ arguments: [, , ...how] }) => how).filter(([, , flags]) => flags)
  assert.deepEqual(
    watches,
    Array(3).fill([
      0,
      Period.VISUAL_FRAME,
      DataRequestFlag.DATA_REQUEST_FLAG_CHANGED | DataRequestFlag.DATA_REQUEST_FLAG_TAGGED,
    ]),
  )
})

test('a watch of nothing but unknown names does not disturb the next one', LIMIT, async (t) => {
  const { port } = await startSimulator(t)
  const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port })
  bridge.watch(['A:UNKNOWN,number'])
  await next('problem')
  bridge.watch(['L:KNOB'])
  assert.deepEqual(await next('values'), { 'L:KNOB': 0 })
  assert.equal(all('problem').filter(({ ref }) => ref).length, 1)
})

test('true is reported as 1, also when the simulator gives it as -1', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const { bridge, next } = startBridge(t, { host: LOCALHOST, port })
  const refs = ['A:LIGHT BEACON,Bool', 'A:LIGHT NAV,boolean', 'A:PLANE PITCH DEGREES,degrees', 'L:Bool']
  for (const ref of refs) server.set(ref, -1)
  bridge.watch(refs)
  assert.deepEqual(Object.values(await next('values')), [1, 1, -1, -1])
})

test('what is not a finite number is dropped', LIMIT, async (t) => {
  const { port } = await startSimulator(t)
  const connection = captureConnection(t)
  const request = t.mock.method(SimConnectConnection.prototype, 'requestDataOnSimObject')
  const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port })
  bridge.watch(['L:ONE', 'L:TWO', 'L:THREE'])
  await next('values')
  const requestID = request.mock.calls.find(({ arguments: [, , , , flags] }) => flags)?.arguments[0]
  const tell = (...values: number[]) => {
    const data = new RawBuffer(12 * values.length)
    for (const [id, value] of values.entries()) {
      data.writeInt32(id)
      data.writeFloat64(value)
    }
    // Microsoft's pages leave open whether the count is that of the values or of 8-byte pieces.
    const defineCount = values.length * 1.5
    connection().emit('simObjectData', { requestID, defineCount, data: new RawBuffer(data.getBuffer()) } as never)
  }
  tell(Number.NaN, Number.POSITIVE_INFINITY)
  tell(Number.NaN, 5, Number.NEGATIVE_INFINITY, 6)
  assert.deepEqual(all('values').slice(1), [{ 'L:TWO': 5 }])
})

test('a watch from before the connection counts for every new connection', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const { bridge, next } = startBridge(t, { host: LOCALHOST, port })
  bridge.watch(['L:KNOB'])
  for (const value of [1, 2]) {
    server.set('L:KNOB', value)
    await next('open')
    assert.deepEqual(await next('values'), { 'L:KNOB': value })
    server.dropClients()
  }
})

test('variables and events are written, and each one is announced to the simulator only once', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  server.set('A:TRANSPONDER CODE:1,bco16', 2000)
  const define = t.mock.method(SimConnectConnection.prototype, 'addToDataDefinition')
  const map = t.mock.method(SimConnectConnection.prototype, 'mapClientEventToSimEvent')
  const transmit = t.mock.method(SimConnectConnection.prototype, 'transmitClientEventEx')
  const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port })
  await next('open')
  const before = define.mock.callCount()
  const rows: [Action, value: number, numbers?: number[]][] = [
    [{ ref: 'L:KNOB', value: 2.5 }, 2.5],
    [{ ref: 'L:KNOB', value: -1 }, -1],
    [{ ref: 'L:KNOB' }, 0],
    [{ ref: 'A:TRANSPONDER CODE:1,bco16', value: 1200 }, 1200],
    [{ ref: 'K:AP_MASTER' }, 0, [0, 0, 0, 0, 0]],
    [{ ref: 'K:AP_VS_VAR_SET_ENGLISH', value: -1200 }, -1200, [-1200, 0, 0, 0, 0]],
    [{ ref: 'K:AP_VS_VAR_SET_ENGLISH', value: 99.6 }, 100, [100, 0, 0, 0, 0]],
    [{ ref: 'K:AXIS.TWO', args: [-16383.4, 1] }, -16383, [-16383, 1, 0, 0, 0]],
    [{ ref: 'K:AXIS.FIVE', args: [1, -2, 3.4, -4.6, -(2 ** 31)] }, 1, [1, -2, 3, -5, -(2 ** 31)]],
  ]
  for (const [action, value, numbers] of rows) {
    const write = once(server, 'write')
    bridge.execute(action)
    const [received, all] = await write
    assert.deepEqual([received, all], [{ ref: action.ref, value }, numbers])
  }
  assert.equal(define.mock.callCount() - before, 2)
  assert.equal(map.mock.callCount(), 4)
  // 1 is the highest priority, and the flag tells that it is a priority and not a group.
  for (const { arguments: sent } of transmit.mock.calls)
    assert.deepEqual(sent.slice(2, 4), [1, EventFlag.EVENT_FLAG_GROUPID_IS_PRIORITY])
  assert.deepEqual(all('values'), [], 'nobody watches them')
  assert.deepEqual(all('problem'), [])
})

test('an action without a connection is refused in plain words', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const { bridge, next } = startBridge(t, { host: LOCALHOST, port, timing: { retry: 60_000 } })
  const act = () => bridge.execute({ ref: 'L:KNOB', value: 1 })
  const isRefused = () => assert.throws(act, { message: 'TouchDeck is not connected to the simulator.' })
  isRefused()
  await next('open')
  act()
  server.dropClients()
  await next('closed')
  isRefused()
  bridge.stop()
  isRefused()
})

test('an action is not reported as a value, only what the simulator makes of it', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const { bridge, next } = startBridge(t, { host: LOCALHOST, port })
  bridge.watch(['L:KNOB'])
  await next('values')
  server.once('write', ({ ref }) => server.set(ref, 7))
  bridge.execute({ ref: 'L:KNOB', value: 1 })
  assert.deepEqual(await next('values'), { 'L:KNOB': 7 })
})

test('a refused action is one problem, and an unknown name is not sent again', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const connection = captureConnection(t)
  const map = t.mock.method(SimConnectConnection.prototype, 'mapClientEventToSimEvent')
  const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port })
  assert.equal(await next('aircraft'), null)

  const message = 'The simulator does not know A:UNKNOWN,number.'
  bridge.execute({ ref: 'A:UNKNOWN,number', value: 1 })
  assert.deepEqual(await next('problem'), { ref: 'A:UNKNOWN,number', message })
  assert.throws(() => bridge.execute({ ref: 'A:UNKNOWN,number', value: 1 }), { message })

  // The protocol server knows every event, so its answers are given here.
  const refuse = (exceptionName: 'NAME_UNRECOGNIZED' | 'DATA_ERROR', sendId: number) =>
    connection().emit('exception', { exception: Fault[exceptionName], exceptionName, sendId, index: 0 } as never)
  let write = once(server, 'write')
  bridge.execute({ ref: 'K:FLAPS_4' })
  await write
  const sendId = map.mock.calls[0]?.result as number
  refuse('NAME_UNRECOGNIZED', sendId)
  refuse('NAME_UNRECOGNIZED', sendId + 1)
  assert.deepEqual(await next('problem'), { ref: 'K:FLAPS_4', message: 'The simulator does not know K:FLAPS_4.' })
  assert.throws(
    () => bridge.execute({ ref: 'K:FLAPS_4' }),
    (error) => error instanceof BridgeError && /does not know/.test(error.message),
  )

  write = once(server, 'write')
  bridge.execute({ ref: 'K:XPNDR_SET', value: 9999 })
  await write
  const other = map.mock.calls[1]?.result as number
  refuse('DATA_ERROR', other + 1)
  refuse('DATA_ERROR', other + 1000)
  assert.deepEqual(await next('problem'), {
    ref: 'K:XPNDR_SET',
    message: 'The simulator refused K:XPNDR_SET (DATA_ERROR).',
  })
  write = once(server, 'write')
  bridge.execute({ ref: 'K:XPNDR_SET', value: 1200 })
  assert.deepEqual((await write)[0], { ref: 'K:XPNDR_SET', value: 1200 })

  // Another aircraft may know the name.
  server.setAircraft(ONE)
  server.set('A:UNKNOWN,number', 5)
  assert.deepEqual(await next('aircraft'), detected(ONE))
  write = once(server, 'write')
  bridge.execute({ ref: 'A:UNKNOWN,number', value: 1 })
  assert.deepEqual((await write)[0], { ref: 'A:UNKNOWN,number', value: 1 })
  assert.equal(all('problem').length, 3)
})

test('only the last 5000 packets are remembered for a refusal', LIMIT, async (t) => {
  const { port } = await startSimulator(t)
  const connection = captureConnection(t)
  const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port })
  await next('open')
  const write = t.mock.method(SimConnectConnection.prototype, 'setDataOnSimObject')
  for (const ref of ['L:OLD', ...Array<string>(5_000).fill('L:NEW')]) bridge.execute({ ref, value: 1 })
  for (const { result: sendId } of write.mock.calls.slice(0, 2))
    connection().emit('exception', { exception: Fault.ERROR, exceptionName: 'ERROR', sendId, index: 0 } as never)
  assert.deepEqual(all('problem'), [{ ref: 'L:NEW', message: 'The simulator refused L:NEW (ERROR).' }])
})

const LISTED: LoadedAircraft = { ...ONE, inputEvents: ['AIRLINER_Battery_1', 'AIRLINER_STROBE'] }

test('an input event is read, followed and written, in the spelling of the mapping', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  server.setAircraft(LISTED)
  server.set('B:AIRLINER_Battery_1', 1)
  const connection = captureConnection(t)
  const ask = t.mock.method(SimConnectConnection.prototype, 'getInputEvent')
  const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port, timing: { check: 5_000 } })
  const ref = 'B:Airliner_BATTERY_1'
  bridge.watch([ref])
  assert.deepEqual(await next('values'), { [ref]: 1 })
  server.set(ref, 0)
  assert.deepEqual(await next('values'), { [ref]: 0 })

  // The simulator does not tell a client about its own changes, so the bridge has to ask.
  const rows: [Action, value: number][] = [
    [{ ref, value: 0.5 }, 0.5],
    [{ ref }, 0],
  ]
  for (const [action, value] of rows) {
    const write = once(server, 'write')
    bridge.execute(action)
    assert.deepEqual((await write)[0], { ref: 'B:AIRLINER_Battery_1', value })
    assert.deepEqual(await next('values'), { [ref]: value })
  }
  const asked = ask.mock.callCount()
  await until(() => ask.mock.callCount() > asked)

  const write = once(server, 'write')
  bridge.execute({ ref: 'B:AIRLINER_STROBE', value: 2 })
  assert.deepEqual((await write)[0], { ref: 'B:AIRLINER_STROBE', value: 2 })

  server.setAircraft(LISTED)
  assert.deepEqual(
    await next('values'),
    { [ref]: 0 },
    'the first value after a reload counts, also when it is the same',
  )
  server.set(ref, 1)
  assert.deepEqual(await next('values'), { [ref]: 1 })

  bridge.watch(['L:KNOB'])
  assert.deepEqual(await next('values'), { 'L:KNOB': 0 })
  const tell = t.mock.fn()
  connection().on('subscribeInputEvent', tell)
  server.set(ref, 0)
  server.set('L:KNOB', 1)
  assert.deepEqual(await next('values'), { 'L:KNOB': 1 })
  assert.equal(tell.mock.callCount(), 0, 'the simulator has stopped to send it')
  assert.equal(all('values').length, 8)
  assert.deepEqual(all('problem'), [])
})

test('what an input event makes of an action is reported, even when it takes its time', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  server.setAircraft(LISTED)
  const connection = captureConnection(t)
  t.mock.method(SimConnectConnection.prototype, 'subscribeInputEvent', () => 0)
  const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port, timing: { check: 60_000 } })
  const ref = 'B:AIRLINER_STROBE'
  bridge.watch([ref])
  assert.deepEqual(await next('values'), { [ref]: 0 })
  server.once('write', () => server.set(ref, 0))
  bridge.execute({ ref, value: 1 })
  await once(connection(), 'getInputEvent')
  server.set(ref, 1)
  assert.deepEqual(await next('values'), { [ref]: 1 })
  assert.equal(all('values').length, 2)
})

test('a change that an input event does not announce is found a little later', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  server.setAircraft(LISTED)
  t.mock.method(SimConnectConnection.prototype, 'subscribeInputEvent', () => 0)
  const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port, timing: { list: 5_000 } })
  const ref = 'B:AIRLINER_STROBE'
  bridge.watch([ref, 'B:GONE'])
  await next('aircraft')
  for (const value of [0, 1, 0]) {
    server.set(ref, value)
    assert.deepEqual(await next('values'), { [ref]: value })
  }
  server.setAircraft({ ...OTHER, inputEvents: ['OTHER'] })
  await next('aircraft')
  assert.equal(all('values').length, 3)
  assert.deepEqual(all('problem'), [], 'a question about the aircraft that has just gone is no problem')
})

test('input events that appear late are found', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  server.setAircraft(LISTED)
  t.mock.method(SimConnectConnection.prototype, 'enumerateInputEvents', () => 0, { times: 2 })
  const subscribe = t.mock.method(SimConnectConnection.prototype, 'subscribeInputEvent')
  const connection = captureConnection(t)
  const rounds = countRounds(t)
  const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port })
  let lists = 0
  connection().on('inputEventsList', () => lists++)
  bridge.watch(['B:AIRLINER_STROBE'])
  await next('aircraft')
  assert.deepEqual(await next('values'), { 'B:AIRLINER_STROBE': 0 })
  // The list is read three times more, in case the simulator has added something to it.
  await until(() => lists === 3)
  await rounds(3)
  assert.equal(lists, 3)
  assert.equal(subscribe.mock.callCount(), 1)
  assert.equal(all('values').length, 1)
  assert.deepEqual(all('problem'), [])
})

test('the input events of the last aircraft are forgotten, also when their list arrives late', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  server.setAircraft(LISTED)
  const connection = captureConnection(t)
  const { bridge, next } = startBridge(t, { host: LOCALHOST, port })
  const list = once(connection(), 'inputEventsList')
  await next('aircraft')
  const [late] = await list
  bridge.execute({ ref: 'B:AIRLINER_STROBE' })
  server.setAircraft({ ...OTHER, inputEvents: ['OTHER'] })
  await next('aircraft')
  for (let lists = 0; lists < 2; lists++) {
    assert.throws(() => bridge.execute({ ref: 'B:AIRLINER_STROBE' }), /does not list B:AIRLINER_STROBE/)
    connection().emit('inputEventsList', late)
  }
})

test('input events that do not appear are one problem each, and the search goes on', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  server.setAircraft(LISTED)
  t.mock.method(SimConnectConnection.prototype, 'enumerateInputEvents', () => 0, { times: 8 })
  const timers = t.mock.method(globalThis, 'setTimeout').mock
  const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port })
  const ref = 'B:AIRLINER_STROBE'
  bridge.watch([ref, 'L:KNOB', 'B:GONE'])
  assert.deepEqual(await next('values'), { 'L:KNOB': 0 })
  await next('problem')
  const missing = (name: string) => ({ ref: name, message: `The simulator does not list ${name} for this aircraft.` })
  assert.deepEqual(all('problem'), [missing(ref), missing('B:GONE')])
  assert.deepEqual(await next('values'), { [ref]: 0 })
  assert.equal(all('problem').length, 2)
  // Only the first lists follow each other quickly.
  assert.equal(timers.calls.filter(({ arguments: [, ms] }) => ms === FAST.list).length, 5)
})

test('an action looks for its input event at once', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  server.setAircraft(LISTED)
  t.mock.method(SimConnectConnection.prototype, 'enumerateInputEvents', () => 0, { times: 1 })
  const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port, timing: { list: 60_000 } })
  const ref = 'B:AIRLINER_STROBE'
  bridge.watch([ref])
  await next('aircraft')
  assert.throws(() => bridge.execute({ ref, value: 1 }), /does not list B:AIRLINER_STROBE .* try again/)
  assert.deepEqual(await next('values'), { [ref]: 0 })
  bridge.execute({ ref, value: 1 })
  assert.deepEqual(await next('values'), { [ref]: 1 })
  assert.throws(() => bridge.execute({ ref: 'B:GONE' }), /does not list B:GONE/)
  assert.deepEqual(all('problem'), [])
})

test('an input event that holds no number is never asked for', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  server.setAircraft(LISTED)
  const ask = t.mock.method(SimConnectConnection.prototype, 'getInputEvent')
  const subscribe = t.mock.method(SimConnectConnection.prototype, 'subscribeInputEvent')
  const connection = captureConnection(t)
  const { bridge, next } = startBridge(t, { host: LOCALHOST, port })
  bridge.watch(['B:TEXT', 'B:NEWS'])
  const [{ requestID }] = await once(connection(), 'inputEventsList')
  const inputEventDescriptors = [
    { name: 'TEXT', inputEventIdHash: 1n, type: 1 },
    { name: 'NEWS', inputEventIdHash: 2n, type: 2 },
  ]
  connection().emit('inputEventsList', { requestID, inputEventDescriptors } as never)
  for (const ref of ['B:TEXT', 'B:NEWS'])
    assert.deepEqual(await next('problem'), { ref, message: `The simulator does not list ${ref} for this aircraft.` })
  assert.equal(subscribe.mock.callCount() + ask.mock.callCount(), 0)
  assert.throws(() => bridge.execute({ ref: 'B:TEXT' }), /does not list B:TEXT/)
})

test('without an aircraft or without input events there is nothing to list', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  const list = t.mock.method(SimConnectConnection.prototype, 'enumerateInputEvents')
  const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port })
  bridge.watch(['B:GONE'])
  assert.equal(await next('aircraft'), null)
  assert.throws(() => bridge.execute({ ref: 'B:GONE' }), /does not list B:GONE/)
  assert.equal(list.mock.callCount(), 0)
  // The simulator answers such a request with an exception.
  server.setAircraft(ONE)
  await next('problem')
  assert.deepEqual(all('problem'), [
    { ref: 'B:GONE', message: 'The simulator does not list B:GONE for this aircraft.' },
  ])
})

test('stop() may come from a listener, and nothing more is reported', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  server.setAircraft(LISTED)
  const before = timersAndSockets()
  for (const [event, refs] of [
    ['values', numbered('L:KNOB', 1200)],
    ['problem', ['A:UNKNOWN,number', 'A:UNKNOWN TOO,number']],
    ['problem', ['B:GONE', 'B:GONE_TOO']],
    ['aircraft', ['L:KNOB', 'B:AIRLINER_STROBE']],
  ] as const) {
    const { bridge, all, log } = startBridge(t, { host: LOCALHOST, port })
    bridge.watch([...refs])
    bridge.once(event, () => bridge.stop())
    await once(bridge, event)
    assert.equal(log.at(-1)?.[0], event)
    const reports = log.length
    await until(() => timersAndSockets() <= before)
    assert.equal(log.length, reports)
    assert.equal(all(event).length, 1)
  }
})

test('what the simulator sent before it noticed the stop is ignored', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  server.setAircraft(LISTED)
  const connection = captureConnection(t)
  const ask = t.mock.method(SimConnectConnection.prototype, 'getInputEvent')
  const look = t.mock.method(SimConnectConnection.prototype, 'requestSystemState')
  const { bridge, log, next } = startBridge(t, { host: LOCALHOST, port })
  bridge.watch(['B:AIRLINER_STROBE'])
  await next('values')
  bridge.stop()

  const [reports, active] = [log.length, timersAndSockets()]
  const [input, round] = [ask.mock.calls[0], look.mock.calls.at(-1)?.arguments[0] ?? 0]
  const late = connection() as EventEmitter
  late.emit('getInputEvent', { requestID: input?.arguments[0], value: 5 })
  late.emit('exception', { sendId: input?.result, exceptionName: 'ERROR' })
  late.emit('flowEvent', { flowEventID: FlowEvent.BACK_TO_MAIN_MENU })
  for (let rounds = 0; rounds < 2; rounds++) {
    late.emit('simObjectData', { requestID: round - 1, data: { readString256: () => OTHER.title } })
    late.emit('systemState', { requestID: round, dataString: OTHER.path })
  }
  assert.equal(log.length, reports)
  assert.equal(timersAndSockets(), active)
})

/** A value of an input event. The library throws at every type but 0 and 1. */
const ofType = (type: number) => packet(RecvID.ID_GET_INPUT_EVENT, 1, type, 0, 0)

const unreadable = (reason: string) => ({
  message: `TouchDeck could not read a message from the simulator (${reason}).`,
})
const mistake = (event: Event, reason = 'a mistake') => ({
  message: `TouchDeck made a mistake when it handled "${event}" (${reason}).`,
})

/** A listener with a mistake. Listeners that are added after it are not called, so next() cannot be used with it. */
const fail = () => {
  throw new Error('a mistake')
}

/** A simulator that sends what it is told, all in one piece. `knob` is a packet with the value 1 for L:KNOB. */
async function startSender(t: TestContext) {
  const request = t.mock.method(SimConnectConnection.prototype, 'requestDataOnSimObject')
  const { sockets, port } = await startRawServer(t, packet(RecvID.ID_OPEN, 'SunRise', ...VERSIONS))
  const started = startBridge(t, { host: LOCALHOST, port })
  started.bridge.watch(['L:KNOB'])
  await started.next('open')
  const id = request.mock.calls.find(({ arguments: [, , , , flags] }) => flags)?.arguments[0] ?? 0
  const knob = packet(RecvID.ID_SIMOBJECT_DATA, id, 0, id, 0, 1, 1, 1, 0, 0, 0x3ff00000)
  const send = (...packets: Buffer[]) => sockets.at(-1)?.write(Buffer.concat(packets))
  return { ...started, sockets, send, knob }
}

test('an error in a listener is one problem for each connection, and everything goes on', LIMIT, async (t) => {
  const { server, port } = await startSimulator(t)
  server.setAircraft(LISTED)
  const { bridge, all } = startBridge(t, { host: LOCALHOST, port })
  bridge.stop()
  for (const event of EVENTS) bridge.on(event, fail)
  bridge.watch(['L:KNOB', 'B:GONE'])
  bridge.start()
  // One mistake for every event, and what a timer reports.
  const messages = [
    'The simulator does not list B:GONE for this aircraft.',
    ...EVENTS.map((event) => mistake(event).message),
  ].sort()
  const reported = (from: number) =>
    all('problem')
      .slice(from, from + messages.length)
      .map(({ message }) => message)
  for (const [index, end] of [() => server.dropClients(), () => server.close()].entries()) {
    const start = index * messages.length
    await until(() => reported(start).length === messages.length - 1)
    server.set('L:KNOB', index + 1)
    await until(() => all('values').at(-1)?.['L:KNOB'] === index + 1)
    await end()
    await until(() => reported(start).length === messages.length)
    assert.deepEqual(reported(start).sort(), messages)
  }
  // From now on every attempt is refused, and the mistakes are not reported again.
  await until(() => all('closed').length >= 5)
  assert.deepEqual(reported(2 * messages.length), [mistake('connecting').message])
})

test('an error in a listener does no harm either when an attempt fails', LIMIT, async (t) => {
  const silent = await startRawServer(t)
  const other = await startRawServer(t, Buffer.alloc(12))
  // No answer in time, an answer that is no packet, and a port that does not exist.
  for (const port of [silent.port, other.port, 65536]) {
    const { bridge, all } = startBridge(t, { host: LOCALHOST, port, timing: { attempt: 50 } })
    bridge.on('closed', fail)
    await until(() => all('closed').length >= 4)
    bridge.stop()
    const isMistake = ({ message }: { message: string }) => message === mistake('closed').message
    assert.equal(all('problem').filter(isMistake).length, 1)
  }
})

test('whatever a listener throws is reported', LIMIT, async (t) => {
  const { bridge, all, send, knob } = await startSender(t)
  // The report of a mistake can fail as well. That is not reported, because it would never end.
  bridge.on('problem', ({ message }) => {
    throw new Error(message)
  })
  for (const [index, thrown] of [undefined, null, 'a text'].entries()) {
    bridge.once('values', () => {
      throw thrown
    })
    send(knob)
    await until(() => all('problem').length > index)
  }
  assert.deepEqual(
    all('problem'),
    ['undefined', 'null', 'a text'].map((reason) => mistake('values', reason)),
  )
})

test('a message that cannot be read is one problem, and the next one is read', LIMIT, async (t) => {
  const { all, next, send, knob } = await startSender(t)
  // Two reasons, twice each.
  const messages = [
    ofType(2),
    packet(RecvID.ID_SUBSCRIBE_INPUT_EVENT, 1, 0, 3, 0, 0),
    // A text of 32 bytes, the most that Microsoft allows. The library expects 256.
    packet(RecvID.ID_GET_INPUT_EVENT, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0),
    packet(RecvID.ID_EVENT, 1),
  ]
  for (const [index, message] of messages.entries()) {
    send(message, knob)
    assert.deepEqual(await next('values'), { 'L:KNOB': 1 })
    assert.equal(all('problem').length, index < 2 ? 1 : 2)
  }
  assert.deepEqual(all('problem')[0], unreadable('Unknown input event type: 2'))
  assert.match(all('problem')[1]?.message ?? '', /^TouchDeck could not read a message from the simulator \(Illegal/)
  assert.deepEqual(all('closed'), [])
})

test('a message that arrives in pieces is read as well', LIMIT, async (t) => {
  const { all, next, send, knob } = await startSender(t)
  // The first cut is inside the length.
  for (const cut of [2, 6, 30]) {
    send(ofType(0), knob.subarray(0, cut))
    await setTimeout(20)
    send(knob.subarray(cut))
    assert.deepEqual(await next('values'), { 'L:KNOB': 1 })
  }
  // A list of 10,000 input events, each with 76 bytes. No aircraft has as many.
  const list = Buffer.concat([packet(RecvID.ID_ENUMERATE_INPUT_EVENTS, 0, 10_000, 0, 1), Buffer.alloc(760_000)])
  list.writeUInt32LE(list.length)
  send(list.subarray(0, 100))
  await setTimeout(20)
  send(list.subarray(100), knob)
  assert.deepEqual(await next('values'), { 'L:KNOB': 1 })
  assert.deepEqual([...all('problem'), ...all('closed')], [])
})

test('the same fault again and again is reported once for each connection, whatever its numbers', LIMIT, async (t) => {
  const { sockets, all, next, send, knob } = await startSender(t)
  const faults = Array.from({ length: 1000 }, (_, index) => ofType(2 + (index % 100)))
  for (const connections of [1, 2]) {
    send(...faults, knob)
    await next('values')
    assert.deepEqual(all('problem'), Array(connections).fill(unreadable('Unknown input event type: 2')))
    sockets.at(-1)?.end()
    await next('open')
  }
})

test('what cannot be read after the end of a connection or after stop() is not reported', LIMIT, async (t) => {
  const { bridge, log, sockets, next, send, knob } = await startSender(t)
  send(packet(RecvID.ID_QUIT), ofType(2))
  await next('open')
  assert.deepEqual(
    log.map(([event]) => event),
    ['connecting', 'open', 'closed', 'connecting', 'open'],
  )
  bridge.once('values', () => {
    bridge.stop()
    fail()
  })
  send(knob, ofType(2))
  await once(sockets[1] as Socket, 'close')
  assert.deepEqual(log.at(-1), ['values', { 'L:KNOB': 1 }])
})

test('a length that cannot be right ends the connection, because nothing after it can be read', LIMIT, async (t) => {
  const { all, next, send, knob } = await startSender(t)
  // Zero, less than the header, negative, and so long that the rest would never arrive.
  for (const [index, length] of [0, 8, -8, 2 ** 20 + 1].entries()) {
    const wrong = Buffer.from(knob)
    wrong.writeInt32LE(length)
    send(wrong)
    assert.deepEqual(await next('closed'), { wasOpen: true, reason: 'The connection to the simulator was lost.' })
    assert.equal(all('problem').length, index + 1)
    await next('open')
  }
  send(knob)
  assert.deepEqual(await next('values'), { 'L:KNOB': 1 })
})

test('another program at the address ends the attempt, whatever it sends', LIMIT, async (t) => {
  // Read as the length of a packet: zero, less than its header, and negative as in the greeting of a Telnet server.
  for (const answer of ['000000000000000000000000', '080000000600000002000000', 'fffd18fffd20fffd23fffd27']) {
    const { sockets, port } = await startRawServer(t, Buffer.from(answer, 'hex'))
    const { bridge, all, next } = startBridge(t, { host: LOCALHOST, port })
    const { wasOpen, reason } = await next('closed')
    assert.equal(wasOpen, false)
    assert.match(reason, /^No simulator answers at /)
    await next('closed')
    assert.ok(sockets.length >= 2)
    assert.equal(all('problem').length, 1)
    bridge.stop()
  }
})

test('nothing above ended in an unhandled error or a warning', () => {
  assert.deepEqual(processProblems, [])
})
