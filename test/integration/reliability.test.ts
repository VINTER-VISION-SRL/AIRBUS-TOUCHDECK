/**
 * The bad moments of a flight: the simulator starts late, crashes, loses the connection or changes the aircraft while a
 * tablet is at work. Session, bridge and SimConnect protocol are the real ones, only the simulator is a mock.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { type TestContext, test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { SimConnectBridge } from '../../src/bridge/simconnect.ts'
import { type Aircraft, loadAircraft } from '../../src/core/aircraft.ts'
import { Session } from '../../src/core/session.ts'
import type { SimWrite } from '../../src/mock/simconnect-server.ts'
import { type MockSimulator, startMockSimulator } from '../../src/mock/simulator.ts'
import type { ControlState, Op, ServerMessage } from '../../src/shared/protocol.ts'

const demo = loadAircraft(join(import.meta.dirname, '../fixtures/aircraft')).aircraft
const [one, two] = ['demo-1', 'demo-2'].map((key) => demo.find((aircraft) => aircraft.key === key)) as [
  Aircraft,
  Aircraft,
]
const LIMIT = { timeout: 10_000 }

/** A simulator that keeps what clients write. `onWrite` may do harm in the middle of a command. */
async function startSimulator(
  t: TestContext,
  { port = 0, aircraft = demo, onWrite = (_count: number): unknown => 0 } = {},
) {
  const writes: SimWrite[] = []
  const simulator = await startMockSimulator(aircraft, port, (write) => onWrite(writes.push(write)))
  t.after(() => simulator.stop())
  return { simulator, writes }
}

/** TouchDeck without its web server, and what a tablet knows from the messages alone. */
function startTouchDeck(
  t: TestContext,
  port: number,
  { settle = 10, onMessage = (_session: Session, _message: ServerMessage) => {} } = {},
) {
  const timing = { retry: 20, settle, check: 50, list: 20, readBack: 20 }
  const session = new Session(new SimConnectBridge({ host: '127.0.0.1', port, timing }), demo)
  const tablet = {
    status: '',
    simulator: '',
    detected: {},
    key: '',
    epoch: 0,
    picture: {} as Record<string, ControlState>,
  }
  session.on('message', (message) => {
    if (message.type === 'status') {
      const { state: status, simulator, detected } = message
      Object.assign(tablet, { status, simulator, detected })
    }
    if (message.type === 'aircraft') Object.assign(tablet, { key: message.aircraft?.key ?? '', epoch: message.epoch })
    if (message.type === 'state') tablet.picture = { ...(message.full ? {} : tablet.picture), ...message.values }
    onMessage(session, message)
  })
  t.after(() => session.stop())
  session.start()
  const command = (id: string, op: Op, more: { value?: string | number; count?: number; epoch?: number } = {}) =>
    session.command({ epoch: tablet.epoch, id, op, ...more })
  return { session, tablet, command }
}

type TouchDeck = ReturnType<typeof startTouchDeck>

/** What is expected here takes a few milliseconds. */
async function until(isTrue: () => boolean) {
  const end = Date.now() + 5_000
  while (!isTrue()) {
    assert.ok(Date.now() < end, `This has not happened: ${isTrue}`)
    await setImmediate()
  }
}

/** The tablet can be used, and it shows exactly what the simulator has. */
const untilInStep = (tablet: TouchDeck['tablet'], { key, controls }: Aircraft, simulator: MockSimulator) =>
  until(
    () =>
      tablet.status === 'AIRCRAFT_READY' &&
      tablet.key === key &&
      [...controls].every(([id, control]) => isDeepStrictEqual(tablet.picture[id], control.state(simulator.get))),
  )

/** Every operation of every control of the first aircraft. */
async function refusesEverything(command: TouchDeck['command'], reason: RegExp | { code: string }) {
  // At the same time, because the state that refuses them does not last long.
  await Promise.all(
    [...one.controls.values()].flatMap(({ def }) =>
      def.ops.map((op) =>
        assert.rejects(command(def.id, op, op === 'set' ? { value: def.states?.[1] ?? def.value?.max } : {}), reason),
      ),
    ),
  )
}

const refs = (writes: SimWrite[]) => writes.map(({ ref }) => ref)

const timersAndSockets = () =>
  process.getActiveResourcesInfo().filter((name) => name === 'Timeout' || name.startsWith('TCPSocket')).length

