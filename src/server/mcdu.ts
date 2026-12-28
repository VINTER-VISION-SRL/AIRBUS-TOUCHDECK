import { spawn } from 'node:child_process'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import type { log as sharedLog } from '../core/log.ts'
import type { OpenScreen, ScreenJob, Screens } from '../shared/mcdu.ts'
import type { ServerMessage } from '../shared/protocol.ts'
import { type Answer, type Cockpit, FAILED, Failure, openScreen } from './mcdu-open.ts'

/**
 * No aircraft of iniBuilds in MSFS 2024 but the A340 tells the text of its MCDU. The simulator can show the screen in a
 * window of its own ("pop out"), and Windows gives a picture of that window to a small helper, `mcdu-window.cs`.
 */
export interface McduWindows {
  list(): Promise<Screens>
  /** The picture in a window as a PNG file, or why there is none, in words for the user. */
  picture(id: string): Promise<Buffer | string>
  /** Begins to get the screen of a unit into a window. `list` tells how it goes on. */
  open(request: OpenScreen): void
  /** The cockpit as a JPEG file, after a screen was not found. */
  cockpit(): Buffer | undefined
  close(): void
}

const LIMITS = {
  /** The helper ends when nobody has asked for this long. */
  idle: 10_000,
  /** Until its first answer. Windows compiles it at each start. */
  first: 30_000,
  answer: 5_000,
  /** For the steps to a new window. The simulator needs some seconds to open it. */
  step: 15_000,
  /** After a failure, until the next start. */
  pause: 15_000,
  /** At the end of TouchDeck, for the answer that the helper is working on. */
  end: 2_000,
}

const REASONS: Record<string, string> = {
  minimised: 'The window with this screen is minimised on the PC.',
  gone: 'The window with this screen was closed on the PC.',
}

/** The one that is part of Windows. It needs no installation and can compile C#. */
export const POWERSHELL = join(process.env.SystemRoot ?? '', 'System32/WindowsPowerShell/v1.0/powershell.exe')

/** `program` is how the name of the simulator's process begins. `blind` is for tests of the second way to take pictures. */
export function windowsHelper(program = 'FlightSimulator', blind = false) {
  const script = [
    "$ProgressPreference = 'SilentlyContinue'",
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -LiteralPath $env:TOUCHDECK_MCDU -ReferencedAssemblies System.Drawing -IgnoreWarnings',
    `[TouchDeck.McduWindow]::Run('${program}', $${blind})`,
  ].join('; ')
  return {
    // Without the input format, PowerShell would read the questions itself.
    command: [POWERSHELL, '-NoLogo', '-NoProfile', '-NonInteractive', '-InputFormat', 'None', '-Command', script],
    env: {
      // A newer PowerShell leaves the path of its own modules here, and this one cannot load them.
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^psmodulepath$/i.test(name))),
      TOUCHDECK_MCDU: join(import.meta.dirname, 'mcdu-window.cs'),
    },
  }
}

interface Helper {
  command: string[]
  env?: NodeJS.ProcessEnv
}

/** Each answer is "<word> <length>", a line feed and so many bytes. */
async function* read(output: Readable): AsyncGenerator<Answer, undefined> {
  let rest = Buffer.alloc(0)
  for await (const chunk of output) {
    rest = Buffer.concat([rest, chunk])
    for (;;) {
      const [head, word = '', length] = /^(\w+) (\d+)\n/.exec(rest.toString('latin1', 0, 40)) ?? []
      if (!head || rest.length < head.length + Number(length)) break
      yield { word, body: rest.subarray(head.length, head.length + Number(length)) }
      rest = rest.subarray(head.length + Number(length))
    }
  }
}

function start({ command: [program = '', ...args], env }: Helper) {
  const child = spawn(program, args, { env, windowsHide: true })
  const said: string[] = []
  child.on('error', ({ message }) => said.push(message))
  child.stderr.on('data', (text) => said.push(String(text)))
  child.stdin.on('error', () => {})
  const ended = new Promise((resolve) => child.on('close', resolve))
  return { child, answers: read(child.stdout), said, ended }
}

/** The displays that TouchDeck can bring into a window of their own. */
const UNITS = ['mcdu1', 'mcdu2']

/** Reads what a tablet has sent to open a screen. Throws an error when it makes no sense. */
export function parseOpen(text: string): OpenScreen {
  const { unit, x, y, window } = JSON.parse(text)
  const isPart = (value: unknown) => typeof value === 'number' && value >= 0 && value <= 1
  const isWindow = window === undefined || (typeof window === 'string' && /^\d{0,20}$/.test(window))
  const isPlace = x === undefined && y === undefined ? true : isPart(x) && isPart(y)
  if (!UNITS.includes(unit) || !isWindow || !isPlace) throw new Error('This is no unit, window or place.')
  return { unit, x, y, window }
}

/** Without power all these values say so. Each one alone may mean something else. */
const COLD = ['elec.bat1', 'elec.bat2', 'elec.ac_ess_pwr']

/** What the pages must know about the aircraft before they ask for a screen by themselves. */
export function stateOf(messages: ServerMessage[]): Pick<Screens, 'ready' | 'cold'> {
  const ready = messages.some((message) => message.type === 'status' && message.state === 'AIRCRAFT_READY')
  const values = messages.find((message) => message.type === 'state')?.values
  return { ready, cold: ready && COLD.every((id) => values?.[id]?.value === 'OFF') }
}

