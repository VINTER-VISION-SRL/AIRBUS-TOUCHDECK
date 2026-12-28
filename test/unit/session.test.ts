import assert from 'node:assert/strict'
import { type TestContext, test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { BridgeError } from '../../src/bridge/bridge.ts'
import { buildFamily, detectAircraft } from '../../src/core/aircraft.ts'
import { log } from '../../src/core/log.ts'
import type { RawControl } from '../../src/core/mapping.ts'
import { type Command, Session } from '../../src/core/session.ts'
import type { ServerMessage } from '../../src/shared/protocol.ts'
import { FakeBridge } from '../helpers/fake-bridge.ts'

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
    write: { set: 'L:HDG', inc: 'L:HDG_CW=1', dec: 'L:HDG_CCW=1' },
  },
  { ...place, id: 'a.test', label: 'TEST', type: 'button', write: ['L:TEST=1', 'wait:200', 'L:TEST=0'] },
  { ...place, id: 'a.horn', label: 'HORN', type: 'button', write: { press: 'L:HORN=1', release: 'L:HORN=0' } },
  { ...place, id: 'a.l', label: 'L', type: 'button', write: 'L:KEY_L=1' },
  { ...place, id: 'a.b', label: 'B', type: 'button', write: 'L:KEY_B=1' },
  { ...place, id: 'a.crank', label: 'CRANK', type: 'rotary', write: { inc: ['L:CRANK=1', 'wait:6000'] } },
  {
    ...place,
    id: 'a.valve',
    label: 'VALVE',
    type: 'button',
    write: { press: 'L:VALVE=1', release: ['wait:200', 'L:VALVE=0'] },
  },
  {
    ...place,
    id: 'a.ramp',
    label: 'RAMP',
    type: 'selector',
    states: { UP: 0, DOWN: 1 },
    write: { UP: 'K:RAMP={VALUE},1', DOWN: ['K:RAMP={VALUE},1', 'wait:4000'], push: 'L:RAMP_STOP=1' },
  },
] as RawControl[]
const pages = [{ section: 'overhead' as const, title: 'P', panels: ['P'] }]
const a320 = (controls: RawControl[]) =>
  buildFamily(
    {
      family: 'A320',
      variants: [{ key: 'a320', name: 'A320neo', match: [{ path: 'a320' }], example: { title: '', path: 'a320' } }],
      pages,
    },
    { controls },
  )
