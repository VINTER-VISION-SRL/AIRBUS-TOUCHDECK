import type { EventEmitter } from 'node:events'
import type { Detected } from '../shared/protocol.ts'

export interface BridgeEvents {
  /** A connection attempt started. */
  connecting: []
  open: [simulator: string]
  /** The link ended or an attempt failed. The bridge keeps trying until stop(). */
  closed: [info: { wasOpen: boolean; reason: string }]
  /** The loaded aircraft, or null when no flight is loaded. Repeated when the aircraft is reloaded. */
  aircraft: [detected: Detected | null]
  /** Changed variables only, keyed by reference. */
  values: [values: Record<string, number>]
  /** The simulator refused something. `ref` names the variable or event when it is known. */
  problem: [info: { ref?: string; message: string }]
}

/** The only door to a simulator. It knows variables and events, never aircraft or controls. */
export interface Bridge extends EventEmitter<BridgeEvents> {
  start(): void
  stop(): void
  /** Replaces the watched variables. The current value of each one is reported once, then on change. */
  watch(refs: string[]): void
  execute(action: { ref: string; value?: number }): void
}
