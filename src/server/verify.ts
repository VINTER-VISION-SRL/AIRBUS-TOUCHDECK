import { once } from 'node:events'
import { renameSync, writeFileSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import type { Session } from '../core/session.ts'
import {
  type Check,
  checklist,
  fingerprint,
  howMany,
  type Kind,
  kindOf,
  NOT_PUT_BACK,
  nameOf,
  readyAircraft,
  type VerifyReport,
  VerifyStopped,
  verify,
} from '../core/verify.ts'
import type { ControlDef, Section, ServerMessage } from '../shared/protocol.ts'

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
  'BY HAND': 'TouchDeck cannot tell. Try it yourself, or check a display again when it shows something else',
  SKIPPED: 'not touched, see the list above',
}

const BY_HAND = [
  'How to check a control by hand, with a flight that you do not want to keep:',
  '  1. Start TouchDeck in the normal way and open it on the tablet.',
  '  2. Operate it on the tablet: the cockpit has to follow.',
  '  3. Operate it in the cockpit: the tablet has to follow, if it shows a position.',
  '  4. To record what you saw, add "seen": true or "seen": false to its id in the report.',
]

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

// Looked up on each call so tests can replace the global timer.
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const cannotSave = (error: Error): never => {
  throw new Error(`TouchDeck cannot save the report: ${error.message}`, { cause: error })
}

