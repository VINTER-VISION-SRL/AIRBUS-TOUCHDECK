import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, relative, sep } from 'node:path'
import { text } from 'node:stream/consumers'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocket, WebSocketServer } from 'ws'
import type { Aircraft } from '../core/aircraft.ts'
import type { log as sharedLog } from '../core/log.ts'
import { CommandError } from '../core/mapping.ts'
import type { Session } from '../core/session.ts'
import type { MockSimulator } from '../mock/simulator.ts'
import type { Screens } from '../shared/mcdu.ts'
import {
  type ClientMessage,
  type ErrorCode,
  type LogEntry,
  PROTOCOL_VERSION,
  type ServerMessage,
} from '../shared/protocol.ts'
import { type McduWindows, parseOpen } from './mcdu.ts'
import { parseClientMessage, readKnown } from './messages.ts'
import { isAllowedHost, tabletUrls } from './network.ts'

/** A tablet that holds a button down is asked at each ping, the others at every fifth. */
const PING_MS = 2_000
const MAX_MESSAGE_BYTES = 4096
const MAX_OPEN_BYTES = 1024
const MAX_MESSAGES_PER_SECOND = 200
/** A tablet that reads this slowly is asleep or gone. It gets the full state again when it reconnects. */
const MAX_UNSENT_BYTES = 1_000_000
const LOG_BATCH_MS = 100
/** Windows ends a program a few seconds after its window is closed. */
const MAX_RELEASE_MS = 1000

const TEXT = 'text/plain; charset=utf-8'
const JSON_TYPE = 'application/json'
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': TEXT,
}

export interface GatewayOptions {
  session: Session
  aircraft: Aircraft[]
  log: typeof sharedLog
  mode: 'simulator' | 'mock'
  version: string
  /** Folder with the built tablet page. */
  uiDir: string
  mock?: Pick<MockSimulator, 'load' | 'screens'>
  /** Only on the PC where the simulator runs. */
  screens?: Pick<McduWindows, 'list' | 'picture' | 'close'> & Partial<McduWindows>
  /** The MCDU screens of an aircraft that hands them out as text. */
  texts?: { list(): Screens | undefined }
}

export interface Gateway {
  /** Resolves to the port in use. Port 0 takes any free one. After a rejection there is nothing to close. */
  listen(port: number): Promise<number>
  close(): Promise<void>
}

interface Client {
  ws: WebSocket
  /** Buttons this tablet holds down, with the epoch they were pressed in. */
  held: Map<string, number>
  answeredPing: boolean
  /** Messages since `countedFrom`, which moves on every second. */
  received: number
  countedFrom: number
}

/** Reads the page into memory. Requests are looked up by name, so none can reach another file on the disk. */
function readPage(dir: string) {
  const files = new Map<string, { type: string; body: Buffer }>()
  for (const entry of existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }) : []) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    files.set(`/${relative(dir, path).replaceAll(sep, '/')}`, {
      type: TYPES[extname(path)] ?? 'application/octet-stream',
      body: readFileSync(path),
    })
  }
  const index = files.get('/index.html')
  const connect = files.get('/connect.html')
  if (!index || !connect)
    throw new Error(`The tablet page is missing in ${dir}. Run "npm run build:ui", or download TouchDeck again.`)
  return files.set('/', index).set('/connect', connect)
}

function explain(error: unknown): { error: ErrorCode; message: string } {
  if (error instanceof CommandError) return { error: error.code, message: error.text }
  return { error: 'SIMULATOR_ERROR', message: 'The command did not reach the simulator. Try it again.' }
}

const isOwnPage = ({ host, origin = '' }: IncomingHttpHeaders) => URL.parse(origin)?.host === host?.toLowerCase()