test('the simulator starts after TouchDeck, and the aircraft after that', LIMIT, async (t) => {
  const { simulator: earlier } = await startSimulator(t)
  await earlier.stop()
  const { tablet, command } = startTouchDeck(t, earlier.port)
  await until(() => tablet.status === 'SIMULATOR_UNAVAILABLE')
  await assert.rejects(command('elec.bat1', 'set', { value: 'AUTO' }), { code: 'NOT_READY' })

  const { simulator, writes } = await startSimulator(t, { port: earlier.port })
  await until(() => tablet.status === 'CONNECTED')
  assert.equal(tablet.simulator, 'TouchDeck Mock Simulator', 'it must never look like a real one')
  simulator.load('demo-1')
  simulator.move('fcu.spd', 250)
  await untilInStep(tablet, one, simulator)
  assert.deepEqual(writes, [])
  assert.equal(await command('elec.bat1', 'set', { value: 'AUTO' }), true)
})

test('after a lost connection and after a crash the tablet shows what the simulator has now', LIMIT, async (t) => {
  const { simulator } = await startSimulator(t)
  simulator.load('demo-1')
  const { tablet, command } = startTouchDeck(t, simulator.port)
  await untilInStep(tablet, one, simulator)
  await command('elec.bat1', 'set', { value: 'AUTO' })
  await command('fcu.spd', 'set', { value: 300 })

  const { epoch } = tablet
  simulator.dropClients()
  simulator.move('fcu.spd', 250)
  await until(() => tablet.status === 'RECONNECTING')
  await assert.rejects(command('elec.bat1', 'set', { value: 'OFF' }), { code: 'NOT_READY' })
  await untilInStep(tablet, one, simulator)
  assert.equal(tablet.picture['elec.bat1']?.value, 'AUTO')
  await assert.rejects(command('elec.bat1', 'set', { value: 'OFF', epoch }), { code: 'STALE_AIRCRAFT' })

  simulator.dropClients()
  await simulator.stop()
  await until(() => tablet.status === 'RECONNECTING')
  const { simulator: restarted, writes } = await startSimulator(t, { port: simulator.port })
  restarted.load('demo-1')
  restarted.move('apu.master', 'ON')
  await untilInStep(tablet, one, restarted)
  assert.equal(tablet.picture['elec.bat1']?.value, 'OFF')
  assert.deepEqual(writes, [])
})

test('an aircraft that is loaded again is read anew, and a held button is released', LIMIT, async (t) => {
  const { simulator, writes } = await startSimulator(t)
  simulator.load('demo-1')
  const { tablet, command } = startTouchDeck(t, simulator.port)
  await untilInStep(tablet, one, simulator)
  await command('elec.bat1', 'set', { value: 'AUTO' })
  await command('elec.idg1', 'press')
  await until(() => simulator.get('L:DEMO_IDG1') === 1)

  const { epoch } = tablet
  simulator.load('demo-1')
  writes.length = 0
  await until(() => tablet.epoch !== epoch)
  await untilInStep(tablet, one, simulator)
  assert.equal(tablet.picture['elec.bat1']?.value, 'OFF')
  await assert.rejects(command('elec.bat1', 'set', { value: 'AUTO', epoch }), { code: 'STALE_AIRCRAFT' })
  await until(() => writes.length > 0)
  assert.deepEqual(writes, [{ ref: 'L:DEMO_IDG1', value: 0 }])
})

test('nothing that was meant for the last aircraft reaches the next one', LIMIT, async (t) => {
  const { simulator, writes } = await startSimulator(t, {
    onWrite: (count) => {
      if (count !== 3) return
      simulator.load('demo-2')
      simulator.set('L:DEMO_HDG_INC', 7)
    },
  })
  simulator.load('demo-1')
  // Long enough to see every refusal before TouchDeck is sure about the new aircraft, on a busy computer as well.
  const { tablet, command } = startTouchDeck(t, simulator.port, { settle: 1_000 })
  await untilInStep(tablet, one, simulator)
  const turning = command('fcu.hdg', 'inc', { count: 100 })
  const waiting = assert.rejects(command('fcu.hdg', 'push'))
  await assert.rejects(turning)
  await waiting
  assert.equal(tablet.key, 'demo-1', 'the new aircraft is not known yet')
  await refusesEverything(command, /still loading/)
  await untilInStep(tablet, two, simulator)
  assert.deepEqual(refs(writes), Array(3).fill('L:DEMO_HDG_INC'))
  assert.equal(simulator.get('L:DEMO_HDG_INC'), 7, 'the last aircraft of the mock does nothing either')

  assert.equal(await command('ped.arm', 'set', { value: two.controls.get('ped.arm')?.def.states?.[1] }), true)
  assert.equal(writes.length, 4)
})