/** Starts the helper at the first question and ends it when nobody asks any more. */
export function createMcduWindows(
  log: typeof sharedLog,
  aircraft: Cockpit,
  helper: Helper = windowsHelper(),
  limits = {},
): McduWindows {
  const { idle, first, answer, step, pause, end } = { ...LIMITS, ...limits }
  let running: ReturnType<typeof start> | undefined
  let closed = false
  let resting: NodeJS.Timeout | undefined
  let pausedUntil = 0
  let warned = ''
  const asked = new Map<string, Promise<Answer>>()
  let before: Promise<unknown> = Promise.resolve()

  let windows: NonNullable<Screens['windows']> = []
  const units = new Map<string, string>()
  const jobs = new Map<string, ScreenJob>()
  /** One screen after the other, because the PC has only one mouse. */
  let work: Promise<unknown> = Promise.resolve()
  let cockpit: Buffer | undefined
  let cockpits = 0

  const stop = () => {
    clearTimeout(resting)
    running?.child.kill()
    running = undefined
  }

  /** The tablets ask again and again, but nobody wants to read the same words again and again. */
  const fail = (why: string): Answer => {
    if (why !== warned && !closed) log.write('warn', 'mcdu', why)
    warned = why
    return { word: 'failed', body: Buffer.alloc(0) }
  }

  const exchange = async (question: string): Promise<Answer> => {
    if (closed || performance.now() < pausedUntil) return fail(warned)
    clearTimeout(resting)
    const limit = running ? (/^(list|shot)/.test(question) ? answer : step) : first
    running ??= start(helper)
    const { child, answers, said, ended } = running
    let late = false
    const timer = setTimeout(() => {
      late = true
      child.kill()
    }, limit)
    child.stdin.write(`${question}\n`)
    const next = async () => {
      for (;;) {
        const { value } = await answers.next()
        if (value?.word !== 'log') return value
        log.write('info', 'mcdu', String(value.body))
      }
    }
    const value = await next().catch(() => undefined)
    clearTimeout(timer)
    if (value) {
      resting = setTimeout(stop, idle)
      return value.word === 'error' ? fail(`No picture of the MCDU: ${value.body}`) : value
    }
    await ended
    stop()
    pausedUntil = performance.now() + pause
    const why = late ? 'It did not answer.' : said.join('').trim().replace(/\s+/g, ' ').slice(0, 500)
    return fail(`The helper for the pictures of the MCDU stopped. ${why}`)
  }

  const ask = (question: string) => {
    const same = asked.get(question)
    if (same) return same
    const own = before.then(() => exchange(question)).finally(() => asked.delete(question))
    asked.set(question, own)
    before = own
    return own
  }

  /** False when the helper does not work. */
  const findWindows = async () => {
    const { word, body } = await ask('list')
    if (word !== 'windows') return false
    windows = [...body.toString().matchAll(/^(\d+) (.*)$/gm)].map(([, id = '', title = '']) => ({ id, title }))
    for (const [unit, window] of units) if (!windows.some(({ id }) => id === window)) units.delete(unit)
    return true
  }

  const run = async ({ unit, x, y }: OpenScreen) => {
    const say = (text: string) => {
      jobs.set(unit, { running: true, text: `${text}\nDo not touch the mouse of the PC.` })
    }
    say('The PC looks for the screen.')
    try {
      const tap = x === undefined || y === undefined ? undefined : { x, y }
      if (!(await findWindows())) throw new Failure(FAILED)
      // Another tablet may have been faster.
      if (!units.has(unit)) units.set(unit, await openScreen(unit, tap, { ...aircraft, ask, say }))
      jobs.delete(unit)
    } catch (error) {
      const { message, picture, seen } = error as Failure
      if (picture) cockpit = picture
      jobs.set(unit, { running: false, text: message, ...(picture && { cockpit: ++cockpits }) })
      log.write('warn', 'mcdu', `Screen ${unit}: ${message}${seen && ` ${seen}`}`)
    }
  }

  return {
    async list() {
      // The helper has no time now, and the tablets want to know how the work goes on.
      const busy = [...jobs.values()].some(({ running }) => running)
      if (!busy && !(await findWindows())) return { problem: FAILED }
      const told = jobs.size > 0 && { jobs: Object.fromEntries(jobs) }
      return { windows, units: Object.fromEntries(units), ...aircraft.state?.(), ...told }
    },
    open(request) {
      const { unit, window } = request
      if (jobs.get(unit)?.running) return
      jobs.delete(unit)
      if (window === undefined) {
        jobs.set(unit, {
          running: true,
          text: 'The PC is busy with another screen.\nDo not touch the mouse of the PC.',
        })
        work = work.then(() => run(request))
        return
      }
      units.delete(unit)
      if (window) units.set(unit, window)
    },
    cockpit: () => cockpit,
    async picture(id) {
      const { word, body } = await ask(`shot ${id}`)
      return word === 'picture' ? body : (REASONS[word] ?? FAILED)
    },
    close() {
      closed = true
      clearTimeout(resting)
      if (!running) return
      const { child } = running
      // It ends by itself after its answer. In the middle of a click, the simulator would be left with a key held down.
      child.stdin.end()
      const late = setTimeout(() => child.kill(), end)
      child.on('close', () => clearTimeout(late))
    },
  }
}
