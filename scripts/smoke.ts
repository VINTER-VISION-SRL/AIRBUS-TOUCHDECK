/**
 * Starts TouchDeck twice and joins it like a tablet. With the mock simulator it moves a switch, without it TouchDeck
 * has to say whether it found a simulator.
 * Usage: node scripts/smoke.ts <folder of an unpacked package>
 *    or: node scripts/smoke.ts <program> [arguments]
 */
import { spawn, spawnSync } from 'node:child_process'
import { on, once } from 'node:events'
import { copyFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocket } from 'ws'
import type { Screens } from '../src/shared/mcdu.ts'
import type { AircraftView, ConnectionState, ControlState, ServerMessage } from '../src/shared/protocol.ts'

type Mode = 'mock' | 'simulator'

const windows = process.platform === 'win32'
const env = { ...process.env }
let [program = '', ...args] = process.argv.slice(2)
if (!program) throw new Error('usage: node scripts/smoke.ts <folder of an unpacked package, or a program> [arguments]')

const isPackage = statSync(program, { throwIfNoEntry: false })?.isDirectory()
if (isPackage && windows) {
  program = resolve(program, 'TouchDeck.cmd')
  // The users have no Node.js, so the package must not find the one of this computer.
  env.PATH = `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}`
} else if (isPackage) {
  args = [resolve(program, 'app/src/server/main.ts')]
  program = process.execPath
}

/** Starts the program and stops it as soon as the tablet has seen enough. */
async function visit(port: number, mode: Mode): Promise<string> {
  const page = `http://127.0.0.1:${port}`
  // Something that already answers here would pass the test in place of the new program.
  if (await fetch(page).catch(() => null)) throw new Error(`${page} already answers. Stop that program first.`)

  const all = [...args, '--no-open', '--port', String(port), ...(mode === 'mock' ? ['--mock', 'a320neo'] : [])]
  // Windows starts a .cmd file only through its shell.
  const child = windows
    ? spawn(`"${program}" ${all.join(' ')}`, { env, shell: true, stdio: ['ignore', 'inherit', 'inherit'] })
    : spawn(program, all, { stdio: ['ignore', 'inherit', 'inherit'] })
  const ended = once(child, 'exit').then(([code]) => {
    throw new Error(`The program stopped with exit code ${code}.`)
  })
  const late = delay(60_000, undefined, { ref: false }).then(() => {
    throw new Error('The tablet waited a whole minute.')
  })
  try {
    return await Promise.race([connect(page, mode), ended, late])
  } finally {
    if (windows) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'])
    else child.kill()
    await ended.catch(() => {})
  }
}

/** Opens both pages with everything they load, then waits for the aircraft, or for the news that there is none. */
async function connect(address: string, mode: Mode): Promise<string> {
  while (!(await fetch(address).catch(() => null))) await delay(250)
  for (const page of [`${address}/`, `${address}/connect`]) {
    const html = await (await fetch(page)).text()
    if (!html.includes('<script')) throw new Error(`${page} is not the page of TouchDeck`)
    for (const [, file = ''] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      const { status } = await fetch(new URL(file, page))
      if (status !== 200) throw new Error(`${file} answered ${status}`)
    }
  }

  // TouchDeck refuses a connection that does not come from its own page.
  const socket = new WebSocket(`${address.replace('http', 'ws')}/ws`, { origin: address })
  let state: ConnectionState = 'DISCONNECTED'
  let aircraft: AircraftView | null = null
  let epoch = 0
  let values: Record<string, ControlState> = {}
  let asked: { id: string; value: string | undefined } | undefined
  for await (const [data] of on(socket, 'message', { close: ['close'] })) {
    const message = JSON.parse(String(data)) as ServerMessage
    if (message.type === 'hello' && message.mode !== mode) throw new Error(`TouchDeck runs in ${message.mode} mode`)
    if (message.type === 'status') state = message.state
    if (message.type === 'aircraft') ({ aircraft, epoch } = message)
    if (message.type === 'state') values = { ...values, ...message.values }
    if (message.type === 'ack' && !message.ok) throw new Error(`${message.id}: ${message.message}`)

    // A simulator that runs on this PC is the real one, and a test must not touch it.
    if (mode === 'simulator') {
      if (state === 'DISCONNECTED' || state === 'CONNECTING') continue
      if (windows) {
        // The PC compiles the program that takes the pictures of the MCDU, so only a try shows whether it works.
        const { windows: found, problem } = (await (await fetch(`${address}/api/mcdu`)).json()) as Screens
        if (!found) throw new Error(problem)
      }
      return `Without the mock simulator: ${state}`
    }
    if (state !== 'AIRCRAFT_READY' || !aircraft) continue
    if (!asked) {
      const control = aircraft.controls.find(
        ({ id, type, guard, ops }) => type === 'toggle' && !guard && ops.includes('set') && values[id]?.value,
      )
      if (!control) throw new Error(`${aircraft.name} has no switch to try`)
      const { id, states } = control
      asked = { id, value: states?.find((name) => name !== values[id]?.value) }
      socket.send(JSON.stringify({ type: 'cmd', n: 1, epoch, op: 'set', ...asked }))
    } else if (values[asked.id]?.value === asked.value) {
      return `With the mock simulator: ${aircraft.name} is ready, ${asked.id} moved to ${asked.value}`
    }
  }
  throw new Error('TouchDeck ended the connection')
}

const seen = [await visit(8399, 'mock'), await visit(8398, 'simulator')]

if (isPackage && windows) {
  // After a double click nobody could read the message of an error if the window closed by itself.
  // Someone who starts TouchDeck.cmd inside the zip file gets this one file alone in a temporary folder.
  const alone = join(tmpdir(), 'TouchDeck.cmd')
  copyFileSync(program, alone)
  for (const command of [`"${program}" --port nonsense`, `"${alone}"`]) {
    const { status, stdout } = spawnSync(command, {
      env,
      shell: true,
      // Nobody can press a key here. An empty input lets it go on, and the time limit is there in case it does not.
      stdio: ['ignore', 'pipe', 'inherit'],
      timeout: 30_000,
      encoding: 'utf8',
    })
    console.log(stdout)
    // Windows says this in its own language, so the test needs an English one.
    if (status !== 1 || !stdout.includes('Press any key')) throw new Error(`${command} does not hold the window`)
  }
  rmSync(alone)
  seen.push('An error keeps the window open')
}
console.log(`Smoke test passed.\n${seen.join('\n')}`)
