import { spawn } from 'node:child_process'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import type { log as sharedLog } from '../core/log.ts'
import type { Screens } from '../shared/mcdu.ts'

/**
 * No aircraft of iniBuilds in MSFS 2024 but the A340 tells the text of its MCDU. The simulator can show the screen in a
 * window of its own ("pop out"), and Windows gives a picture of that window to a small helper, `mcdu-window.cs`.
 */
export interface McduWindows {
  list(): Promise<Screens>
  /** The picture in a window as a PNG file, or why there is none, in words for the user. */
  picture(id: string): Promise<Buffer | string>
  close(): void
}

const LIMITS = {
  /** The helper ends when nobody has asked for this long. */
  idle: 10_000,
  /** Until its first answer. Windows compiles it at each start. */
  first: 30_000,
  answer: 5_000,
  /** After a failure, until the next start. */
  pause: 15_000,
}

const FAILED = 'The pictures of the MCDU do not work. The TouchDeck window on the PC tells why.'
const REASONS: Record<string, string> = {
  minimised: 'The window with this screen is minimised on the PC. Open it again. Other windows may cover it.',
  gone: 'The window with this screen was closed on the PC.',
}

/** The one that is part of Windows. It needs no installation and can compile C#. */
export const POWERSHELL = join(process.env.SystemRoot ?? '', 'System32/WindowsPowerShell/v1.0/powershell.exe')

/** `program` is how the name of the simulator's process begins. */
export function windowsHelper(program = 'FlightSimulator') {
  const script = [
    "$ProgressPreference = 'SilentlyContinue'",
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -LiteralPath $env:TOUCHDECK_MCDU -ReferencedAssemblies System.Drawing -IgnoreWarnings',
    `[TouchDeck.McduWindow]::Run('${program}')`,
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

interface Answer {
  word: string
  body: Buffer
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

/** Starts the helper at the first question and ends it when nobody asks any more. */
export function createMcduWindows(log: typeof sharedLog, helper: Helper = windowsHelper(), limits = {}): McduWindows {
  const { idle, first, answer, pause } = { ...LIMITS, ...limits }
  let running: ReturnType<typeof start> | undefined
  let closed = false
  let resting: NodeJS.Timeout | undefined
  let pausedUntil = 0
  let warned = ''
  const asked = new Map<string, Promise<Answer>>()
  let before: Promise<unknown> = Promise.resolve()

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
    const limit = running ? answer : first
    running ??= start(helper)
    const { child, answers, said, ended } = running
    let late = false
    const timer = setTimeout(() => {
      late = true
      child.kill()
    }, limit)
    child.stdin.write(`${question}\n`)
    const { value } = await answers.next().catch(() => ({ value: undefined }))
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

  return {
    async list() {
      const { word, body } = await ask('list')
      if (word !== 'windows') return { problem: FAILED }
      const windows = [...body.toString().matchAll(/^(\d+) (.*)$/gm)]
      return { windows: windows.map(([, id = '', title = '']) => ({ id, title })) }
    },
    async picture(id) {
      const { word, body } = await ask(`shot ${id}`)
      return word === 'picture' ? body : (REASONS[word] ?? FAILED)
    },
    close() {
      closed = true
      stop()
    },
  }
}
