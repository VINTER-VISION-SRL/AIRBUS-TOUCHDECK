import { parseArgs } from 'node:util'

export interface Options {
  /** 0 takes any free port. */
  port: number
  /** Key of the simulated aircraft, '' for the first one. Missing: use the real simulator. */
  mock?: string
  simHost?: string
  simPort?: number
  /** Check the controls instead of serving tablets. */
  verify: boolean
  debug: boolean
  open: boolean
  help: boolean
  version: boolean
}

export const HELP = `TouchDeck puts the cockpit panels of your airliner on a tablet.

  --port <number>        port for the tablets (default 8320)
  --mock [aircraft]      use the mock simulator
  --sim-host <address>   the simulator runs on another PC
  --sim-port <number>    SimConnect port of that PC
  --verify               check the controls in the simulator and write a report
  --debug                write more details to the window
  --no-open              do not open the page with the QR code
  --version, --help

The same names work in a file named touchdeck.json, for example { "port": 8321, "no-open": true }.
What you type here wins over the file.`

const FLAGS = {
  port: { type: 'string' },
  mock: { type: 'string' },
  'sim-host': { type: 'string' },
  'sim-port': { type: 'string' },
  verify: { type: 'boolean' },
  debug: { type: 'boolean' },
  'no-open': { type: 'boolean' },
  help: { type: 'boolean' },
  version: { type: 'boolean' },
} as const

function parseFlags(argv: string[]) {
  // parseArgs has no flag that works both with and without a value.
  const args = argv.map((arg, i) => (arg === '--mock' && (argv[i + 1] ?? '-').startsWith('-') ? '--mock=' : arg))
  try {
    return parseArgs({ args, options: FLAGS }).values
  } catch (error) {
    const [reason] = (error as Error).message.split(/\.\s|\n/)
    throw new Error(`${reason}. Start TouchDeck with --help to see every option.`)
  }
}

function parseFile(text: string) {
  let content: unknown
  try {
    // Notepad may put an invisible byte order mark in front.
    content = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new Error(`touchdeck.json is not valid JSON: ${(error as Error).message}. Correct the file or delete it.`)
  }
  if (typeof content !== 'object' || content === null || Array.isArray(content))
    throw new Error('touchdeck.json must look like { "port": 8321 }. Correct the file or delete it.')
  const args = Object.entries(content).flatMap(([name, value]) => {
    if (value === false && Object.hasOwn(FLAGS, name)) return []
    if (typeof value === 'boolean') return [`--${name}`]
    if (typeof value === 'string' || typeof value === 'number') return [`--${name}=${value}`]
    throw new Error(`touchdeck.json: "${name}" must be a text, a number, true or false.`)
  })
  try {
    return parseFlags(args)
  } catch (error) {
    throw new Error(`touchdeck.json: ${(error as Error).message}`)
  }
}

function parsePort(name: string, text: string, min: number): number {
  const port = /^\d{1,5}$/.test(text) ? Number(text) : -1
  if (port < min || port > 65535) throw new Error(`--${name} must be a whole number up to 65535, not "${text}".`)
  return port
}

/** Throws an Error whose message is a sentence for the user. */
export function parseOptions(argv: string[], fileText?: string): Options {
  const flags = parseFlags(argv)
  // A mistake in the file must not keep anyone from reading the help that explains the file.
  const useFile = fileText !== undefined && !flags.help && !flags.version
  const values = { ...(useFile && parseFile(fileText)), ...flags }
  const { mock, 'sim-host': simHost, 'sim-port': simPort } = values
  if ((simHost === undefined) !== (simPort === undefined))
    throw new Error(
      '--sim-host and --sim-port belong together. Give both, or leave both out for a simulator on this PC.',
    )
  if (simHost !== undefined && !/^[\w.:%-]+$/.test(simHost))
    throw new Error(`--sim-host must be the name or the IP address of a PC, not "${simHost}".`)
  return {
    port: parsePort('port', values.port ?? '8320', 0),
    mock,
    simHost,
    simPort: simPort === undefined ? undefined : parsePort('sim-port', simPort, 1),
    verify: values.verify ?? false,
    debug: values.debug ?? false,
    open: !values['no-open'],
    help: values.help ?? false,
    version: values.version ?? false,
  }
}
