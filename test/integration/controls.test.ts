/**
 * Every control of every aircraft, both ways: session, bridge, SimConnect protocol, mock simulator and back.
 *
 * The mock aircraft reacts as the mapping says. So this shows that nothing gets lost or mixed up on the way, and not
 * that a mapping is right for the real aircraft.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, type TestContext, test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { SimConnectBridge } from '../../src/bridge/simconnect.ts'
import { type Aircraft, loadAircraft } from '../../src/core/aircraft.ts'
import { CommandError, type Control } from '../../src/core/mapping.ts'
import { Session } from '../../src/core/session.ts'
import { MockAircraft } from '../../src/mock/aircraft.ts'
import { keyOf } from '../../src/mock/simconnect-server.ts'
import { startMockSimulator } from '../../src/mock/simulator.ts'
import type { ControlState, Op } from '../../src/shared/protocol.ts'

const root = join(import.meta.dirname, '../..')
const families = ['test/fixtures/aircraft', 'config/aircraft']
  .map((folder) => join(root, folder))
  .filter((folder) => existsSync(folder))
  .map((folder) => loadAircraft(folder))
const installed = families.flatMap(({ aircraft }) => aircraft)

/** Only what fails takes this long. */
const LIMIT_MS = 5_000

/** What a write says, in the same words for one that is planned and for one that arrives. */
const textOf = (ref: string, numbers: number[]) => `${keyOf(ref)} = ${numbers.join(' ')}`

