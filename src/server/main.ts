import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isSea } from 'node:sea'
import pkg from '../../package.json' with { type: 'json' }
import { SimConnectBridge } from '../bridge/simconnect.ts'
import { loadAircraft } from '../core/aircraft.ts'
import { formatEntry, log } from '../core/log.ts'
import { Session } from '../core/session.ts'
import { startMockSimulator } from '../mock/simulator.ts'
import { createGateway, type Gateway } from './gateway.ts'
import { tabletUrls } from './network.ts'
import { HELP, parseOptions } from './options.ts'

/** Runs TouchDeck until a signal stops it. Throws an Error whose message is a sentence for the user. */
export async function run(argv: string[]): Promise<void> {
  const root = isSea() ? dirname(process.execPath) : join(import.meta.dirname, '../..')
  const settings = join(root, 'touchdeck.json')
  const options = parseOptions(argv, existsSync(settings) ? readFileSync(settings, 'utf8') : undefined)
  if (options.help) return console.log(`${HELP}\nThe file belongs in ${root}`)
  if (options.version) return console.log(pkg.version)

  log.on('entry', (entry) => {
    if (entry.level === 'debug' && !options.debug) return
    // Some of the text comes from the network. It must not control the terminal.
    console.log(formatEntry(entry).replace(/\p{Cc}/gu, '?'))
  })

  const adapters = join(root, 'config/aircraft')
  const { aircraft, problems } = existsSync(adapters) ? loadAircraft(adapters) : { aircraft: [], problems: [] }
  for (const problem of problems) log.write('warn', 'aircraft', problem)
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
  const session = new Session(new SimConnectBridge({ host, port: simPort }), aircraft)
  const gateway = createGateway({
    session,
    aircraft,
    log,
    mode: mock ? 'mock' : 'simulator',
    version: pkg.version,
    uiDir: join(root, isSea() ? 'ui' : 'dist/ui'),
    mock,
  })
  const port = await listen(gateway, options.port)
  cleanup.defer(() => session.stop())
  cleanup.defer(() => gateway.close())

  const mode = simulated ? `mock simulator, ${simulated.name}` : 'Microsoft Flight Simulator'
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

  await new Promise((resolve) => {
    // Windows sends SIGHUP when the window is closed.
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, resolve)
  })
}

async function listen(gateway: Gateway, port: number): Promise<number> {
  try {
    return await gateway.listen(port)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    const other = 'start TouchDeck with another port, for example --port 9000.'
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

// Undefined in Node 24.0 and 24.1 and in the packaged program, where this file is always the one that was started.
if (import.meta.main !== false)
  run(process.argv.slice(2)).catch((error: Error) => {
    console.error(process.argv.includes('--debug') ? error : error.message)
    process.exitCode = 1
    if (!isSea() || process.platform !== 'win32' || !process.stdin.isTTY) return
    // After a double click the window would close before anyone can read the message.
    console.error('Press Enter to close this window.')
    process.stdin.once('data', () => process.exit())
  })
