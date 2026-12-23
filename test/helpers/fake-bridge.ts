import { EventEmitter } from 'node:events'
import type { Bridge, BridgeEvents } from '../../src/bridge/bridge.ts'

export class FakeBridge extends EventEmitter<BridgeEvents> implements Bridge {
  sent: string[] = []
  watched: string[] = []
  start() {
    this.emit('connecting')
  }
  stop() {}
  watch(refs: string[]) {
    this.watched = refs
  }
  execute({ ref, value }: { ref: string; value?: number }) {
    this.sent.push(value === undefined ? ref : `${ref}=${value}`)
  }
}
