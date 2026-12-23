/**
 * Starts a built TouchDeck with the mock simulator, joins it like a tablet and waits for a live aircraft.
 * Usage: node scripts/smoke.ts dist/TouchDeck/TouchDeck.cmd
 */
import { spawn, spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { WebSocket } from 'ws'
import type { ServerMessage } from '../src/shared/protocol.ts'

const PORT = 8399
const PAGE = `http://127.0.0.1:${PORT}`
const [command, ...rest] = process.argv.slice(2)
if (!command) throw new Error('usage: node scripts/smoke.ts <program> [arguments]')

// Something that already answers here would pass the test in place of the new program.
if (await fetch(PAGE).catch(() => null)) throw new Error(`${PAGE} already answers. Stop that program first.`)

const windows = process.platform === 'win32'
const program = windows || command.includes('/') ? resolve(command) : command
const child = spawn(
  windows ? `"${program}"` : program,
  [...rest, '--mock', 'a320neo', '--no-open', '--port', String(PORT)],
  { stdio: ['ignore', 'inherit', 'inherit'], shell: windows },
)
const stop = () => (windows ? spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']) : child.kill())
child.on('exit', (code) => {
  console.error(`Smoke test failed: the program stopped with exit code ${code}.`)
  process.exit(1)
})

const deadline = Date.now() + 30_000
async function join(): Promise<string> {
  const page = await fetch(PAGE)
  if (!page.ok || !(await page.text()).includes('<script')) throw new Error(`the page answered ${page.status}`)
  // TouchDeck refuses a connection that does not come from its own page.
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { origin: PAGE })
  let mode = ''
  let ready = false
  let name: string | undefined
  return new Promise((done, fail) => {
    socket.on('error', fail)
    socket.on('message', (data) => {
      const message = JSON.parse(String(data)) as ServerMessage
      if (message.type === 'hello') mode = message.mode
      if (message.type === 'status') ready = message.state === 'AIRCRAFT_READY'
      if (message.type === 'aircraft') name = message.aircraft?.name
      // The name comes last when the aircraft was ready before this connection, otherwise first.
      if (!ready || !name) return
      socket.close()
      done(`${name} is ready (${mode})`)
    })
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
