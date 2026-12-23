import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { type TestContext, test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import type { Bridge, BridgeEvents } from '../../src/bridge/bridge.ts'
import { buildFamily } from '../../src/core/aircraft.ts'
import type { RawControl } from '../../src/core/mapping.ts'
import { type Command, Session } from '../../src/core/session.ts'
import type { ServerMessage } from '../../src/shared/protocol.ts'

class FakeBridge extends EventEmitter<BridgeEvents> implements Bridge {
  sent: string[] = []
  watched: string[] = []
  start() {
    this.emit('connecting')
  }
  stop() {}
  watch(refs: string[]) {
    this.watched = refs
  }
  execute({ ref, value }: { ref: string; value?: number }) {
    this.sent.push(value === undefined ? ref : `${ref}=${value}`)
  }
}

const place = { section: 'overhead', panel: 'P', confidence: 'high' } as const
const onOff = { OFF: 0, ON: 1 }
const controls = [
  { ...place, id: 'a.bat', label: 'BAT', type: 'korry', states: onOff, read: 'L:BAT', write: 'L:BAT' },
  {
    ...place,
    id: 'a.bcn',
    label: 'BEACON',
    type: 'toggle',
    states: onOff,
    read: 'L:BCN',
    write: { toggle: 'L:BCN_CMD=1' },
  },
  {
    ...place,
    id: 'a.hdg',
    label: 'HDG',
    type: 'rotary',
    value: { min: 0, max: 359 },
    read: 'L:HDG',
    write: { set: 'L:HDG', inc: 'L:HDG_CW=1' },
  },
  { ...place, id: 'a.test', label: 'TEST', type: 'button', write: ['L:TEST=1', 'wait:200', 'L:TEST=0'] },
] as RawControl[]
const pages = [{ section: 'overhead' as const, title: 'P', panels: ['P'] }]
const fleet = [
  ...buildFamily(
    {
      family: 'A320',
      variants: [{ key: 'a320', name: 'A320neo', match: [{ path: 'a320' }], example: { title: '', path: 'a320' } }],
      pages,
    },
    { controls },
  ),
  ...buildFamily(
    {
      family: 'A350',
      variants: [{ key: 'a350', name: 'A350-900', match: [{ path: 'a350' }], example: { title: '', path: 'a350' } }],
      pages,
    },
    { controls },
  ),
]
const A320 = { title: 'Airbus A320neo', path: 'SimObjects/a320/aircraft.cfg' }
const A350 = { title: 'Airbus A350-900', path: 'SimObjects/a350/aircraft.cfg' }
const OTHER = { title: 'Cessna 172', path: 'SimObjects/c172/aircraft.cfg' }

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const bridge = new FakeBridge()
  const session = new Session(bridge, fleet)
  const messages: ServerMessage[] = []
  session.on('message', (m) => messages.push(m))
  const last = <T extends ServerMessage['type']>(type: T) =>
    messages.findLast((m): m is Extract<ServerMessage, { type: T }> => m.type === type)
  const send = (id: string, op: Command['op'], value?: string | number, count?: number) => {
    const outcome = { result: undefined as boolean | string | undefined }
    session.command({ epoch: last('aircraft')?.epoch ?? 0, id, op, value, count }).then(
      (confirmed) => {
        outcome.result = confirmed
      },
      (error) => {
        outcome.result = error.code
      },
    )
    return outcome
  }
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 20) {
      t.mock.timers.tick(20)
      await flush()
    }
    await flush()
  }
  const ready = (detected = A320) => {
    session.start()
    bridge.emit('open', 'Test simulator')
    bridge.emit('aircraft', detected)
    bridge.emit('values', { 'L:BAT': 0, 'L:BCN': 0, 'L:HDG': 10 })
  }
  return { bridge, session, messages, last, send, pass, ready, state: () => last('status')?.state }
}

test('connection states follow the simulator', async (t) => {
  const { bridge, session, messages, last, pass, ready, state } = setup(t)
  session.start()
  assert.equal(state(), 'CONNECTING')
  bridge.emit('closed', { wasOpen: false, reason: 'refused' })
  assert.equal(state(), 'SIMULATOR_UNAVAILABLE')
  const before = messages.length
  bridge.emit('connecting')
  bridge.emit('closed', { wasOpen: false, reason: 'refused' })
  assert.equal(messages.length, before, 'silent retries must not make tablets flicker')

  bridge.emit('open', 'Test simulator')
  assert.equal(state(), 'CONNECTED')
  bridge.emit('aircraft', A320)
  assert.equal(state(), 'AIRCRAFT_LOADING')
  assert.deepEqual(bridge.watched, ['L:BAT', 'L:BCN', 'L:HDG'])
  bridge.emit('values', { 'L:BAT': 1 })
  assert.equal(state(), 'AIRCRAFT_READY')

  bridge.emit('closed', { wasOpen: true, reason: 'quit' })
  assert.equal(state(), 'RECONNECTING')
  await pass(10_000)
  assert.equal(state(), 'SIMULATOR_UNAVAILABLE')
  assert.equal(last('aircraft')?.aircraft, null)

  ready()
  assert.equal(state(), 'AIRCRAFT_READY')
  bridge.emit('aircraft', null)
  assert.equal(state(), 'CONNECTED')
})