const fleet = [
  ...a320(controls),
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
const lost = { wasOpen: true, reason: 'quit' }

function setup(t: TestContext, aircraft = fleet) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const bridge = new FakeBridge()
  const session = new Session(bridge, aircraft)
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
  assert.deepEqual(bridge.watched, ['A:SIM ON GROUND,Bool', 'L:BAT', 'L:BCN', 'L:HDG'])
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

test('no tablet hears whether the aircraft stands on the ground, and no aircraft becomes ready by it', (t) => {
  const { bridge, session, messages, ready, state } = setup(t)
  session.start()
  bridge.emit('open', 'Test simulator')
  bridge.emit('aircraft', A320)
  const before = messages.length
  const answers = [undefined, 0, 1, 0].map((value) => {
    if (value !== undefined) bridge.emit('values', { 'A:SIM ON GROUND,Bool': value })
    return session.inTheAir
  })
  assert.deepEqual(answers, [false, true, false, true], 'without an answer nobody knows that it flies')
  assert.equal(messages.length, before)
  assert.equal(state(), 'AIRCRAFT_LOADING')

  ready()
  assert.equal(session.inTheAir, false, 'the next flight has to say it again')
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

test('keys typed on one panel arrive in that order, also when one comes twice', async (t) => {
  const { bridge, send, pass, ready } = setup(t)
  ready()
  for (const key of ['a.l', 'a.l', 'a.b', 'a.l']) send(key, 'press')
  await pass(200)
  assert.deepEqual(bridge.sent.splice(0), ['L:KEY_L=1', 'L:KEY_L=1', 'L:KEY_B=1', 'L:KEY_L=1'])

  send('a.test', 'press') // it takes 200 ms, and no key waits for that
  send('a.b', 'press')
  await pass(20)
  assert.deepEqual(bridge.sent, ['L:TEST=1', 'L:KEY_B=1'])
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
  bridge.sent = []
  for (const op of ['inc', 'dec', 'inc'] as const) send('a.hdg', op)
  await pass(200)
  assert.deepEqual(bridge.sent, ['L:HDG_CW=1', 'L:HDG_CCW=1', 'L:HDG_CW=1'], 'the two directions are not added up')
})

test('all numbers of a key event reach the bridge', async (t) => {
  const { bridge, send, pass, ready } = setup(t)
  const execute = t.mock.method(bridge, 'execute')
  ready()
  send('a.ramp', 'set', 'UP')
  await pass(20)
  assert.deepEqual(execute.mock.calls[0]?.arguments, [{ ref: 'K:RAMP', args: [0, 1] }])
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
  assert.throws(() => session.select('a999'), { code: 'BAD_VALUE' })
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

test('the pilot reads why the link refuses a command, but not a technical error', async (t) => {
  const { bridge, session, last, pass, ready } = setup(t)
  ready()
  const command = { epoch: last('aircraft')?.epoch ?? 0, id: 'a.bat', op: 'set', value: 'ON' } as const
  const refuse = (error: Error) => t.mock.method(bridge, 'execute', () => assert.fail(error))
  refuse(new BridgeError('The aircraft is still loading.'))
  const message = 'SIMULATOR_ERROR: The aircraft is still loading.'
  await assert.rejects(session.command(command), { code: 'SIMULATOR_ERROR', message })
  await pass(60)
  const technical = new Error('ECONNRESET at 0x1234')
  refuse(technical)
  await assert.rejects(session.command(command), (error) => error === technical)
})

test('a button that was held when the link broke is released once when the same aircraft is back', async (t) => {
  const { bridge, session, send, pass, ready } = setup(t)
  ready()
  for (const outage of [60, 10_100]) {
    bridge.sent = []
    send('a.horn', 'press')
    await pass(60)
    bridge.emit('closed', lost)
    const lifted = send('a.horn', 'release')
    await pass(outage)
    assert.deepEqual([lifted.result, bridge.sent], ['NOT_READY', ['L:HORN=1']])
    ready()
    await pass(60)
    assert.deepEqual(bridge.sent, ['L:HORN=1', 'L:HORN=0'])
  }

  // The gateway releases with the old epoch when a tablet is lost, a tablet with the new one when the finger is lifted.
  await assert.rejects(session.command({ epoch: 1, id: 'a.horn', op: 'release' }), { code: 'STALE_AIRCRAFT' })
  const late = send('a.horn', 'release')
  await pass(60)
  assert.equal(late.result, false)
  bridge.emit('closed', lost)
  ready()
  await pass(60)
  assert.deepEqual(bridge.sent, ['L:HORN=1', 'L:HORN=0'], 'released a second time')
})

test('a release that was cut off by a lost link is sent again', async (t) => {
  const { bridge, send, pass, ready } = setup(t)
  ready()
  send('a.valve', 'press')
  await pass(60)
  const release = send('a.valve', 'release')
  await pass(60)
  bridge.emit('closed', lost)
  await pass(300)
  assert.deepEqual([release.result, bridge.sent], ['NOT_READY', ['L:VALVE=1']])
  ready()
  await pass(300)
  assert.deepEqual(bridge.sent, ['L:VALVE=1', 'L:VALVE=0'])
})

test('no sequence that is broken off in a pause leaves its button down', async (t) => {
  const { bridge, session, send, pass, ready } = setup(t)
  const halfway = async () => {
    bridge.sent = []
    send('a.test', 'press')
    await pass(60)
    assert.deepEqual(bridge.sent, ['L:TEST=1'])
  }
  const up = async (when: string) => {
    assert.deepEqual(bridge.sent, ['L:TEST=1', 'L:TEST=0'], when)
    await pass(300)
    assert.equal(bridge.sent.length, 2, `${when}, only once`)
  }
  ready()
  await halfway()
  bridge.emit('closed', lost)
  await pass(300)
  ready()
  await up('when the same aircraft is back')

  await halfway()
  await pass(300)
  bridge.emit('closed', lost)
  ready()
  await up('when the sequence had come to its end')

  ready(OTHER)
  session.select('a320')
  bridge.emit('values', { 'L:BAT': 0 })
  await halfway()
  session.select('a350')
  await up('before another choice is made by hand')

  bridge.emit('values', { 'L:BAT': 0 })
  await halfway()
  session.stop()
  await up('when TouchDeck is closed')
})

test('a held button is forgotten when another aircraft is loaded', async (t) => {
  const { bridge, session, send, pass, ready } = setup(t)
  const holdAndLose = async () => {
    ready()
    send('a.horn', 'press')
    await pass(60)
    bridge.emit('closed', lost)
    bridge.sent = []
  }
  await holdAndLose()
  ready(A350)
  await pass(60)
  ready()
  await pass(60)
  assert.deepEqual(bridge.sent, [])

  await holdAndLose()
  ready(OTHER)
  session.select('a320')
  bridge.emit('values', { 'L:BAT': 0 })
  await pass(60)
  assert.deepEqual(bridge.sent, [], 'an unknown aircraft with the same controls is still another aircraft')
})

test('a choice by hand and a button held with it outlast a break of less than ten seconds', async (t) => {
  const { bridge, session, send, pass, ready, state } = setup(t)
  const holdAndLose = async (outage: number) => {
    send('a.horn', 'press')
    await pass(60)
    bridge.emit('closed', lost)
    await pass(outage)
    ready(OTHER)
    await pass(200) // past the ten seconds
  }
  ready(OTHER)
  session.select('a320')
  bridge.emit('values', { 'L:BAT': 0 })
  await holdAndLose(9_900)
  assert.deepEqual([state(), bridge.sent], ['AIRCRAFT_READY', ['L:HORN=1', 'L:HORN=0']])

  bridge.sent = []
  await holdAndLose(10_100)
  assert.deepEqual([state(), bridge.sent], ['AIRCRAFT_UNSUPPORTED', ['L:HORN=1']])
})

test('a choice by hand has to wait until the link is back', async (t) => {
  const { bridge, session, ready, state } = setup(t)
  ready(OTHER)
  session.select('a320')
  bridge.emit('closed', lost)
  for (const key of ['a350', null]) assert.throws(() => session.select(key), { code: 'NOT_READY' })
  assert.equal(state(), 'RECONNECTING')
  bridge.emit('open', 'Test simulator')
  for (const key of ['a350', null]) assert.throws(() => session.select(key), { code: 'NOT_READY' })
  assert.equal(state(), 'CONNECTED', 'the simulator has not named the aircraft yet')
})

test('a held button is released once before another choice is made by hand', async (t) => {
  const { bridge, session, send, pass, ready, state } = setup(t)
  ready(OTHER)
  const hold = async (ms: number) => {
    session.select('a320')
    bridge.emit('values', { 'L:BAT': 0 })
    bridge.sent = []
    send('a.horn', 'press')
    send('a.valve', 'press')
    await pass(ms)
  }
  // With 0 ms the pause after the press still runs. The release of the valve begins with a wait.
  for (const ms of [0, 60])
    for (const next of ['a350', 'a320', null]) {
      await hold(ms)
      session.select(next)
      assert.deepEqual(bridge.sent, ['L:HORN=1', 'L:VALVE=1', 'L:HORN=0', 'L:VALVE=0'], `${next} after ${ms} ms`)
      bridge.emit('values', { 'L:BAT': 0 })
      await pass(300)
      assert.equal(bridge.sent.length, 4, `${next} after ${ms} ms, later`)
    }

  await hold(60)
  bridge.emit('closed', lost)
  bridge.emit('open', 'Test simulator')
  bridge.emit('aircraft', OTHER)
  assert.equal(state(), 'AIRCRAFT_LOADING')
  session.select('a350')
  assert.deepEqual(bridge.sent, ['L:HORN=1', 'L:VALVE=1', 'L:HORN=0', 'L:VALVE=0'], 'while the aircraft loads')
})

test('another choice by hand works although a held button cannot be released', async (t) => {
  const { bridge, session, send, pass, ready, last } = setup(t)
  ready(OTHER)
  session.select('a320')
  bridge.emit('values', { 'L:BAT': 0 })
  send('a.horn', 'press')
  await pass(60)
  t.mock.method(bridge, 'execute', () => assert.fail(new BridgeError('The aircraft is still loading.')))
  session.select('a350')
  assert.equal(last('aircraft')?.aircraft?.key, 'a350')
  const line = 'a.horn was not released: The aircraft is still loading.'
  assert.ok(log.history.some(({ msg }) => msg === line))
})

test('a running sequence stops when the link breaks', async (t) => {
  const { bridge, send, pass, ready } = setup(t)
  ready()
  const press = send('a.test', 'press')
  await pass(20)
  bridge.emit('closed', lost)
  await pass(240)
  assert.deepEqual([press.result, bridge.sent], ['NOT_READY', ['L:TEST=1']])

  ready()
  const turn = send('a.crank', 'inc')
  await pass(20)
  bridge.emit('closed', lost)
  await pass(6_000)
  assert.equal(turn.result, 'NOT_READY', 'also when it breaks during a pause at the end')
  assert.ok(!log.history.some(({ msg }) => msg.startsWith('a.test was not released')), 'it has no release')
})

test('stop() ends a running series and stays stopped', async (t) => {
  const { bridge, session, send, pass, ready, state } = setup(t)
  const stop = t.mock.method(bridge, 'stop', () => void bridge.emit('closed', lost))
  ready()
  const moved = send('a.bat', 'set', 'ON')
  const turn = send('a.hdg', 'inc', undefined, 100)
  await pass(60)
  const { length } = bridge.sent
  session.stop()
  bridge.emit('closed', lost) // a socket may report its end only later
  await pass(10_100)
  assert.equal(stop.mock.callCount(), 1)
  assert.equal(bridge.sent.length, length)
  assert.deepEqual([moved.result, turn.result, state()], ['NOT_READY', 'NOT_READY', 'DISCONNECTED'])

  ready()
  bridge.emit('closed', lost)
  session.stop()
  await pass(10_100)
  assert.equal(state(), 'DISCONNECTED', 'the end of the ten seconds changes nothing any more')
})

test('at most five seconds of work wait for one control', async (t) => {
  const { bridge, send, pass, ready } = setup(t)
  ready()
  const results = (commands: ReturnType<typeof send>[]) => commands.map(({ result }) => result)

  const turns = [100, 100, 25, 1].map((count) => send('a.hdg', 'inc', undefined, count))
  await pass(9_000)
  assert.deepEqual(results(turns), [false, false, false, 'NOT_READY'])
  assert.equal(bridge.sent.length, 225)

  // The pauses inside a sequence count too: one runs and twenty wait.
  const presses = Array.from({ length: 25 }, () => send('a.test', 'press'))
  await pass(20)
  assert.equal(results(presses).indexOf('NOT_READY'), 21)

  // A step that takes longer than that by itself is fine, but nothing can wait behind it.
  const cranks = [2, 1, 1].map((count) => send('a.crank', 'inc', undefined, count))
  await pass(6_100)
  assert.deepEqual(results(cranks), ['NOT_READY', false, 'NOT_READY'])

  // A set that replaces a waiting one counts with its own length, not with that of the replaced one.
  send('a.ramp', 'set', 'UP')
  const stops = [1, 2].map(() => {
    send('a.ramp', 'set', 'UP')
    send('a.ramp', 'set', 'DOWN')
    return send('a.ramp', 'push')
  })
  await pass(20)
  assert.deepEqual(results(stops), [undefined, 'NOT_READY'])
})

test('a release is never refused because too much is waiting', async (t) => {
  const { bridge, send, pass, ready } = setup(t)
  ready()
  const presses = Array.from({ length: 130 }, () => send('a.horn', 'press'))
  const releases = Array.from({ length: 200 }, () => send('a.horn', 'release'))
  await pass(5_200)
  assert.equal(presses.at(-1)?.result, 'NOT_READY')
  assert.ok(
    releases.every(({ result }) => result === false),
    'releases that wait together count as one',
  )
  assert.deepEqual(bridge.sent.slice(-2), ['L:HORN=1', 'L:HORN=0'])
})

test('a count repeats turns only', async (t) => {
  const { bridge, send, pass, ready } = setup(t)
  ready()
  send('a.bcn', 'set', 'ON', 3)
  await pass(200)
  assert.deepEqual(bridge.sent, ['L:BCN_CMD=1'])
})

test('an aircraft that reports nothing is ready at once, because no value will ever come', async (t) => {
  const { bridge, session, messages, send, pass } = setup(t, a320(controls.filter(({ id }) => id === 'a.horn')))
  const load = () => {
    bridge.emit('open', 'Test simulator')
    bridge.emit('aircraft', A320)
  }
  session.start()
  load()
  assert.deepEqual(
    messages.flatMap((m) => (m.type === 'status' ? [m.state] : [])),
    ['CONNECTING', 'CONNECTED', 'AIRCRAFT_LOADING', 'AIRCRAFT_READY'],
  )
  send('a.horn', 'press')
  await pass(60)
  bridge.emit('closed', lost)
  load()
  await pass(60)
  assert.deepEqual(bridge.sent, ['L:HORN=1', 'L:HORN=0'], 'a button that was held is released here as well')
})

test('loading that takes 30 seconds says once what to do, and goes on waiting', async (t) => {
  const { bridge, session, messages, last, pass, state } = setup(t)
  session.start()
  bridge.emit('open', 'Test simulator')
  bridge.emit('aircraft', A320)
  await pass(20_000)
  bridge.emit('aircraft', A350)
  await pass(29_900)
  assert.equal(last('status')?.message, 'Loading A350-900…', 'the time starts again with every aircraft')
  await pass(200)
  assert.equal(state(), 'AIRCRAFT_LOADING')
  assert.match(last('status')?.message ?? '', /A350-900.*cockpit.*load the flight again/)
  assert.deepEqual(session.snapshot()[0], last('status'), 'a tablet that connects now is told as well')
  const before = messages.length
  await pass(60_000)
  assert.equal(messages.length, before)
  bridge.emit('values', { 'L:BAT': 0 })
  assert.equal(state(), 'AIRCRAFT_READY')
})

test('the words about slow loading never come when something else has happened meanwhile', async (t) => {
  const { bridge, session, messages, last, pass, state } = setup(t)
  session.start()
  bridge.emit('open', 'Test simulator')
  for (const [event, after] of [
    [() => bridge.emit('values', { 'L:BAT': 0 }), 'AIRCRAFT_READY'],
    [() => bridge.emit('aircraft', null), 'CONNECTED'],
    [() => bridge.emit('aircraft', OTHER), 'AIRCRAFT_UNSUPPORTED'],
    [() => bridge.emit('closed', lost), 'SIMULATOR_UNAVAILABLE'],
    [() => session.stop(), 'DISCONNECTED'],
  ] as const) {
    bridge.emit('aircraft', A320)
    assert.equal(state(), 'AIRCRAFT_LOADING')
    await pass(29_000)
    event()
    await pass(40_000)
    assert.equal(state(), after)
  }
  assert.ok(!messages.some((m) => m.type === 'status' && m.message.includes('load the flight again')))
  assert.equal(last('status')?.message, 'TouchDeck is not connected to the simulator.')
})

test('what comes before the packages in a path stays in the core, because it can name a person', (t) => {
  const { bridge, session, messages, last } = setup(t)
  session.start()
  bridge.emit('open', 'Test simulator')
  const plane = 'SimObjects\\Airplanes\\A320\\presets\\official\\a320\\config\\aircraft.cfg'
  const roaming = 'C:\\Users\\Anna\\AppData\\Roaming\\Microsoft Flight Simulator 2024'
  for (const [before, kept] of [
    ['', plane],
    [`${roaming}\\Packages\\`, `Community\\maker-aircraft\\${plane}`],
    ['C:\\Users\\Community\\Anna\\', `Community\\maker-aircraft\\${plane}`],
    ['D:\\Anna\\', `Official2024\\Steam\\maker-aircraft\\content\\${plane}`],
    ['c:\\users\\anna\\packages\\', `streamedpackages\\maker-aircraft\\content\\${plane.toLowerCase()}`],
    ['.\\LocalState\\', `streamedpackages\\maker-aircraft\\content\\${plane}`],
    ['E:/Anna/', plane.replaceAll('\\', '/')],
    ['E:/Anna/', `Community/maker-aircraft/${plane.replaceAll('\\', '/')}`],
    ['E:\\Anna\\a320\\', 'aircraft.cfg'],
  ] as const) {
    bridge.emit('aircraft', { title: 'A320', path: before + kept })
    assert.equal(last('aircraft')?.aircraft?.key, 'a320', `${before + kept} is recognised with the complete path`)
    assert.deepEqual(last('status')?.detected, { title: 'A320', path: kept })
    assert.deepEqual(session.snapshot()[0], last('status'))
    if (kept !== 'aircraft.cfg') assert.ok(detectAircraft(fleet, { title: 'A320', path: kept }), 'enough for a report')
  }
  bridge.emit('aircraft', { ...OTHER, path: `${roaming}\\c172.cfg` })
  session.select('a320')
  bridge.emit('aircraft', { ...OTHER, path: `${roaming}\\c172.cfg` })
  assert.equal(last('aircraft')?.aircraft?.manual, true, 'a reload of the same aircraft keeps the choice')
  assert.doesNotMatch(JSON.stringify([messages, log.history]), /anna/i)
})
