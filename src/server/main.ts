import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspect } from 'node:util'
import pkg from '../../package.json' with { type: 'json' }
import { SimConnectBridge } from '../bridge/simconnect.ts'
import { loadAircraft } from '../core/aircraft.ts'
import { formatEntry, log, printable } from '../core/log.ts'
import { Session } from '../core/session.ts'
import { startMockSimulator } from '../mock/simulator.ts'
import { createMcduTexts } from './fenix-mcdu.ts'
import { createGateway, type Gateway } from './gateway.ts'
import { createMcduWindows, stateOf } from './mcdu.ts'
import { createCamera } from './mcdu-camera.ts'
import { tabletUrls } from './network.ts'
import { HELP, parseOptions } from './options.ts'
import { runVerify } from './verify.ts'

/**
 * Runs TouchDeck until a signal stops it, or checks the controls once and sets the exit code.
 * Throws an Error whose message is a sentence for the user.
 */
export async function run(argv: string[]): Promise<void> {
  const root = join(import.meta.dirname, '../..')
  const settings = join(root, 'touchdeck.json')
  const options = parseOptions(argv, existsSync(settings) ? readFileSync(settings, 'utf8') : undefined)
  if (options.help) return console.log(`${HELP}\nThe file belongs in ${root}`)
  if (options.version) return console.log(pkg.version)

  // Log lines would get in the way of the questions of a check.
  const quiet = options.verify && !options.debug
  if (!quiet)
    log.on('entry', (entry) => {
      if (entry.level === 'debug' && !options.debug) return
      console.log(printable(formatEntry(entry)))
    })

  const adapters = join(root, 'config/aircraft')
  const { aircraft, problems } = existsSync(adapters) ? loadAircraft(adapters) : { aircraft: [], problems: [] }
  for (const problem of problems) {
    log.write('warn', 'aircraft', problem)
    // Without this line a check would call an aircraft unknown and not say that its files have a mistake.
    if (quiet) console.error(printable(problem))
  }
  if (aircraft.length === 0) throw new Error(`There are no aircraft in ${adapters}. Download TouchDeck again.`)

  const simulated = options.mock === '' ? aircraft[0] : aircraft.find(({ key }) => key === options.mock)
  if (options.mock !== undefined && !simulated)
    throw new Error(`There is no aircraft "${options.mock}". Use one of ${aircraft.map(({ key }) => key).join(', ')}.`)

  // Stops everything in reverse order when this function ends, after an error as well.
  await using cleanup = new AsyncDisposableStack()
  const mock = simulated && (await startMockSimulator(aircraft))
  cleanup.defer(() => mock?.stop())
  if (simulated) mock?.load(simulated.key)

  const { host, port: simPort } = mock ?? { host: options.simHost, port: options.simPort }
  const connect = () => new SimConnectBridge({ host, port: simPort })
  const session = new Session(connect(), aircraft)
  const about = { mode: mock ? 'mock' : 'simulator', version: pkg.version } as const

  const stop = new AbortController()
  // Windows sends SIGHUP when the window is closed. Not `once`: a second Ctrl+C must not end a check before the control
  // that is being moved is back in its place.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop.abort())

  if (options.verify) {
    cleanup.defer(() => session.stop())
    session.start()
    process.exitCode = await runVerify(session, { ...about, reportsDir: join(root, 'reports'), signal: stop.signal })
    return
  }

  const state = () => stateOf(session.snapshot())
  const press = (id: string) => {
    const epoch = session.snapshot().find((message) => message.type === 'aircraft')?.epoch ?? 0
    return session.command({ epoch, id, op: 'press' })
  }
  // Windows gives only pictures of the windows on the same PC.
  const here = process.platform === 'win32' && !mock && !options.simHost
  const screens = here ? createMcduWindows(log, { press, state, views: createCamera(connect) }) : undefined
  // The simulated Fenix has a service of its own: the mock must never show the screens of a real one.
  const service = mock ? mock.mcduService : `ws://${options.simHost || 'localhost'}:8083/graphql/`
  const texts = createMcduTexts((text) => log.write('info', 'mcdu', text), service)
  cleanup.defer(() => texts.close())
  session.on('message', (message) => {
    if (message.type !== 'aircraft') return
    texts.follow(aircraft.some(({ key, mcduText }) => key === message.aircraft?.key && mcduText === 'fenix'))
  })
  const gateway = createGateway({
    ...about,
    session,
    aircraft,
    log,
    uiDir: join(root, 'dist/ui'),
    mock,
    screens,
    texts,
  })
  const port = await listen(gateway, options.port)
  cleanup.defer(() => session.stop())
  cleanup.defer(() => gateway.close())

  const mode = simulated ? `mock simulator, ${printable(simulated.name)}` : 'Microsoft Flight Simulator'
  const urls = tabletUrls(port).map((url) => `\n  ${url}`)
  const addresses = urls.length
    ? `Open one of these addresses on the tablet:${urls.join('')}`
    : 'This PC is not connected to a network, so a tablet cannot reach it. Connect it to your network.'
  console.log(`TouchDeck ${pkg.version} (${mode})

${addresses}

To scan a QR code, open http://localhost:${port}/connect on this PC.
To stop TouchDeck, close this window.
`)
  session.start()
  if (options.open) openBrowser(`http://localhost:${port}/connect`)

  if (!stop.signal.aborted) await once(stop.signal, 'abort')
}

async function listen(gateway: Gateway, port: number): Promise<number> {
  try {
    return await gateway.listen(port)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    const other = `start TouchDeck with another port, for example --port ${port === 9000 ? 9001 : 9000}.`
    if (code === 'EADDRINUSE')
      throw new Error(
        `The port is already in use: TouchDeck is already running, or another program uses port ${port}. Close the other window, or ${other}`,
      )
    if (code === 'EACCES') throw new Error(`This PC does not allow TouchDeck to use port ${port}. Please ${other}`)
    throw error
  }
}

function openBrowser(url: string) {
  const [command, ...args] =
    process.platform === 'win32'
      ? ['cmd', '/c', 'start', '', url]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', url]
  spawn(command as string, args, { stdio: 'ignore' })
    .on('error', () => log.write('warn', 'server', `Could not open the browser. Open ${url} yourself.`))
    .unref()
}

if (import.meta.main)
  run(process.argv.slice(2)).catch((error: Error) => {
    const text = process.argv.includes('--debug') ? inspect(error) : error.message
    for (const line of text.split('\n')) console.error(printable(line))
    process.exitCode = 1
  })
