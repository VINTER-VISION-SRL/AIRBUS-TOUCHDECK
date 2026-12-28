import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import type { Bridge, BridgeEvents } from '../../src/bridge/bridge.ts'
import { createCamera } from '../../src/server/mcdu-camera.ts'

/** Plays the camera of the simulator: its state, the view of the pilot, and the number of instrument views. */
function simulator(state: number, count: number) {
  const done: string[] = []
  const connect = () => {
    const bridge = new EventEmitter<BridgeEvents>()
    let refs: string[] = []
    return Object.assign(bridge, {
      watch: (wanted: string[]) => {
        refs = wanted
      },
      start: () =>
        setImmediate(() => {
          const values = [state, 1, 4, count]
          bridge.emit('values', Object.fromEntries(refs.map((ref, i) => [ref, values[i] ?? 0])))
        }),
      stop: () => done.push('end'),
      execute: ({ ref, value }: { ref: string; value?: number }) =>
        done.push(`${ref.includes(':0') ? 'type' : 'view'} ${value}`),
    }) as Bridge
  }
  return { done, views: createCamera(connect, async () => {}) }
}

test('the camera shows each instrument and goes back to the old view', async () => {
  const { done, views } = simulator(2, 3)
  let seen = 0
  for await (const _ of views('mcdu1')) seen++
  assert.equal(seen, 3)
  const instruments = ['type 2', 'view 0', 'type 2', 'view 1', 'type 2', 'view 2']
  assert.deepEqual(done, [...instruments, 'type 1', 'view 4', 'end'])
})

test('the next search begins with the view that was good, for each unit', async () => {
  const { done, views } = simulator(2, 3)
  const until = async (unit: string, last: number) => {
    let seen = 0
    done.length = 0
    for await (const _ of views(unit)) if (++seen === last) break
    return done.filter((step) => step.startsWith('view')).join()
  }
  assert.equal(await until('mcdu1', 3), 'view 0,view 1,view 2,view 4')
  assert.equal(await until('mcdu1', 1), 'view 2,view 4')
  assert.equal(done.at(-1), 'end')
  assert.equal(await until('mcdu2', 2), 'view 0,view 1,view 4', 'the other unit has another place')
  assert.equal(await until('mcdu1', 9), 'view 2,view 0,view 1,view 4', 'a view that is no longer good')
})

test('outside the cockpit the camera stays where it is', async () => {
  const { done, views } = simulator(3, 3)
  await assert.rejects(async () => {
    for await (const _ of views('mcdu1')) assert.fail('It has moved.')
  }, /does not show the cockpit/)
  assert.deepEqual(done, ['end'])
})
