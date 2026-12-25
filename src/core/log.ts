import { EventEmitter } from 'node:events'
import type { LogEntry } from '../shared/protocol.ts'

const HISTORY = 300

/** Structured log. Entries go to listeners (console, debug view); the last ones are kept for the debug view. */
class Log extends EventEmitter<{ entry: [LogEntry] }> {
  readonly history: LogEntry[] = []

  write(level: LogEntry['level'], area: string, msg: string, data?: Record<string, unknown>) {
    const entry: LogEntry = { t: Date.now(), level, area, msg, ...(data && { data }) }
    this.history.push(entry)
    if (this.history.length > HISTORY) this.history.shift()
    this.emit('entry', entry)
  }
}

export const log = new Log()

/**
 * Text from files, the simulator and the network can hold characters that a terminal obeys or that turn the text around.
 * They become question marks, line feeds as well.
 */
export const printable = (text: string) => text.replace(/[\p{Cc}\p{Cf}]/gu, '?')

export function formatEntry({ t, level, area, msg, data }: LogEntry): string {
  const time = new Date(t).toTimeString().slice(0, 8)
  return `${time} ${level.toUpperCase().padEnd(5)} ${area.padEnd(9)} ${msg}${data ? ` ${JSON.stringify(data)}` : ''}`
}
