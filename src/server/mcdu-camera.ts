import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Bridge } from '../bridge/bridge.ts'
import { Failure, SETTLE_MS } from './mcdu-open.ts'

const STATE = 'A:CAMERA STATE,enum'
const COCKPIT = 2
const TYPE = 'A:CAMERA VIEW TYPE AND INDEX:0,enum'
const INDEX = 'A:CAMERA VIEW TYPE AND INDEX:1,number'
/** The views that show a single instrument. An aircraft has about ten of them. */
const INSTRUMENTS = 2
const COUNT = `A:CAMERA VIEW TYPE AND INDEX MAX:${INSTRUMENTS},number`
const MOST = 20
const VALUES_MS = 5_000
/** Until the simulator has read what was sent. */
const SENT_MS = 200

/** Turns the pilot's view to one instrument after the other. It has a connection of its own only for that time. */
export function createCamera(connect: () => Bridge, wait: (ms: number) => Promise<unknown> = sleep) {
  /** The view that showed the screen of a unit the last time. */
  const good = new Map<string, number>()

  return async function* views(unit: string) {
    const bridge = connect()
    const now: Record<string, number> = {}
    bridge.on('values', (values) => Object.assign(now, values))
    bridge.watch([STATE, TYPE, INDEX, COUNT])
    bridge.start()
    const show = async (type: number, index: number) => {
      bridge.execute({ ref: TYPE, value: type })
      await wait(SENT_MS)
      bridge.execute({ ref: INDEX, value: index })
      await wait(SENT_MS)
    }
    try {
      await once(bridge, 'values', { signal: AbortSignal.timeout(VALUES_MS) }).catch(() => {
        const text = 'The simulator does not tell where its camera is. Turn it to the MCDU, then try again.'
        throw new Failure(text, { cause: 'unseen' })
      })
      if (now[STATE] !== COCKPIT) throw new Failure('Go into the cockpit in the simulator, then try again.')
      const { [TYPE]: type = 1, [INDEX]: index = 0, [COUNT]: count = 0 } = now
      const all = Array.from({ length: Math.min(count, MOST) }, (_, view) => view)
      const best = good.get(unit)
      let shown: number | undefined
      try {
        for (const view of new Set(best === undefined ? all : [best, ...all])) {
          await show(INSTRUMENTS, view)
          await wait(SETTLE_MS)
          shown = view
          yield
          // Nobody asks for a next view after a good one.
          shown = undefined
        }
      } finally {
        if (shown !== undefined) good.set(unit, shown)
        await show(type, index)
      }
    } finally {
      bridge.stop()
    }
  }
}