test('sends full state once, then only what changed', (t) => {
  const { bridge, session, messages, last, ready } = setup(t)
  ready()
  assert.deepEqual(last('state')?.values, {
    'a.bat': { value: 'OFF' },
    'a.bcn': { value: 'OFF' },
    'a.hdg': { value: 10 },
  })
  bridge.emit('values', { 'L:BAT': 1, 'L:BCN': 0 })
  assert.deepEqual(last('state'), { type: 'state', epoch: 1, full: false, values: { 'a.bat': { value: 'ON' } } })
  const before = messages.length
  bridge.emit('values', { 'L:BAT': 1 })
  assert.equal(messages.length, before)
  const [, , full] = session.snapshot()
  assert.ok(full?.type === 'state' && full.full && full.values['a.bat']?.value === 'ON')
})

test('a command is confirmed by the simulator, never assumed', async (t) => {
  const { bridge, messages, send, pass, ready } = setup(t)
  ready()
  const before = messages.length
  const cmd = send('a.bat', 'set', 'ON')
  await pass(100)
  assert.deepEqual(bridge.sent, ['L:BAT=1'])
  assert.equal(cmd.result, undefined)
  assert.equal(messages.length, before, 'no state is sent before the simulator reports it')
  bridge.emit('values', { 'L:BAT': 1 })
  await pass(20)
  assert.equal(cmd.result, true)
})

test('reports when the aircraft does not react', async (t) => {
  const { send, pass, ready } = setup(t)
  ready()
  const cmd = send('a.bat', 'set', 'ON')
  await pass(2_100)
  assert.equal(cmd.result, 'NO_RESPONSE')
})

test('a fast double tap on a push-to-toggle control sends two presses', async (t) => {
  const { bridge, send, pass, ready } = setup(t)
  ready()
  const on = send('a.bcn', 'set', 'ON')
  await pass(60)
  const off = send('a.bcn', 'set', 'OFF')
  await pass(60)
  assert.deepEqual(bridge.sent, ['L:BCN_CMD=1', 'L:BCN_CMD=1'])
  bridge.emit('values', { 'L:BCN': 1 })
  await pass(20)
  assert.equal(off.result, undefined)
  bridge.emit('values', { 'L:BCN': 0 })
  await pass(20)
  assert.deepEqual([on.result, off.result], [true, true])
})

test('dragging a dial sends the first and the latest value, clicks are added up and paced', async (t) => {
  const { bridge, send, pass, ready } = setup(t)
  ready()
  for (const value of [11, 12, 13, 14, 15]) send('a.hdg', 'set', value)
  await pass(100)
  assert.deepEqual(bridge.sent, ['L:HDG=11', 'L:HDG=15'])
  bridge.sent = []
  send('a.hdg', 'inc', undefined, 3)
  await pass(20)
  assert.equal(bridge.sent.length, 1)
  await pass(200)
  assert.deepEqual(bridge.sent, ['L:HDG_CW=1', 'L:HDG_CW=1', 'L:HDG_CW=1'])
})

test('a running sequence stops when another aircraft is loaded', async (t) => {
  const { bridge, send, pass, ready } = setup(t)
  ready()
  const press = send('a.test', 'press')
  const set = send('a.bat', 'set', 'ON')
  await pass(20)
  bridge.sent = []
  bridge.emit('aircraft', A350)
  bridge.emit('values', { 'L:BAT': 0 })
  await pass(400)
  assert.deepEqual(bridge.sent, [], 'the release for the A320 must not reach the A350')
  assert.deepEqual([press.result, set.result], ['STALE_AIRCRAFT', 'STALE_AIRCRAFT'])
})

test('refuses commands that were meant for an earlier aircraft, a missing control or a lost link', async (t) => {
  const { bridge, session, send, pass, ready } = setup(t)
  ready()
  await assert.rejects(session.command({ epoch: 0, id: 'a.bat', op: 'set', value: 'ON' }), { code: 'STALE_AIRCRAFT' })
  await assert.rejects(session.command({ epoch: 1, id: 'nope', op: 'set', value: 'ON' }), { code: 'UNKNOWN_CONTROL' })
  await assert.rejects(session.command({ epoch: 1, id: 'a.bat', op: 'set', value: 'HALF' }), { code: 'BAD_VALUE' })
  const waiting = send('a.bat', 'set', 'ON')
  await pass(20)
  bridge.emit('closed', { wasOpen: true, reason: 'quit' })
  await pass(20)
  assert.equal(waiting.result, 'NOT_READY')
  await assert.rejects(session.command({ epoch: 1, id: 'a.bat', op: 'set', value: 'ON' }), { code: 'NOT_READY' })
  assert.deepEqual(bridge.sent, ['L:BAT=1'])
})

test('an unknown aircraft gets no controls until someone chooses one by hand', (t) => {
  const { bridge, session, last, ready, state } = setup(t)
  ready(OTHER)
  assert.equal(state(), 'AIRCRAFT_UNSUPPORTED')
  assert.deepEqual(last('status')?.detected, OTHER)
  session.select('a320')
  assert.equal(last('aircraft')?.aircraft?.manual, true)
  bridge.emit('aircraft', OTHER)
  assert.equal(last('aircraft')?.aircraft?.key, 'a320', 'a reload of the same aircraft keeps the choice')
  bridge.emit('aircraft', A350)
  assert.deepEqual([last('aircraft')?.aircraft?.key, last('aircraft')?.aircraft?.manual], ['a350', false])
  assert.throws(() => session.select('a320'), { code: 'UNSUPPORTED' })
})

test('passes on an error from the simulator', async (t) => {
  const { bridge, send, pass, ready } = setup(t)
  ready()
  const cmd = send('a.bat', 'set', 'ON')
  await pass(20)
  bridge.emit('problem', { ref: 'L:BAT', message: 'Name not recognised' })
  await pass(20)
  assert.equal(cmd.result, 'SIMULATOR_ERROR')
})
