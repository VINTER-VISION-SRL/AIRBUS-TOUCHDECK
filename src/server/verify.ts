import { once } from 'node:events'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import type { Session } from '../core/session.ts'
import {
  type Check,
  checklist,
  type Kind,
  kindOf,
  NOT_PUT_BACK,
  nameOf,
  readyAircraft,
  type VerifyReport,
  VerifyStopped,
  verify,
} from '../core/verify.ts'
import type { ControlDef, ServerMessage } from '../shared/protocol.ts'

interface VerifyRun {
  mode: VerifyReport['mode']
  version: string
  reportsDir: string
  input?: NodeJS.ReadableStream
  output?: NodeJS.WritableStream
  /** Does the same as Ctrl+C. */
  signal?: AbortSignal
}

type Found = NonNullable<ReturnType<typeof readyAircraft>>

const MOCK = 'This is the MOCK SIMULATOR. The result says nothing about the real aircraft.'

const MEANINGS = {
  SEEN: 'you saw it in the cockpit',
  OK: 'the simulator reported it, but nobody confirmed it in the cockpit',
  'NOT SEEN': 'you did not see it in the cockpit',
  FAILED: 'the simulator did not react as expected. Was it paused?',
  'BY HAND': 'TouchDeck cannot tell, please try it yourself',
  SKIPPED: 'not touched, see the reason above',
}

const ANSWERS: Record<string, boolean | 'repeat' | undefined> = {
  y: true,
  n: false,
  r: 'repeat',
  s: undefined,
  q: undefined,
}

function wordFor({ result, seen }: Check): keyof typeof MEANINGS {
  if (result === 'fail') return 'FAILED'
  if (seen !== undefined) return seen ? 'SEEN' : 'NOT SEEN'
  return ({ pass: 'OK', manual: 'BY HAND', skipped: 'SKIPPED' } as const)[result]
}

const cannotSave = (error: Error): never => {
  throw new Error(`TouchDeck cannot save the report: ${error.message}`, { cause: error })
}