/** Operates every control in every way and moves it in the cockpit. Returns what goes wrong. */
async function sweep(t: TestContext, { key, controls }: Aircraft): Promise<string[]> {
  const failures: string[] = []
  /** What a tablet knows. It has nothing but the messages. */
  let status = ''
  let shown = { key: '', epoch: 0 }
  let picture: Record<string, ControlState> = {}
  /** The writes for the control that uses a variable or event at the moment. */
  const arrivals = new Map<string, string[]>()

  const checks = new Set<() => void>()
  const look = () => {
    for (const check of checks) check()
  }
  /** Only a message or a write can make it true, so it is asked again after each. */
  const until = (isTrue: () => boolean, problem: () => string) =>
    new Promise<void>((resolve, reject) => {
      const check = () => {
        if (!isTrue()) return
        checks.delete(check)
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(() => {
        checks.delete(check)
        // What changes twice between two reports causes no message.
        if (isTrue()) resolve()
        else reject(new Error(problem()))
      }, LIMIT_MS)
      checks.add(check)
      check()
    })

  const simulator = await startMockSimulator(installed, 0, ({ ref, value }, numbers = [value]) => {
    const text = textOf(ref, numbers)
    const list = arrivals.get(keyOf(ref))
    if (list) list.push(text)
    else failures.push(`Nobody has asked for ${text}`)
    look()
  })
  const timing = { settle: 10, list: 50, readBack: 20 }
  const bridge = new SimConnectBridge({ host: simulator.host, port: simulator.port, timing })
  const session = new Session(bridge, installed)
  t.after(async () => {
    session.stop()
    await simulator.stop()
  })
  bridge.on('problem', ({ message }) => failures.push(message))
  session.on('message', (message) => {
    if (message.type === 'status') status = message.state
    if (message.type === 'aircraft') shown = { key: message.aircraft?.key ?? '', epoch: message.epoch }
    if (message.type === 'state') picture = { ...(message.full ? {} : picture), ...message.values }
    look()
  })

  async function operate(control: Control, names: string[]) {
    const { ops, id, states, value: { min, max, step = 1, wrap = false, decimals = 4 } = {} } = control.def
    const low = min ?? 0
    const high = max ?? low + 1
    const middle = Number((low + Math.round((high - low) / step / 2) * step).toFixed(decimals))
    const stops = states ?? [low, middle, high]
    const bothWays = [...stops, ...stops.toReversed()]
    const isSame = (position: unknown, wanted: unknown) =>
      typeof wanted === 'number' ? Math.abs(Number(position) - wanted) < 0.51 * 10 ** -decimals : position === wanted
    /** Where the control goes from here. Only turning moves it, and not beyond its limits. */
    const next = (from: string | number | null, op: Op) => {
      if (op !== 'inc' && op !== 'dec') return from
      const turn = op === 'inc' ? 1 : -1
      if (states) return states[states.indexOf(String(from)) + turn] ?? from
      const [end, start] = turn > 0 ? [max, min] : [min, max]
      return isSame(from, end) ? (wrap ? start : end) : Number(from) + turn * step
    }

    const planned: string[] = []
    const arrived: string[] = []
    for (const name of names) arrivals.set(name, arrived)
    let doing = ''
    /** The aircraft has reacted to a write by the time it is seen here. */
    const position = () => control.state(simulator.get).value
    const shows = (wanted: unknown) =>
      until(
        () => isSame(picture[id]?.value, wanted),
        () => `the tablet shows ${picture[id]?.value}`,
      )
    const move = async (to: string | number) => {
      doing = `moved to ${to}`
      simulator.move(id, to)
      await shows(to)
    }
    const command = async (op: Op, value?: string | number) => {
      const from = position()
      doing = `${op} ${value ?? `from ${from}`}`
      const reads = control.refs.map(keyOf)
      let isDirect = false
      /** A counted write goes on from what the aircraft has now. */
      const counts = new Map<string, number>()
      for (const action of control.plan(op, value, picture[id]?.value ?? null)) {
        if ('wait' in action) continue
        const { ref, add } = action
        if (add !== undefined) counts.set(ref, (counts.get(ref) ?? simulator.get(ref) ?? 0) + add)
        const number = counts.get(ref) ?? action.value ?? 0
        const args = action.args ?? [number]
        // An event always has five whole numbers.
        planned.push(
          textOf(ref, ref.startsWith('K:') ? [0, 1, 2, 3, 4].map((i) => Math.round(args[i] ?? 0)) : [number]),
        )
        isDirect ||= reads.includes(keyOf(ref))
      }
      const isConfirmed = await session.command({ epoch: shown.epoch, id, op, ...(value !== undefined && { value }) })
      assert.equal(isConfirmed, op === 'set' && control.readable, 'confirmed')
      if (isConfirmed) assert.ok(isSame(picture[id]?.value, value), `the tablet shows ${picture[id]?.value}`)
      await until(
        () => arrived.length >= planned.length,
        () => `only ${arrived.length} of ${planned.length} writes arrived`,
      )
      // Where the mapping writes what the control reads, it alone decides what a button does to the position.
      if (op === 'set' || isDirect || !control.readable) return
      const wanted = next(from, op)
      assert.ok(isSame(position(), wanted), `the simulator goes to ${position()}`)
      await shows(wanted)
    }
    try {
      if (control.readable) for (const to of bothWays) await move(to)
      for (const op of ops) {
        if (op === 'set')
          for (const to of bothWays)
            await command(op, to).catch((error) => {
              // A mapping may leave out how to reach a position.
              if (!(error instanceof CommandError && error.code === 'UNSUPPORTED')) throw error
            })
        else if (control.readable && (op === 'inc' || op === 'dec'))
          for (const from of stops) {
            await move(from)
            await command(op)
          }
        else await command(op)
      }
      doing = 'writes'
      assert.deepEqual(arrived, planned)
    } catch (error) {
      failures.push(`${id} ${doing}: ${(error as Error).message}`)
    }
  }

  simulator.load(key)
  session.start()
  await until(
    () => status === 'AIRCRAFT_READY',
    () => `The session is still ${status}`,
  )
  assert.equal(shown.key, key)

  const lost = () => [...controls.values()].filter(({ def, readable }) => readable && picture[def.id]?.value == null)
  await until(
    () => lost().length === 0,
    () => `Without a position: ${lost().map(({ def }) => def.id)}`,
  )

  // All at once, but controls that share a variable or an event take turns.
  const turns = new Map<string, Promise<void>>()
  for (const control of controls.values()) {
    const names = [...new MockAircraft(new Map([[control.def.id, control]]), simulator).refs].map(keyOf)
    const turn = Promise.all(names.map((name) => turns.get(name))).then(() => operate(control, names))
    for (const name of names) turns.set(name, turn)
  }
  await Promise.all(turns.values())

  // Lights included, and also what no turn was about.
  const wrong = () =>
    [...controls.values()]
      .filter((control) => !isDeepStrictEqual(picture[control.def.id], control.state(simulator.get)))
      .map(({ def }) => def.id)
  await until(
    () => wrong().length === 0,
    () => '',
  ).catch(() => {
    for (const id of wrong()) failures.push(`${id}: the tablet ends with ${JSON.stringify(picture[id])}`)
  })
  return failures
}

test('no aircraft is left out because of a mistake in its files', () => {
  assert.deepEqual(
    families.flatMap(({ problems }) => problems),
    [],
  )
  assert.ok(installed.length > 0)
})

describe('every control works from the tablet and from the cockpit', { concurrency: true }, () => {
  for (const aircraft of installed)
    test(aircraft.key, async (t) => {
      assert.deepEqual(await sweep(t, aircraft), [])
    })
})
