/**
 * A simulator for people and tests that have no Microsoft Flight Simulator. The real bridge connects to it over the
 * SimConnect protocol, and the loaded aircraft reacts in the way that its own mapping describes.
 *
 * What a passing test proves is the plumbing: a request becomes the writes of the mapping, they cross the protocol, and
 * the variables that change come back as the position that was asked for. It does not prove that a mapping is right for
 * the real aircraft. A misspelt name, a wrong number or an event that the aircraft ignores works here just as well.
 */
import type { Aircraft } from '../core/aircraft.ts'
import { MockAircraft } from './aircraft.ts'
import { fenixKey, startFenixService } from './fenix.ts'
import { MockMcdu } from './mcdu.ts'
import { SimConnectServer, type SimWrite } from './simconnect-server.ts'

export interface MockSimulator {
  host: string
  port: number
  /** Loads the variant with this key, or no aircraft. Throws on an unknown key. */
  load(key: string | null): void
  /** The text on the screen of each MCDU. */
  screens(): Record<string, string>
  /** Where the simulated Fenix hands out these screens. */
  mcduService: string
  /** The raw number of a variable such as "L:INI_BAT1". One that nothing has set reads 0. */
  get(ref: string): number
  /** Changes this variable and nothing else. */
  set(ref: string, value: number): void
  /** Someone moves the control in the cockpit. Throws when the control or the value is unknown. */
  move(controlId: string, value: string | number): void
  /** Cuts every connection, as a crash of the simulator does. */
  dropClients(): void
  stop(): Promise<void>
}

/**
 * Starts a SimConnect server on 127.0.0.1 that behaves like a simulator with the given aircraft installed. `onWrite`
 * hears of everything that a client writes, as soon as the aircraft has reacted.
 */
export async function startMockSimulator(
  aircraft: Aircraft[],
  port = 0,
  onWrite?: (write: SimWrite, numbers?: number[]) => void,
): Promise<MockSimulator> {
  const server = new SimConnectServer('TouchDeck Mock Simulator')
  let loaded: MockAircraft | undefined
  let units: Record<string, MockMcdu> = {}
  const service = await startFenixService(() => Object.values(units).map(({ text }) => text))
  server.on('write', (write, numbers, before) => {
    loaded?.write(write, numbers, before)
    const [unit = '', key = ''] = fenixKey(write.ref) ?? /^L:INI_(MCDU[12])_(\w+)/.exec(write.ref)?.slice(1) ?? []
    const mcdu = units[unit.toLowerCase()]
    if (write.value && mcdu) {
      mcdu.press(key)
      service.changed()
    }
    onWrite?.(write, numbers)
  })
  return {
    host: '127.0.0.1',
    port: await server.listen(port),
    load(key) {
      const variant = aircraft.find((one) => one.key === key)
      if (!variant && key !== null) throw new Error(`There is no aircraft "${key}"`)
      loaded?.stop()
      loaded = variant && new MockAircraft(variant.controls, server)
      const inputEvents = [...(loaded?.refs ?? [])].filter((ref) => ref.startsWith('B:')).map((ref) => ref.slice(2))
      server.setAircraft(variant ? { ...variant.example, inputEvents } : null)
      loaded?.reset()
      units = { mcdu1: new MockMcdu(), mcdu2: new MockMcdu() }
      service.changed()
      if (loaded) server.set('A:SIM ON GROUND,Bool', 1)
    },
    mcduService: service.address,
    screens: () => Object.fromEntries(Object.entries(units).map(([unit, { text }]) => [unit, text])),
    get: (ref) => server.get(ref),
    set: (ref, value) => server.set(ref, value),
    move(controlId, value) {
      if (!loaded) throw new Error('No aircraft is loaded')
      loaded.move(controlId, value)
    },
    dropClients: () => server.dropClients(),
    async stop() {
      loaded?.stop()
      service.close()
      await server.close()
    },
  }
}
