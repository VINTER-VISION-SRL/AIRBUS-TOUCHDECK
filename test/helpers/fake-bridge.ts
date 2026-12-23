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
  execute({ ref, value, args = value === undefined ? [] : [value] }: Parameters<Bridge['execute']>[0]) {
    this.sent.push(args.length ? `${ref}=${args}` : ref)
  }
}
