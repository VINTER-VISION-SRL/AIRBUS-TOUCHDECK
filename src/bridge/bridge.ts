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
  /** The simulator refused something, or TouchDeck made a mistake. `ref` names the variable or event when it is known. */
  problem: [info: { ref?: string; message: string }]
}

/** Why the simulator cannot do it, in words that may be shown to the pilot. */
export class BridgeError extends Error {}

/** The only door to a simulator. It knows variables and events, never aircraft or controls. */
export interface Bridge extends EventEmitter<BridgeEvents> {
  start(): void
  /** Ends the link and every attempt. Only `closed` may be reported afterwards. */
  stop(): void
  /** Replaces the watched variables. The current value of each one is reported once, then on change. */
  watch(refs: string[]): void
  /**
   * A key event with several numbers, at most five, has them in `args` instead of `value`. It takes whole numbers, but
   * a requested number that was divided by the `scale` of its control may have a fraction.
   *
   * Throws a BridgeError when the action cannot be sent: no connection, a name that the simulator refused, an input
   * event that is not listed, or an aircraft that is still loading.
   */
  execute(action: { ref: string; value?: number; args?: number[] }): void
}