test('without an aircraft nothing can be operated', LIMIT, async (t) => {
  const { simulator, writes } = await startSimulator(t, {
    onWrite: (count) => {
      if (count === 3) simulator.load(null)
    },
  })
  simulator.load('demo-1')
  const { tablet, command } = startTouchDeck(t, simulator.port)
  await untilInStep(tablet, one, simulator)
  await assert.rejects(command('fcu.hdg', 'inc', { count: 100 }), { code: 'NOT_READY' })
  await until(() => tablet.status === 'CONNECTED')
  assert.deepEqual([tablet.key, tablet.picture], ['', {}])
  await assert.rejects(command('elec.bat1', 'set', { value: 'AUTO' }), { code: 'NOT_READY' })

  simulator.load('demo-2')
  await untilInStep(tablet, two, simulator)
  assert.equal(writes.length, 3)
})

test('a command that is under way when the connection is lost is refused and never sent later', LIMIT, async (t) => {
  const { simulator, writes } = await startSimulator(t, {
    // The switch moves, but nobody hears of it.
    onWrite: () => writes.at(-1)?.ref === 'L:DEMO_BAT1' && simulator.dropClients(),
  })
  simulator.load('demo-1')
  const { tablet, command } = startTouchDeck(t, simulator.port)
  await untilInStep(tablet, one, simulator)
  const commands = [
    command('fcu.hdg', 'inc', { count: 100 }),
    command('fcu.hdg', 'push'),
    command('fcu.hdg', 'dec', { count: 100 }),
  ]
  await until(() => writes.length >= 3)
  commands.push(command('elec.bat1', 'set', { value: 'AUTO' }))
  await Promise.all(commands.map((one) => assert.rejects(one, { code: 'NOT_READY' })))
  const sent = writes.length
  assert.deepEqual(new Set(refs(writes)), new Set(['L:DEMO_HDG_INC', 'L:DEMO_BAT1']))

  await untilInStep(tablet, one, simulator)
  assert.equal(tablet.picture['elec.bat1']?.value, 'AUTO')
  // What is left of the old commands would come before this one, or between its clicks.
  await command('fcu.hdg', 'pull')
  await command('fcu.hdg', 'inc', { count: 5 })
  await until(() => writes.length >= sent + 6)
  assert.deepEqual(refs(writes).slice(sent), ['L:DEMO_HDG_PULL', ...Array(5).fill('L:DEMO_HDG_INC')])
})

test('an aircraft without a mapping is named, and nothing can be operated', LIMIT, async (t) => {
  const example = { title: 'Stranger', path: 'SimObjects\\Airplanes\\stranger\\aircraft.cfg' }
  const { simulator, writes } = await startSimulator(t, {
    aircraft: [...demo, { ...one, key: 'stranger', example }],
    onWrite: (count) => {
      if (count === 3) simulator.load('stranger')
    },
  })
  simulator.load('demo-1')
  const { tablet, command } = startTouchDeck(t, simulator.port)
  await untilInStep(tablet, one, simulator)
  await assert.rejects(command('fcu.hdg', 'inc', { count: 100 }))
  await until(() => tablet.status === 'AIRCRAFT_UNSUPPORTED')
  assert.deepEqual([tablet.detected, tablet.key, tablet.picture], [example, '', {}])
  await refusesEverything(command, { code: 'NOT_READY' })

  simulator.load('demo-2')
  await untilInStep(tablet, two, simulator)
  assert.equal(writes.length, 3)
})

test('stop() leaves nothing open, whatever is under way', LIMIT, async (t) => {
  const { simulator: closed } = await startSimulator(t)
  await closed.stop()
  const { simulator, writes } = await startSimulator(t, {
    // Somebody holds the switch, so a command for it is never confirmed.
    onWrite: () => simulator.move('elec.bat1', 'OFF'),
  })
  simulator.load('demo-1')
  const before = timersAndSockets()

  const states = ['CONNECTING', 'SIMULATOR_UNAVAILABLE', 'CONNECTED', 'AIRCRAFT_LOADING', 'AIRCRAFT_READY']
  for (const state of [...states, 'RECONNECTING']) {
    const { tablet } = startTouchDeck(t, state === 'SIMULATOR_UNAVAILABLE' ? closed.port : simulator.port, {
      onMessage: (session, message) => {
        if (message.type !== 'status') return
        if (message.state === state) session.stop()
        else if (message.state === 'AIRCRAFT_READY') simulator.dropClients()
      },
    })
    await until(() => tablet.status === 'DISCONNECTED' && timersAndSockets() <= before)
  }

  const { session, tablet, command } = startTouchDeck(t, simulator.port)
  await untilInStep(tablet, one, simulator)
  const commands = [
    command('elec.bat1', 'set', { value: 'AUTO' }),
    command('fcu.hdg', 'inc', { count: 100 }),
    command('fcu.hdg', 'push'),
  ]
  await until(() => writes.length >= 3)
  session.stop()
  await Promise.all(commands.map((one) => assert.rejects(one, { code: 'NOT_READY' })))
  await until(() => timersAndSockets() <= before)
})
