/**
 * Fills in the tables of controls in docs/A320.md, docs/A340.md and docs/A350.md.
 *
 * They are made from config/aircraft and from the check reports in docs/verification, so the documents cannot fall
 * behind or claim more than was proven. The reports can have any name, and one aircraft can have several of them. Start
 * it in the TouchDeck folder. With `--check` it changes nothing and fails when a document is out of date.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { type Aircraft, detectAircraft, loadAircraft, parseJson } from '../src/core/aircraft.ts'
import { printable } from '../src/core/log.ts'
import { type Check, fingerprints, howMany, type VerifyReport } from '../src/core/verify.ts'
import { idsOf } from '../src/shared/board.ts'
import type { ControlDef, Detected } from '../src/shared/protocol.ts'

const START = '<!-- matrix:start -->'
const END = '<!-- matrix:end -->'

/** One control in one variant. */
interface Entry {
  aircraft: Aircraft
  def: ControlDef
  readable: boolean
  status: string
  note: string
}

/** Keeps text from the files inside its table cell: no line breaks, no pipes, no HTML, no formatting, no links. */
const plain = (text: string): string =>
  printable(text.replace(/\s+/g, ' ').trim()).replace(/[\\|<*_~`[]|:(?=\/\/)|(?<=www)\./gi, '\\$&')

const COLUMNS: Record<string, (entry: Entry) => string> = {
  Control: ({ def }) => plain(def.label),
  Id: ({ def }) => `\`${def.id}\``,
  Type: ({ def }) => def.type,
  Read: ({ def, readable }) => (readable ? 'yes' : def.lights ? 'lights only' : 'no'),
  Write: ({ def }) => (def.capability.includes('WRITE') ? 'yes' : 'no'),
  Evidence: ({ def }) => def.confidence,
  Status: ({ status }) => status,
  Note: ({ note }) => note,
}

const STALE = 'it was checked with another mapping, so that check no longer counts'

/**
 * The status of a control in one variant and the lines of its note. A `pass` alone does not prove a mapping, see `seen`
 * in verify.ts. INTEGRATION TESTED relies on test/integration/controls.test.ts, which operates and reads every control.
 */
function judge({ capability, note = '' }: ControlDef, check?: Check, stale = ''): [status: string, ...note: string[]] {
  if (capability === 'UNSUPPORTED') return ['UNSUPPORTED', note || 'no reason given']
  // The detail of a skipped control says why the run left it alone. An answer to it was added by hand later.
  const detail = check?.result === 'skipped' ? '' : (check?.detail ?? '')
  if (check?.seen === false) return ['FAILED IN SIMULATOR', 'the cockpit did not match TouchDeck', detail, note]
  if (check?.result === 'fail') return ['FAILED IN SIMULATOR', detail, note]
  // For a control that was moved, the detail names what was not tried and so is not proven.
  if (check?.seen) {
    const unproven = check.unproven?.length ? `not proven: ${check.unproven.join(', ')}` : ''
    return ['SIMULATOR VERIFIED', capability === 'READ_WRITE' && check.result === 'pass' ? detail : '', unproven, note]
  }
  if (capability === 'WRITE') return ['PARTIALLY SUPPORTED', stale, 'position cannot be read', note]
  return ['INTEGRATION TESTED', stale, note]
}

/** `same` is one control, once for every variant that has it. */
function renderRow(same: Entry[], variants: number): string {
  const name = (entry: Entry) => plain(entry.aircraft.name)
  const [label, ...cells] = Object.values(COLUMNS).map((column) => {
    const texts = new Set(same.map(column))
    if (texts.size === 1) return [...texts].join()
    return same
      .filter(column)
      .map((entry) => `${name(entry)}: ${column(entry)}`)
      .join('<br>')
  })
  const only = same.length < variants ? ` (${same.map(name).join(', ')} only)` : ''
  return `| ${[label + only, ...cells].join(' | ')} |`
}

/** A control that was skipped or not pressed, and about which nobody was asked, was not really checked. */
const tells = ({ result, seen }: Check): boolean => seen !== undefined || result === 'pass' || result === 'fail'

/** Two reports can have the same start time, for example a copy with corrections. The worst check counts then. */
const weight = ({ result, seen }: Check): number => (result === 'fail' || seen === false ? 2 : seen ? 1 : 0)

/**
 * Everything between the markers of one document. `aircraft` are the variants of one family, `mappings` what they read
 * and send now. For each control the newest check counts, but never one that was made with another mapping, and an
 * automatic pass never hides the "no" of a person.
 */
export function renderMatrix(
  aircraft: Aircraft[],
  reports: VerifyReport[],
  mappings: ReturnType<typeof fingerprints>,
): string {
  const entries = aircraft.flatMap((a) => {
    const checks = reports
      .filter((report) => report.aircraft === a.key)
      .flatMap(({ started, checks }) => checks.filter(tells).map((check) => ({ ...check, time: Date.parse(started) })))
      .sort((x, y) => y.time - x.time || weight(y) - weight(x))
    return [...a.controls.values()].map(({ def, readable }): Entry => {
      const own = checks.filter(({ id }) => id === def.id)
      const valid = own.filter(({ mapping }) => mapping && mapping === mappings.get(a.key)?.get(def.id))
      const answer = valid.find(({ seen }) => seen !== undefined)
      // That a variable took the number does not overrule a person who saw the cockpit do nothing.
      const check = valid[0]?.result === 'pass' && answer?.seen === false ? answer : valid[0]
      const [status, ...note] = judge(def, check, own.length && !check ? STALE : '')
      return { aircraft: a, def, readable, status, note: note.filter(Boolean).map(plain).join('<br>') }
    })
  })

  const counts = aircraft.map((a) => {
    const own = entries.filter((entry) => entry.aircraft === a)
    const count = (word: string) => own.filter(({ def, status }) => def.capability === word || status === word).length
    const failed = count('FAILED IN SIMULATOR')
    return [
      `**${plain(a.name)}:** ${howMany(own.length)}.`,
      `${count('READ_WRITE')} can be operated and show the real position or lights,`,
      `${count('WRITE')} can only be operated, ${count('READ')} can only be shown.`,
      `Not supported: ${count('UNSUPPORTED')}.`,
      `Confirmed in the real simulator: ${count('SIMULATOR VERIFIED') || 'none yet'}.`,
      ...(failed ? [`Failed in the real simulator: ${failed}.`] : []),
    ].join(' ')
  })

  const titles = Object.keys(COLUMNS)
  const head = `| ${titles.join(' | ')} |\n| ${titles.map(() => '---').join(' | ')} |`
  const panelOf = ({ def }: (typeof entries)[number]) => `${def.section}/${def.panel}`
  const byPanel = Map.groupBy(entries, panelOf)
  const pages = aircraft
    .flatMap((a) => a.pages)
    .flatMap((page) => {
      // A board shows controls of any panel.
      const ids = new Set(page.board && idsOf(page.board))
      const onBoard = entries.filter(({ def }) => ids.has(def.id)).map(panelOf)
      const keys = [...(page.panels ?? []).map((panel) => `${page.section}/${panel}`), ...new Set(onBoard)]
      const tables = keys.flatMap((key) => {
        const found = byPanel.get(key)
        // Variants share their pages, and a panel can be on two pages: it gets one table.
        if (!found || !byPanel.delete(key)) return []
        const rows = [...Map.groupBy(found, ({ def }) => def.id).values()].map((same) =>
          renderRow(same, aircraft.length),
        )
        return [`#### ${plain(found[0]?.def.panel ?? '')}`, [head, ...rows].join('\n')]
      })
      return tables.length ? [`### ${plain(page.title)}`, ...tables] : []
    })

  return [
    ...counts,
    "INTEGRATION TESTED means that a control works with TouchDeck's own mock simulator; it does not prove that the real aircraft reacts. Only SIMULATOR VERIFIED does.",
    ...pages,
  ].join('\n\n')
}

/** Fills every pair of markers, so a copy cannot keep old claims. */
export function replaceBetweenMarkers(text: string, table: string): string {
  const block = new RegExp(`^${START}$.*?^${END}$`, 'gms')
  if (!block.test(text))
    throw new Error(`add these two lines where the tables belong (create the file if it is missing):\n${START}\n${END}`)
  return text.replace(block, () => `${START}\n\n${table.trim()}\n\n${END}`)
}

const isCheck = (check: Check | null): boolean =>
  typeof check?.id === 'string' &&
  ['pass', 'fail', 'manual', 'skipped'].includes(check.result) &&
  ['boolean', 'undefined'].includes(typeof check.seen) &&
  Array.isArray(check.unproven ?? []) &&
  [check.detail, check.mapping].every((text) => ['string', 'undefined'].includes(typeof text))

/**
 * A report comes from another computer and counts as proof, so everything the tables use is checked first. A control
 * that no longer exists is no mistake: it was renamed or removed after the check.
 */
export function checkReport(data: unknown, aircraft: Aircraft[]): VerifyReport {
  const report = data as VerifyReport | null
  if (report?.mode !== 'simulator')
    throw new Error(
      `this report is not from the real simulator (mode "${report?.mode}"), so it says nothing about the real aircraft`,
    )
  const { aircraft: key, started } = report
  if (!aircraft.some((a) => a.key === key)) throw new Error(`config/aircraft has no aircraft "${key}"`)
  if (Number.isNaN(Date.parse(started))) throw new Error(`the start time "${started}" is not a date`)
  // It would count as the newest check for years.
  if (Date.parse(started) > Date.now()) throw new Error(`the start time "${started}" is in the future`)
  // In an aircraft that TouchDeck does not recognise, a person can pick any layout. That proves nothing about this one.
  const { title = '', path = '' }: Partial<Detected> = report.detected ?? {}
  if (detectAircraft(aircraft, { title: `${title}`, path: `${path}` })?.key !== key)
    throw new Error(`this report was made in "${title}", which config/aircraft does not recognise as "${key}"`)
  if (!Array.isArray(report.checks)) throw new Error('the list of checks is missing')
  const damaged = report.checks.find((check) => !isCheck(check))
  if (damaged !== undefined) throw new Error(`this check is damaged: ${JSON.stringify(damaged)}`)
  const ids = report.checks.map((check) => check.id)
  const repeated = ids.filter((id, i) => ids.indexOf(id) < i)
  if (repeated.length) throw new Error(`these controls are in the report more than once: ${repeated.join(', ')}`)
  return report
}

/** Biome pads the tables, so the result is exactly what `npm run lint` expects. */
function format(markdown: string): string {
  const root = join(import.meta.dirname, '..')
  const biome = join(root, 'node_modules/@biomejs/biome/bin/biome')
  if (!existsSync(biome)) throw new Error('A tool that this command needs is not installed yet. Run this first: npm ci')
  return execFileSync(process.execPath, [biome, 'format', '--stdin-file-path=docs/matrix.md'], {
    cwd: root,
    input: markdown,
    encoding: 'utf8',
    maxBuffer: Infinity,
  })
}

/** Puts the file name or an explanation in front of a problem. */
function about<T>(what: string, work: () => T): T {
  try {
    return work()
  } catch (error) {
    throw new Error(`${what}: ${(error as Error).message}`)
  }
}

/** Returns false when `check` found a document that is out of date. */
function main(check = false): boolean {
  const { aircraft, problems } = existsSync('config/aircraft')
    ? loadAircraft('config/aircraft')
    : { aircraft: [], problems: [] }
  if (problems.length) throw new Error(problems.join('\n'))
  if (!aircraft.length) throw new Error('No aircraft in config/aircraft. Start this command in the TouchDeck folder.')

  const reports = (existsSync('docs/verification') ? readdirSync('docs/verification') : [])
    .filter((name) => name.endsWith('.json'))
    .map((name) => `docs/verification/${name}`)
    .map((file) =>
      about(file, () => {
        const text = readFileSync(file, 'utf8')
        const data = about('this is not a complete JSON file', () => parseJson(text))
        return checkReport(data, aircraft)
      }),
    )
  const mappings = fingerprints('config/aircraft')

  // Every document is worked out before the first one is written, so a problem leaves all of them as they were.
  const documents = [...Map.groupBy(aircraft, (a) => a.family.toUpperCase())].map(([family, variants]) => {
    const file = `docs/${family}.md`
    const old = existsSync(file) ? readFileSync(file, 'utf8').replaceAll('\r\n', '\n') : ''
    const tables = format(renderMatrix(variants, reports, mappings))
    const text = about(file, () => replaceBetweenMarkers(old, tables))
    return { file, text, changed: text !== old }
  })
  for (const { file, text, changed } of documents) {
    if (changed && !check) writeFileSync(file, text)
    const result = check ? 'out of date. To fix it, run: node scripts/matrix.ts' : 'updated'
    console.log(`${file}: ${changed ? result : 'up to date'}`)
  }
  return !check || !documents.some(({ changed }) => changed)
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { check: { type: 'boolean' } } })
    if (!main(values.check)) process.exitCode = 1
  } catch (error) {
    for (const line of (error as Error).message.split('\n')) console.error(printable(line))
    process.exitCode = 1
  }
}
