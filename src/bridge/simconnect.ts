import { EventEmitter } from 'node:events'
import type { Bridge, BridgeEvents } from './bridge.ts'

export interface SimConnectOptions {
  /** Leave both out to find a simulator on this PC. */
  host?: string
  port?: number
}

/** Placeholder until the SimConnect bridge lands; keeps the contract compiling. */
export class SimConnectBridge extends EventEmitter<BridgeEvents> implements Bridge {
  constructor(_options: SimConnectOptions = {}) {
    super()
  }
  start(): void {}
  stop(): void {}
  watch(): void {}
  execute(): void {
    throw new Error('SimConnect bridge is not implemented yet')
  }
}
