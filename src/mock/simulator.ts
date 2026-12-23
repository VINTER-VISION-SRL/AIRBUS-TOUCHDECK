import type { Aircraft } from '../core/aircraft.ts'

export interface MockSimulator {
  host: string
  port: number
  /** Loads the variant with this key, or no aircraft. Throws on an unknown key. */
  load(key: string | null): void
  stop(): Promise<void>
}

/** Starts a SimConnect server on 127.0.0.1 that behaves like a simulator with the given aircraft installed. */
export async function startMockSimulator(_aircraft: Aircraft[]): Promise<MockSimulator> {
  throw new Error('Mock simulator is not implemented yet')
}