/** Never replaces an older report. Returns the path of the new one, to save the same report again as `own`. */
function save(dir: string, name: string, report: VerifyReport, own?: string): string {
  const text = `${JSON.stringify(report, null, 2)}\n`
  if (own) {
    // A crash in the middle of writing must not damage the answers that are already saved.
    writeFileSync(`${own}.tmp`, text, { flush: true })
    renameSync(`${own}.tmp`, own)
    return own
  }
  for (let n = 1; ; n++) {
    const path = resolve(dir, `${name}${n > 1 ? `-${n}` : ''}.json`)
    try {
      writeFileSync(path, text, { flag: 'wx', flush: true })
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
    const tell = (text: string) => {
      if (text !== last) say(text)
      last = text
    }
    const show = (m?: ServerMessage) => {
      if (m?.type === 'status') tell(m.message)
    }
    show(session.snapshot()[0])
    session.on('message', show)
    while (!quit.aborted && (session.inTheAir || !readyAircraft(session)))
      if (session.inTheAir) {
        tell('The aircraft is in the air. Land and park it, then the check can start.')
        await delay(500) // the session does not tell when it lands
      } else await once(session, 'message', { signal: quit }).catch(() => {})
    session.off('message', show)
    return quit.aborted ? undefined : readyAircraft(session)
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

  /** Asks which part of the cockpit to check. Undefined when the person stops. */
  async function choosePart({ aircraft }: Found): Promise<{ section?: Section } | undefined> {
    const parts = [...Map.groupBy(aircraft.pages, ({ section }) => section)]
      .map(([section, pages]) => ({
        section,
        title: pages.map(({ title }) => title).join(', '),
        size: checklist(aircraft, section).length,
      }))
      .filter(({ size }) => size)
    if (parts.length < 2) return {}
    say('', 'Which part of the cockpit do you want to check?', '')
    say(...parts.map(({ title, size }, i) => `  ${`${i + 1}`.padEnd(5)}  ${title}: ${howMany(size)}`))
    say('  Enter  Everything', '')
    const key = await choose('Type a number or just Enter: ', ['', ...parts.map((_, i) => `${i + 1}`)])
    return key === undefined ? undefined : { section: parts[Number(key) - 1]?.section }
  }

  async function run({ aircraft, simulator, detected }: Found, guided: boolean, section?: Section): Promise<number> {
    const started = new Date()
    const list = checklist(aircraft, section)
    const names = new Map(list.map(({ def }) => [def.id, `${def.panel} / ${def.label}`]))
    const mappings = new Map(list.map(({ def, raw }) => [def.id, fingerprint(raw)]))
    const describe = ({ id, detail }: Check) => `${names.get(id)}${detail ? `: ${detail}` : ''}`

    /** Tells the person where to look before something moves there. */
    const announce = (index: number) => {
      const next = list[index]
      if (!guided || quit.aborted || !next || !['move', 'press'].includes(kindOf(next))) return
      say('', `Look at ${names.get(next.def.id)} (${index + 1} of ${list.length})`)
    }
    let asking = false
    const ask = async ({ ops }: ControlDef, check: Check, jumpsBack?: string, shown?: string) => {
      if (check.result === 'fail' && !jumpsBack) say(describe(check))
      // Nothing but the answer proves a press, so it has to cover everything that was tried.
      const tried = check.result === 'manual' ? ops.filter((op) => op !== 'release').map(nameOf) : []
      const each = tried.length > 1 ? ` each time (${tried.join(', ')})` : ''
      const same = shown ? `, and does the cockpit show the same as TouchDeck now (${shown})` : ''
      const question = jumpsBack
        ? `Did you see it move and jump back at once (${jumpsBack}), and does the real switch have a spring?`
        : !ops.length
          ? `${names.get(check.id)}: ${shown}. Does the cockpit show the same?`
          : check.result === 'pass'
            ? `Did you see it go to ${shown}?`
            : `Did you see it react${each}${same}?`
      asking = true
      const key = await choose(`${question} y yes / n no / r repeat / s skip / q stop: `, Object.keys(ANSWERS))
      asking = false
      if (key === 'q') stop.abort()
      return ANSWERS[key ?? 'q']
    }

    const checks: Check[] = []
    // toISOString() shows the time in London, so the clock is moved first.
    const local = new Date(started.getTime() - started.getTimezoneOffset() * 60_000).toISOString()
    const stamp = local.slice(0, 16).replace('T', '-').replace(':', '')
    const name = `verify-${mode === 'mock' ? 'mock-' : ''}${aircraft.key}-${stamp}`
    let path: string | undefined
    const saveReport = (complete: boolean, last = false) => {
      const report = {
        mode,
        version,
        started: started.toISOString(),
        simulator,
        aircraft: aircraft.key,
        detected,
        section,
        complete,
        checks: checks.map((check) => ({ ...check, mapping: mappings.get(check.id) })),
      }
      try {
        path = save(reportsDir, name, report, path)
      } catch (error) {
        if (!last) throw error
        path = save(reportsDir, name, report) // Windows does not replace a file that another program has open.
      }
      return path
    }
    const onCheck = (check: Check, done: number) => {
      if (asking) stop.abort() // The connection or the aircraft is gone, so this question needs no answer any more.
      checks.push(check)
      try {
        saveReport(false) // The PC can crash in the middle of a long check.
      } catch {
        // The next control tries it again, and the end of the check reports it.
      }
      say(`${wordFor(check).padEnd(8)}  ${describe(check)}`)
      announce(done)
    }

    let problem = ''
    announce(0)
    try {
      await verify(session, { section, ask: guided ? ask : undefined, onCheck, signal: quit })
      if (checks.length < list.length) problem = 'Stopped early.'
    } catch (error) {
      if (!(error instanceof VerifyStopped)) throw error
      problem = error.message
    }

    const left = checks.filter((check) => wordFor(check) === 'SKIPPED')
    if (left.length) {
      say('', `${howMany(left.length)} left for you:`)
      say(...left.map(({ id, detail }) => `  ${names.get(id)} (${id}): ${detail}`), '', ...BY_HAND)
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
      try {
        say(`${problem ? 'Incomplete report' : 'Report'}: ${saveReport(!problem, true)}`)
      } catch (error) {
        cannotSave(error as Error)
      }
    } else say('There is no report, because no control was checked.')
    return problem || checks.some(({ result, seen }) => result === 'fail' || seen === false) ? 1 : 0
  }

  try {
    if (mode === 'mock') say(MOCK, '')
    say('TouchDeck checks the controls of your aircraft. Press Ctrl+C at any time to stop.', '')
    for (;;) {
      const found = await waitForAircraft()
      const choice = found && (await menu(found))
      const part = choice && (await choosePart(found))
      if (!found || !part) {
        say('Cancelled. Nothing was moved.')
        return 0
      }
      // Now, because after the check it would be too late to find out that there can be no report.
      const trial = resolve(reportsDir, 'write-test.tmp')
      await mkdir(reportsDir, { recursive: true })
        .then(() => writeFile(trial, ''))
        .then(() => rm(trial, { force: true })) // Another check at the same time may have removed it.
        .catch(cannotSave)
      if (readyAircraft(session)?.epoch === found.epoch) return await run(found, choice === '2', part.section)
      say('', 'The flight was restarted or closed, or another aircraft was loaded.')
    }
  } finally {
    rl.close()
  }
}