/** Serves the tablet page and connects the tablets to the session. Throws when the page has not been built. */
export function createGateway(options: GatewayOptions): Gateway {
  const { session, aircraft, log, mode, version, uiDir, mock, screens, texts } = options
  const files = readPage(uiDir)
  const clients = new Set<Client>()
  const debugClients = new Set<Client>()
  let logBatch: LogEntry[] = []
  let logTimer: NodeJS.Timeout | undefined
  let pingTimer: NodeJS.Timeout | undefined
  let pings = 0
  /** Refused connections since the log was last told their number. */
  let refused = 0

  const server = createServer((req, res) => {
    const { host } = req.headers
    const allowed = isAllowedHost(host)
    const reply = (status: number, type: string, body: string | Buffer, more?: Record<string, string>) =>
      res
        .writeHead(status, {
          'content-type': type,
          'content-length': Buffer.byteLength(body),
          'cache-control': type === 'font/woff2' ? 'public, max-age=31536000, immutable' : 'no-cache',
          // Safari does not count a WebSocket to the same server as 'self'. A policy cannot name an IPv6 address.
          'content-security-policy': `default-src 'self'; connect-src 'self'${allowed && !host?.startsWith('[') ? ` ws://${host}` : ''}; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
          ...more,
        })
        .end(body)

    if (!allowed)
      return reply(
        403,
        TEXT,
        'TouchDeck does not answer to this name. Use an address from the TouchDeck window on the PC.',
      )
    const [path = ''] = (req.url ?? '').split('?', 1)
    const opens = req.method === 'POST' && path === '/api/mcdu/open'
    if (req.method !== 'GET' && req.method !== 'HEAD' && !opens)
      return reply(405, TEXT, 'TouchDeck only answers GET and HEAD requests.', { allow: 'GET, HEAD' })
    if (path === '/api/info') {
      const urls = tabletUrls(req.socket.localPort ?? 0)
      return reply(200, JSON_TYPE, JSON.stringify({ version, mode, urls }))
    }
    // Browsers leave out the origin only when they get something. To open a screen moves the mouse of the PC.
    if (path.startsWith('/api/mcdu') && (req.headers.origin || opens) && !isOwnPage(req.headers))
      return reply(403, TEXT, 'Only the TouchDeck page gets the screens of the MCDU.')
    if (opens) {
      if (!(Number(req.headers['content-length']) <= MAX_OPEN_BYTES))
        return reply(413, TEXT, 'This is too long.', { connection: 'close' })
      return void text(req)
        .then(async (body) => {
          screens?.open?.(parseOpen(body))
          reply(200, JSON_TYPE, JSON.stringify(await listScreens()))
        })
        .catch(() => reply(400, TEXT, 'TouchDeck does not understand this.'))
    }
    const cockpit = path === '/api/mcdu/cockpit' && screens?.cockpit?.()
    if (cockpit) return reply(200, 'image/jpeg', cockpit, { 'cross-origin-resource-policy': 'same-origin' })
    if (path === '/api/mcdu') return void listScreens().then((found) => reply(200, JSON_TYPE, JSON.stringify(found)))
    const [, id] = /^\/api\/mcdu\/(\d+)$/.exec(path) ?? []
    if (id && screens)
      return void screens.picture(id).then((picture) => {
        // With an error status, the browser would report an error for each try.
        if (typeof picture === 'string') return reply(200, JSON_TYPE, JSON.stringify({ problem: picture }))
        const etag = `"${createHash('sha1').update(picture).digest('hex')}"`
        if (req.headers['if-none-match'] === etag) return res.writeHead(304, { etag }).end()
        reply(200, 'image/png', picture, { etag, 'cross-origin-resource-policy': 'same-origin' })
      })
    const file = files.get(path)
    if (!file) return reply(404, TEXT, 'There is no such page. Open / for the cockpit or /connect for the QR code.')
    reply(200, file.type, file.body)
  })

  const listScreens = async (): Promise<Screens> => {
    const text = texts?.list()
    if (text) return text
    if (mode === 'mock') return { mock: mock?.screens() ?? {} }
    if (screens) return screens.list()
    return { problem: 'TouchDeck can show this screen only when it runs on the Windows PC with the simulator.' }
  }

  const wss = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    maxPayload: MAX_MESSAGE_BYTES,
    perMessageDeflate: false,
  })

  server.on('upgrade', (req, socket, head) => {
    const { host, origin } = req.headers
    // Browsers let any web page open a WebSocket to any address, and always say in Origin which page it was.
    const own = isAllowedHost(host) && isOwnPage(req.headers)
    if (own && req.url === '/ws') return wss.handleUpgrade(req, socket, head, (ws) => connect(ws, req))
    // One line is enough: any web page can try it thousands of times and push everything else out of the log.
    if (!own && ++refused === 1)
      log.write('warn', 'tablet', 'Refused a connection that did not come from the TouchDeck page', {
        host: host?.slice(0, 100),
        origin: origin?.slice(0, 100),
      })
    socket.on('error', () => {})
    socket.once('finish', () => socket.destroy())
    socket.end(`HTTP/1.1 ${own ? '404 Not Found' : '403 Forbidden'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  })

  function connect(ws: WebSocket, req: IncomingMessage) {
    const from = { address: req.socket.remoteAddress?.replace('::ffff:', '') }
    const client: Client = { ws, held: new Map(), answeredPing: true, received: 0, countedFrom: -Infinity }
    ws.on('error', ({ message }) => {
      log.write('warn', 'tablet', `Connection error: ${message}`, from)
      releaseHeld(client)
    })
    ws.on('pong', () => {
      client.answeredPing = true
    })
    ws.on('message', (data, isBinary) => receive(client, isBinary ? '' : data.toString()))
    ws.on('close', (code) => {
      clients.delete(client)
      debugClients.delete(client)
      releaseHeld(client)
      log.write('info', 'tablet', 'Disconnected', { ...from, code })
    })
    const choices = aircraft.map(({ key, name }) => ({ key, name }))
    send(client, { type: 'hello', protocol: PROTOCOL_VERSION, version, mode, aircraft: choices })
    for (const message of session.snapshot()) send(client, message)
    clients.add(client)
    log.write('info', 'tablet', 'Connected', from)
  }

  /** Takes text when the same message goes to several clients, so it is serialised once. */
  function send({ ws }: Client, message: ServerMessage | string) {
    if (ws.readyState !== WebSocket.OPEN) return
    ws.send(typeof message === 'string' ? message : JSON.stringify(message))
    if (ws.bufferedAmount <= MAX_UNSENT_BYTES) return
    log.write('warn', 'tablet', 'Dropped a connection that reads too slowly')
    ws.terminate()
  }

  function refuse(client: Client, reason: string) {
    log.write('warn', 'tablet', `Closed a connection: ${reason}`)
    client.ws.close(1008, reason)
    // The other side may take its time to answer the close.
    releaseHeld(client)
  }

  function receive(client: Client, text: string) {
    // Messages that were already on their way still arrive after close().
    if (client.ws.readyState !== WebSocket.OPEN) return
    const now = performance.now()
    if (now - client.countedFrom >= 1000) {
      client.countedFrom = now
      client.received = 0
    }
    if (++client.received > MAX_MESSAGES_PER_SECOND) return refuse(client, 'Too many messages')

    const message = parseClientMessage(text)
    if (message) {
      try {
        return handle(client, message)
      } catch (error) {
        return log.write('warn', 'tablet', `Refused "${message.type}": ${(error as Error).message}`)
      }
    }
    const known = readKnown(text)
    if (!known) return refuse(client, 'Not a TouchDeck message')
    log.write('warn', 'tablet', `Ignored a malformed "${known.type}" message`)
    const { type, n, id } = known
    if (type !== 'cmd' || !Number.isSafeInteger(n) || Number(n) < 0) return
    send(client, {
      type: 'ack',
      n: Number(n),
      id: typeof id === 'string' ? id : '',
      ok: false,
      error: 'BAD_MESSAGE',
      message: 'TouchDeck did not understand the tablet. Reload the page.',
    })
  }

  function handle(client: Client, message: NonNullable<ReturnType<typeof parseClientMessage>>) {
    switch (message.type) {
      case 'cmd':
        command(client, message)
        break
      case 'select':
        session.select(message.key)
        break
      case 'mock':
        if (mode !== 'mock' || !mock) throw new Error('this is not mock mode')
        if (message.aircraft !== null && !aircraft.some(({ key }) => key === message.aircraft))
          throw new Error(`unknown aircraft "${message.aircraft}"`)
        mock.load(message.aircraft)
        break
      case 'debug':
        if (!message.on) debugClients.delete(client)
        else if (!debugClients.has(client)) {
          // The history already holds what still waits in the batch.
          sendLog()
          send(client, { type: 'log', entries: log.history })
          debugClients.add(client)
        }
    }
  }

  async function command(client: Client, { type, n, ...cmd }: Extract<ClientMessage, { type: 'cmd' }>) {
    const { id, op, epoch } = cmd
    if (op === 'press' && session.canBeHeld(id)) client.held.set(id, epoch)
    if (op === 'release') client.held.delete(id)
    try {
      send(client, { type: 'ack', n, id, ok: true, confirmed: await session.command(cmd) })
    } catch (error) {
      if (!(error instanceof CommandError)) log.write('error', 'tablet', `${id} ${op}: ${(error as Error).message}`)
      send(client, { type: 'ack', n, id, ok: false, ...explain(error) })
    }
  }

  /** A tablet that disappears cannot let go of its buttons any more. */
  async function releaseHeld({ held }: Client) {
    const buttons = [...held]
    held.clear()
    await Promise.all(
      buttons.map(async ([id, epoch]) => {
        if ([...clients].some((other) => other.held.get(id) === epoch)) return
        try {
          await session.command({ epoch, id, op: 'release' })
        } catch (error) {
          log.write('debug', 'tablet', `${id} was not released: ${(error as Error).message}`)
        }
      }),
    )
  }

  function broadcast(message: ServerMessage) {
    const text = JSON.stringify(message)
    for (const client of clients) send(client, text)
  }

  function collectLog(entry: LogEntry) {
    if (debugClients.size === 0) return
    logBatch.push(entry)
    logTimer ??= setTimeout(sendLog, LOG_BATCH_MS)
  }

  function sendLog() {
    clearTimeout(logTimer)
    logTimer = undefined
    if (logBatch.length === 0) return
    const text = JSON.stringify({ type: 'log', entries: logBatch } satisfies ServerMessage)
    logBatch = []
    for (const client of debugClients) send(client, text)
  }

  function pingAll() {
    pings++
    if (pings % 300 === 0) {
      // Every ten minutes.
      if (refused > 1)
        log.write(
          'warn',
          'tablet',
          `Refused ${refused} connections in ten minutes that did not come from the TouchDeck page`,
        )
      refused = 0
    }
    for (const client of clients) {
      if (client.held.size === 0 && pings % 5 !== 0) continue
      if (!client.answeredPing) client.ws.terminate()
      client.answeredPing = false
      client.ws.ping()
    }
  }

  session.on('message', broadcast)
  log.on('entry', collectLog)

  return {
    async listen(port) {
      server.listen(port)
      await once(server, 'listening')
      server.on('error', ({ message }) => log.write('error', 'server', message))
      pingTimer = setInterval(pingAll, PING_MS)
      return (server.address() as AddressInfo).port
    },

    async close() {
      clearInterval(pingTimer)
      clearTimeout(logTimer)
      session.off('message', broadcast)
      log.off('entry', collectLog)
      screens?.close()
      const closed = new Promise((resolve) => server.close(resolve))
      server.closeAllConnections()
      for (const { ws } of clients) ws.terminate()
      // Not left to the "close" events: the caller stops the session next.
      await Promise.race([Promise.all([...clients].map(releaseHeld)), delay(MAX_RELEASE_MS, undefined, { ref: false })])
      await closed
    },
  }
}
