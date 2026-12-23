/**
 * Starts a built TouchDeck with the mock simulator, joins it like a tablet and waits for a live aircraft.
 * Usage: node scripts/smoke.ts dist/TouchDeck/TouchDeck.cmd
 */
import { spawn, spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import type { ServerMessage } from '../src/shared/protocol.ts'

const PORT = 8399
const [command, ...rest] = process.argv.slice(2)
if (!command) throw new Error('usage: node scripts/smoke.ts <program> [arguments]')

const windows = process.platform === 'win32'
const program = windows || command.includes('/') ? resolve(command) : command
const child = spawn(
  windows ? `"${program}"` : program,
  [...rest, '--mock', 'a320neo', '--no-open', '--port', String(PORT)],
  { stdio: ['ignore', 'inherit', 'inherit'], shell: windows },
)
const stop = () => (windows ? spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']) : child.kill())

const deadline = Date.now() + 30_000
async function join(): Promise<string> {
  const page = await fetch(`http://127.0.0.1:${PORT}/`)
  if (!page.ok || !(await page.text()).includes('<script')) throw new Error(`the page answered ${page.status}`)
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws`)
  let mode = ''
  let aircraft = ''
  return new Promise((done, fail) => {
    socket.onerror = () => fail(new Error('the WebSocket failed'))
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data) as ServerMessage
      if (message.type === 'hello') mode = message.mode
      if (message.type === 'aircraft') aircraft = message.aircraft?.name ?? ''
      if (message.type === 'status' && message.state === 'AIRCRAFT_READY') {
        socket.close()
        done(`${aircraft} is ready (${mode})`)
      }
    }
  })
}

let failed: unknown
while (Date.now() < deadline) {
  try {
    const result = await Promise.race([
      join(),
      new Promise<never>((_, fail) => setTimeout(() => fail(new Error('no aircraft in time')), 15_000)),
    ])
    console.log(`Smoke test passed: ${result}`)
    stop()
    process.exit(0)
  } catch (error) {
    failed = error
    await new Promise((next) => setTimeout(next, 500))
  }
}
console.error('Smoke test failed:', failed)
stop()
process.exit(1)