/** Never replaces an older report. Returns the path of the new one. */
async function save(dir: string, name: string, report: VerifyReport): Promise<string> {
  for (let n = 1; ; n++) {
    const path = resolve(dir, `${name}${n > 1 ? `-${n}` : ''}.json`)
    try {
      await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' })
      return path
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

/**
 * Checks the controls of the loaded aircraft in a conversation with the person at the terminal and writes the report.
 * The session must be started. Resolves to the exit code: 0 when it was cancelled or nothing failed, otherwise 1.
 */
export async function runVerify(
  session: Session,
  { mode, version, reportsDir, input = process.stdin, output = process.stdout, signal }: VerifyRun,
): Promise<number> {
  const say = (...lines: string[]) => {
    // Some of the text comes from the simulator. It must not control the terminal.
    for (const line of lines) output.write(`${line.replace(/\p{Cc}/gu, '?')}\n`)
  }
  const stop = new AbortController()
  const quit = AbortSignal.any(signal ? [signal, stop.signal] : [stop.signal])
  const rl = createInterface({ input, output })
  rl.on('close', () => stop.abort())
  // The window was closed. A control may still have to be put back, and the report has to be saved.
  for (const stream of [rl, output]) stream.on('error', () => stop.abort())
  rl.on('SIGINT', () => {
    say('', 'Stopping. If a control is being moved, it is put back first.')
    stop.abort()
  })
  // An input that ended before does not close the interface.
  if (!input.readable) stop.abort()

  /** Asks until the answer is one of `keys`. Undefined when the person stops or the input ends. */
  async function choose(question: string, keys: string[]): Promise<string | undefined> {
    for (;;) {
      const answer = await rl.question(question, { signal: quit }).catch(() => undefined)
      const key = answer?.trim().toLowerCase()
      if (key === undefined || keys.includes(key)) return key
    }
  }

  async function waitForAircraft(): Promise<Found | undefined> {
    let last = ''
    const show = (m?: ServerMessage) => {
      if (m?.type !== 'status' || m.message === last) return
      last = m.message
      say(last)
    }
    show(session.snapshot()[0])
    session.on('message', show)
    while (!quit.aborted && !readyAircraft(session)) await once(session, 'message', { signal: quit }).catch(() => {})
    session.off('message', show)
    return readyAircraft(session)
  }

  function menu({ aircraft, detected }: Found) {
    const list = checklist(aircraft)
    const count = (kind: Kind) => list.filter((control) => kindOf(control) === kind).length
    say(
      '',
      `Found: ${aircraft.name} ("${detected.title}") with ${list.length} controls.`,
      '',
      'WARNING: The switches in the cockpit will really move. Before you start:',
      '  - Park the aircraft, set the parking brake and switch the engines off.',
      '  - Switch external power or the APU on, so that lights and displays work.',
      '  - Do not use a flight that you want to keep.',
      '',
      `  1      Automatic check: moves ${count('move')} controls and puts them back. Nobody has to watch,`,
      '         but it cannot tell whether the cockpit really moved.',
      `  2      Guided check: also tries ${count('press')} buttons and knobs once. Sit in the cockpit: after each`,
      '         control TouchDeck asks whether you saw it react.',
      '  Enter  Cancel',
      '',
    )
    return choose('Type 1, 2 or just Enter: ', ['1', '2', ''])
  }

  async function run({ aircraft, simulator, detected }: Found, guided: boolean): Promise<number> {
    const started = new Date()
    const list = checklist(aircraft)
    const names = new Map(list.map(({ def }) => [def.id, `${def.panel} / ${def.label}`]))
    const describe = ({ id, detail }: Check) => `${names.get(id)}${detail ? `: ${detail}` : ''}`

    /** Tells the person where to look before something moves there. */
    const announce = (index: number) => {
      const next = list[index]
      if (!guided || quit.aborted || !next || !['move', 'press'].includes(kindOf(next))) return
      say('', `Look at ${names.get(next.def.id)} (${index + 1} of ${list.length})`)
    }
    let asking = false
    const ask = async ({ ops }: ControlDef, check: Check) => {
      if (check.result === 'fail') say(describe(check))
      // Nothing but the answer proves a press, so it has to cover everything that was tried.
      const tried = check.result === 'manual' ? ops.filter((op) => op !== 'release').map(nameOf) : []
      const each = tried.length > 1 ? ` each time (${tried.join(', ')})` : ''
      const question = ops.length
        ? `Did you see it react${each}?`
        : `${describe(check)}. Does the cockpit show the same?`
      asking = true
      const key = await choose(`${question} y yes / n no / r repeat / s skip / q stop: `, Object.keys(ANSWERS))
      asking = false
      if (key === 'q') stop.abort()
      return ANSWERS[key ?? 'q']
    }
    const onCheck = (check: Check, done: number) => {
      if (asking) stop.abort() // The connection or the aircraft is gone, so this question needs no answer any more.
      say(`${wordFor(check).padEnd(8)}  ${describe(check)}`)
      announce(done)
    }

    let checks: Check[]
    let problem = ''
    announce(0)
    try {
      checks = await verify(session, { ask: guided ? ask : undefined, onCheck, signal: quit })
      if (checks.length < list.length) problem = 'Stopped early.'
    } catch (error) {
      if (!(error instanceof VerifyStopped)) throw error
      checks = error.checks
      problem = error.message
    }

    say('', problem ? `INCOMPLETE: ${problem} ${checks.length} of ${list.length} controls were checked.` : 'Finished.')
    for (const [word, meaning] of Object.entries(MEANINGS)) {
      const count = checks.filter((check) => wordFor(check) === word).length
      if (count) say(`${String(count).padStart(5)}  ${word.padEnd(8)}  ${meaning}`)
    }
    const open = checks.filter(({ detail }) => detail?.startsWith(NOT_PUT_BACK))
    if (open.length)
      say('', `*** ${NOT_PUT_BACK}: please move these controls by hand ***`, ...open.map((c) => `  ${describe(c)}`))
    say('')
    if (mode === 'mock') say(MOCK)
    if (checks.length) {
      // toISOString() shows the time in London, so the clock is moved first.
      const local = new Date(started.getTime() - started.getTimezoneOffset() * 60_000).toISOString()
      const stamp = local.slice(0, 16).replace('T', '-').replace(':', '')
      const name = `verify-${mode === 'mock' ? 'mock-' : ''}${aircraft.key}-${stamp}`
      const report = {
        mode,
        version,
        started: started.toISOString(),
        simulator,
        aircraft: aircraft.key,
        detected,
        checks,
      }
      say(`${problem ? 'Incomplete report' : 'Report'}: ${await save(reportsDir, name, report).catch(cannotSave)}`)
    } else say('There is no report, because no control was checked.')
    return problem || checks.some(({ result, seen }) => result === 'fail' || seen === false) ? 1 : 0
  }

  try {
    if (mode === 'mock') say(MOCK, '')
    say('TouchDeck checks the controls of your aircraft. Press Ctrl+C at any time to stop.', '')
    for (;;) {
      const found = await waitForAircraft()
      const choice = found && (await menu(found))
      if (!found || !choice) {
        say('Cancelled. Nothing was moved.')
        return 0
      }
      // Now, because after the check it would be too late to find out that there can be no report.
      const trial = resolve(reportsDir, 'write-test.tmp')
      await mkdir(reportsDir, { recursive: true })
        .then(() => writeFile(trial, ''))
        .then(() => rm(trial))
        .catch(cannotSave)
      if (readyAircraft(session)?.epoch === found.epoch) return await run(found, choice === '2')
      say('', 'The flight was restarted or closed, or another aircraft was loaded.')
    }
  } finally {
    rl.close()
  }
}
