import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { type IncomingHttpHeaders, request } from 'node:http'
import { connect as connectTcp, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type TestContext, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { type ClientOptions, WebSocket } from 'ws'
import { type Aircraft, loadAircraft } from '../../src/core/aircraft.ts'
import { log } from '../../src/core/log.ts'
import { type Control, compileControl } from '../../src/core/mapping.ts'
import { Session } from '../../src/core/session.ts'
import { createGateway, type GatewayOptions } from '../../src/server/gateway.ts'
import type { Op, ServerMessage } from '../../src/shared/protocol.ts'
import { FakeBridge } from '../helpers/fake-bridge.ts'

const { aircraft } = loadAircraft('test/fixtures/aircraft')
const PAGE: Record<string, string> = {
  'index.html': '<title>cockpit</title>',
  'connect.html': '<title>connect</title>',
  'app.js': 'start()',
  'app.css': 'body {}',
  'manifest.webmanifest': '{}',
  'fonts/b612.woff2': 'font',
  'icons/icon.svg': '<svg/>',
  'icons/icon.png': 'png',
}

function start(t: TestContext, options: Partial<GatewayOptions> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'touchdeck-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const uiDir = join(dir, 'ui')
  for (const folder of ['fonts', 'icons']) mkdirSync(join(uiDir, folder), { recursive: true })
  for (const [name, text] of Object.entries(PAGE)) writeFileSync(join(uiDir, name), text)
  writeFileSync(join(dir, 'secret.txt'), 'secret')

  const bridge = new FakeBridge()
  const session = new Session(bridge, options.aircraft ?? aircraft)
  const gateway = createGateway({ session, aircraft, log, mode: 'simulator', version: '1.2.3', uiDir, ...options })
  t.after(async () => {
    await gateway.close()
    session.stop()
  })
  return { bridge, session, gateway }
}

/**
 * On macOS, port 0 can be a port that another program already has on 127.0.0.1 alone. The tests connect to 127.0.0.1
 * and would reach that program instead of the gateway.
 */
async function isShared(port: number): Promise<boolean> {
  if (process.platform !== 'darwin') return false
  const probe = createServer().listen(port, '127.0.0.1')
  const shared = await once(probe, 'listening').then(
    () => false,
    (error) => error.code === 'EADDRINUSE',
  )
  probe.close()
  return shared
}

async function startReady(t: TestContext, options?: Partial<GatewayOptions>) {
  for (;;) {
    const all = start(t, options)
    const { bridge, session, gateway } = all
    session.start()
    bridge.emit('open', 'Test simulator')
    bridge.emit('aircraft', { title: 'TouchDeck Demo One', path: '' })
    bridge.emit('values', { 'L:DEMO_BAT1': 0 })
    const port = await gateway.listen(0)
    if (!(await isShared(port))) return { ...all, port }
    await gateway.close()
  }
}

async function until<T>(what: string, find: () => T | undefined | false): Promise<T> {
  for (let i = 0; i < 1000; i++) {
    const found = find()
    if (found) return found
    await sleep(5)
  }
  throw new Error(`Waited too long for ${what}`)
}

type Message<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>

async function connect(port: number, options: ClientOptions = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: `http://127.0.0.1:${port}`, ...options })
  const messages: ServerMessage[] = []
  let closedWith: number | undefined
  let pings = 0
  let n = 0
  ws.on('message', (data) => messages.push(JSON.parse(data.toString())))
  ws.on('close', (code) => {
    closedWith = code
  })
  ws.on('ping', () => pings++)
  const all = <T extends ServerMessage['type']>(type: T) => messages.filter((m) => m.type === type) as Message<T>[]
  const send = (message: unknown) => ws.send(typeof message === 'string' ? message : JSON.stringify(message))
  const ackOf = (wanted: number) => until(`ack ${wanted}`, () => all('ack').find((ack) => ack.n === wanted))
  await until('the first messages', () => all('state').length > 0)
  return {
    ws,
    messages,
    all,
    send,
    ackOf,
    closed: () => until('the connection to close', () => closedWith),
    pinged: () => until('a ping', () => pings > 0),
    command(id: string, op: Op, more: { value?: string | number; epoch?: number } = {}) {
      send({ type: 'cmd', n: ++n, epoch: 1, id, op, ...more })
      return ackOf(n)
    },
    /** Everything sent to the server before this has been handled when it resolves. */
    async settle() {
      send({ type: 'cmd', n: 999_999 })
      await ackOf(999_999)
      messages.splice(0, messages.length, ...messages.filter((m) => m.type !== 'ack' || m.n !== 999_999))
    },
  }
}

function http(
  port: number,
  path: string,
  { method = 'GET', headers = {} }: { method?: string; headers?: object } = {},
) {
  return new Promise<{ status?: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
    // fetch() would clean up the path and set its own Host.
    const req = request({ host: '127.0.0.1', port, path, method, headers: { ...headers } }, async (res) => {
      let body = ''
      for await (const chunk of res) body += chunk
      resolve({ status: res.statusCode, headers: res.headers, body })
    })
    req.on('error', reject).end()
  })
}

test('serves the page with the right types, caching and security headers', async (t) => {
  const { port } = await startReady(t)
  const expected: [string, string, string][] = [
    ['/', 'text/html; charset=utf-8', PAGE['index.html'] ?? ''],
    ['/?from=qr', 'text/html; charset=utf-8', PAGE['index.html'] ?? ''],
    ['/connect', 'text/html; charset=utf-8', PAGE['connect.html'] ?? ''],
    ['/app.js', 'text/javascript; charset=utf-8', 'start()'],
    ['/app.css', 'text/css; charset=utf-8', 'body {}'],
    ['/manifest.webmanifest', 'application/manifest+json', '{}'],
    ['/icons/icon.svg', 'image/svg+xml', '<svg/>'],
    ['/icons/icon.png', 'image/png', 'png'],
    ['/fonts/b612.woff2', 'font/woff2', 'font'],
  ]
  for (const [path, type, content] of expected) {
    const { status, headers, body } = await http(port, path)
    assert.deepEqual([status, headers['content-type'], body], [200, type, content], path)
    assert.equal(headers['cache-control'], path.endsWith('.woff2') ? 'public, max-age=31536000, immutable' : 'no-cache')
  }

  const { headers, status, body } = await http(port, '/', { method: 'HEAD' })
  assert.deepEqual([status, headers['content-length'], body], [200, String(PAGE['index.html']?.length), ''])
  const policy = String(headers['content-security-policy'])
  assert.match(policy, /default-src 'self';/)
  assert.ok(policy.includes(`connect-src 'self' ws://127.0.0.1:${port};`), policy)
  const v6 = await http(port, '/', { headers: { host: `[::1]:${port}` } })
  assert.match(String(v6.headers['content-security-policy']), /connect-src 'self';/)
  assert.match(policy, /frame-ancestors 'none'/)
  assert.doesNotMatch(policy, /unsafe|\*/)
  assert.equal(headers['x-content-type-options'], 'nosniff')
  assert.equal(headers['referrer-policy'], 'no-referrer')
})

test('tells the page the version, the mode and the addresses for a tablet', async (t) => {
  const { port } = await startReady(t)
  const { headers, body } = await http(port, '/api/info')
  assert.equal(headers['content-type'], 'application/json')
  const { urls, ...rest } = JSON.parse(body)
  assert.deepEqual(rest, { version: '1.2.3', mode: 'simulator' })
  assert.ok(Array.isArray(urls))
  for (const url of urls) assert.match(url, new RegExp(`^http://[\\w.-]+:${port}$`))
})

test('shows the page the screens of the MCDU', async (t) => {
  let picture: Buffer | string = Buffer.from('picture 1')
  const asked: string[] = []
  const screens = {
    list: async () => ({ windows: [{ id: '17', title: 'MCDU' }] }),
    picture: async (id: string) => {
      asked.push(id)
      return picture
    },
    close: () => void asked.push('close'),
  }
  const { port, gateway } = await startReady(t, { screens })
  const list = await http(port, '/api/mcdu')
  assert.deepEqual([list.status, list.headers['content-type']], [200, 'application/json'])
  assert.deepEqual(JSON.parse(list.body), { windows: [{ id: '17', title: 'MCDU' }] })

  const first = await http(port, '/api/mcdu/17')
  assert.deepEqual([first.status, first.headers['content-type'], first.body], [200, 'image/png', 'picture 1'])
  assert.equal(first.headers['cross-origin-resource-policy'], 'same-origin')
  const headers = { 'if-none-match': first.headers.etag, origin: `http://127.0.0.1:${port}` }
  const same = await http(port, '/api/mcdu/17', { headers })
  assert.deepEqual([same.status, same.body], [304, ''])
  picture = Buffer.from('picture 2')
  const next = await http(port, '/api/mcdu/17', { headers })
  assert.deepEqual([next.status, next.body], [200, 'picture 2'])
  // Not an error status: the browser would report one for each try.
  picture = 'It is closed.'
  const none = await http(port, '/api/mcdu/17')
  assert.deepEqual([none.status, JSON.parse(none.body)], [200, { problem: 'It is closed.' }])

  asked.length = 0
  for (const path of ['/api/mcdu', '/api/mcdu/17'])
    assert.equal((await http(port, path, { headers: { origin: 'http://evil.example' } })).status, 403)
  for (const path of ['/api/mcdu/', '/api/mcdu/x', '/api/mcdu/17/1', '/api/mcdu/-1'])
    assert.equal((await http(port, path)).status, 404, path)
  assert.deepEqual(asked, [])
  await gateway.close()
  assert.deepEqual(asked, ['close'])
})

test('tells the page when there can be no screens of the MCDU', async (t) => {
  const simulator = { load() {}, screens: () => ({ mcdu1: 'MENU' }) }
  const mock = await startReady(t, { mode: 'mock', mock: simulator })
  assert.deepEqual(JSON.parse((await http(mock.port, '/api/mcdu')).body), { mock: { mcdu1: 'MENU' } })
  const elsewhere = await startReady(t)
  assert.match(JSON.parse((await http(elsewhere.port, '/api/mcdu')).body).problem, /PC with the simulator/)
  for (const { port } of [mock, elsewhere]) assert.equal((await http(port, '/api/mcdu/17')).status, 404)
})

test('answers only with files of the page', async (t) => {
  const { port } = await startReady(t)
  const paths = [
    '/nothing',
    '/fonts',
    '/fonts/',
    '/ws',
    '/api',
    '/__proto__',
    '/../secret.txt',
    '/../../../../../../etc/passwd',
    '/..%2fsecret.txt',
    '/%2e%2e/secret.txt',
    '/..\\secret.txt',
    '/fonts/../../secret.txt',
    '//secret.txt',
    '/index.html%00.js',
  ]
  for (const path of paths) {
    const { status, body } = await http(port, path)
    assert.equal(status, 404, path)
    assert.doesNotMatch(body, /secret/, path)
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
    const { status, headers } = await http(port, '/', { method })
    assert.deepEqual([status, headers.allow], [405, 'GET, HEAD'], method)
  }
})

test('refuses a page address that is not this computer', async (t) => {
  const { port } = await startReady(t)
  for (const host of ['evil.example', `evil.example:${port}`, 'localhost.evil.example']) {
    for (const path of ['/', '/api/info', '/api/mcdu', '/api/mcdu/17']) {
      const { status, headers, body } = await http(port, path, { headers: { host } })
      assert.equal(status, 403)
      assert.doesNotMatch(JSON.stringify(headers) + body, /evil|cockpit<|urls/)
    }
  }
  assert.equal((await http(port, '/', { headers: { host: `localhost:${port}` } })).status, 200)
})

test('does not start without the built page', (t) => {
  assert.throws(
    () => start(t, { uiDir: join(tmpdir(), 'touchdeck-missing') }),
    /tablet page is missing.*npm run build:ui/,
  )
  assert.throws(() => start(t, { uiDir: 'test/fixtures' }), /tablet page is missing/)
})

test('greets a tablet with hello and the whole current state', async (t) => {
  const { port } = await startReady(t)
  const { messages } = await connect(port)
  const [hello, status, loaded, state] = messages
  assert.deepEqual(hello, {
    type: 'hello',
    protocol: 1,
    version: '1.2.3',
    mode: 'simulator',
    aircraft: [
      { key: 'demo-1', name: 'Demo One' },
      { key: 'demo-2', name: 'Demo Two' },
    ],
  })
  assert.ok(status?.type === 'status' && status.state === 'AIRCRAFT_READY')
  assert.ok(loaded?.type === 'aircraft' && loaded.epoch === 1 && loaded.aircraft?.key === 'demo-1')
  assert.ok(state?.type === 'state' && state.full && state.values['elec.bat1']?.value === 'OFF')
  assert.equal(messages.length, 4)
})

test('a command reaches the simulator, every tablet sees the new state, the sender gets the answer', async (t) => {
  const { port, bridge } = await startReady(t)
  const [one, two] = [await connect(port), await connect(port)]
  const answer = one.command('elec.bat1', 'set', { value: 'AUTO' })
  await until('the action', () => bridge.sent.length > 0)
  assert.deepEqual(bridge.sent, ['L:DEMO_BAT1=1'])
  assert.deepEqual(one.all('ack'), [], 'answered before the simulator confirmed')

  bridge.emit('values', { 'L:DEMO_BAT1': 1, 'L:DEMO_BAT1_FAULT': 0 })
  assert.deepEqual(await answer, { type: 'ack', n: 1, id: 'elec.bat1', ok: true, confirmed: true })
  for (const tablet of [one, two]) {
    const state = await until('the new state', () => tablet.all('state').find(({ full }) => !full))
    assert.deepEqual(state, {
      type: 'state',
      epoch: 1,
      full: false,
      values: { 'elec.bat1': { value: 'AUTO', lit: [] } },
    })
  }
  await two.settle()
  assert.deepEqual(two.all('ack'), [])

  one.ws.close()
  await one.closed()
  bridge.emit('values', { 'L:DEMO_BAT1': 0 })
  await until('the next state', () => two.all('state').at(-1)?.values['elec.bat1']?.value === 'OFF')
})

test('explains why a command was refused, without internal details', async (t) => {
  const { port, bridge } = await startReady(t)
  const tablet = await connect(port)
  const refused = async (...command: Parameters<typeof tablet.command>) => {
    const ack = await tablet.command(...command)
    assert.ok(!ack.ok)
    return [ack.error, ack.message]
  }
  assert.deepEqual(await refused('elec.bat1', 'set', { value: 'AUTO', epoch: 0 }), [
    'STALE_AIRCRAFT',
    'The aircraft has changed',
  ])
  assert.deepEqual(await refused('elec.nothing', 'press'), [
    'UNKNOWN_CONTROL',
    'This aircraft has no control "elec.nothing"',
  ])
  assert.equal((await refused('elec.bat1', 'press'))[0], 'UNSUPPORTED')
  assert.equal((await refused('elec.bat1', 'set', { value: 'SIDEWAYS' }))[0], 'BAD_VALUE')
  assert.deepEqual(bridge.sent, [])

  bridge.execute = () => {
    throw new Error('ECONNRESET at 0x1234')
  }
  assert.deepEqual(await refused('apu.start', 'press'), [
    'SIMULATOR_ERROR',
    'The command did not reach the simulator. Try it again.',
  ])
})

test('answers a malformed command and keeps the connection', async (t) => {
  const { port, bridge } = await startReady(t)
  const tablet = await connect(port)
  const message = 'TouchDeck did not understand the tablet. Reload the page.'
  tablet.send({ type: 'cmd', n: 7, epoch: 1, id: 'elec.bat1', op: 'explode' })
  assert.deepEqual(await tablet.ackOf(7), {
    type: 'ack',
    n: 7,
    id: 'elec.bat1',
    ok: false,
    error: 'BAD_MESSAGE',
    message,
  })
  tablet.send({ type: 'cmd', n: 8, epoch: 1, id: ['elec.bat1'], op: 'press' })
  assert.deepEqual(await tablet.ackOf(8), { type: 'ack', n: 8, id: '', ok: false, error: 'BAD_MESSAGE', message })

  // Without a usable number there is nothing to answer to.
  for (const n of [undefined, -1, 1.5, '9', 2 ** 53])
    tablet.send({ type: 'cmd', n, epoch: 1, id: 'elec.bat1', op: 'set' })
  for (const type of ['select', 'debug', 'mock']) tablet.send({ type })
  await tablet.settle()
  assert.equal(tablet.all('ack').length, 2)
  assert.equal(tablet.ws.readyState, WebSocket.OPEN)
  assert.deepEqual(bridge.sent, [])
})

test('closes a connection that does not speak the protocol', async (t) => {
  const { port } = await startReady(t)
  for (const message of ['', 'hello', '[]', '{"type":"reboot"}', Buffer.from('{"type":"debug","on":false}')]) {
    const tablet = await connect(port)
    tablet.ws.send(message)
    assert.equal(await tablet.closed(), 1008, String(message))
    assert.deepEqual(tablet.all('ack'), [])
  }
})

test('refuses a WebSocket from another web page or for another name', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { port } = await startReady(t)
  const own = `127.0.0.1:${port}`
  const attempts: [number, string, ClientOptions][] = [
    [403, 'an endless name', { origin: `http://${'x'.repeat(10_000)}` }],
    [403, 'no origin', { origin: undefined }],
    [403, 'another site', { origin: 'https://evil.example' }],
    [403, 'another port of this PC', { origin: `http://127.0.0.1:${port + 1}` }],
    [403, 'a local file or a sandboxed frame', { origin: 'null' }],
    [403, 'a look-alike', { origin: `http://${own}.evil.example` }],
    [403, 'a name with this address inside', { origin: `http://${own}@evil.example` }],
    [403, 'DNS rebinding', { origin: `http://evil.example:${port}`, headers: { host: `evil.example:${port}` } }],
  ]
  for (const [status, what, options] of attempts) {
    const ws = new WebSocket(`ws://${own}/ws`, { origin: `http://${own}`, ...options })
    const [error] = await once(ws, 'error', { signal: AbortSignal.timeout(5000) })
    assert.equal(error.message, `Unexpected server response: ${status}`, what)
  }
  // Any web page can try it thousands of times. A line for each would push everything else out of the log.
  const refused = () => log.history.filter(({ msg }) => msg.includes('did not come from the TouchDeck page'))
  assert.equal(refused().length, 1)
  assert.ok(JSON.stringify(refused()).length < 500, 'the endless name is in the log')
  t.mock.timers.tick(600_000)
  assert.match(refused()[1]?.msg ?? '', /^Refused 8 connections /)
  t.mock.timers.tick(600_000)
  assert.equal(refused().length, 2, 'wrote a line although nobody was refused')

  const elsewhere = new WebSocket(`ws://${own}/other`, { origin: `http://${own}` })
  const [error] = await once(elsewhere, 'error', { signal: AbortSignal.timeout(5000) })
  assert.equal(error.message, 'Unexpected server response: 404')

  // The same page under the other names of this PC works.
  const tablet = await connect(port, { origin: `http://localhost:${port}`, headers: { host: `LOCALHOST:${port}` } })
  await tablet.settle()
})

test('closes a connection that sends too much', async (t) => {
  const { port, bridge } = await startReady(t)
  const [large, fast, normal] = [await connect(port), await connect(port), await connect(port)]
  large.send({ type: 'debug', on: false, padding: 'x'.repeat(4096) })
  assert.equal(await large.closed(), 1009)

  for (let i = 0; i < 250; i++) fast.send({ type: 'debug', on: false })
  fast.send({ type: 'cmd', n: 1, epoch: 1, id: 'apu.start', op: 'press' })
  assert.equal(await fast.closed(), 1008)
  assert.deepEqual(bridge.sent, [], 'a command after the limit was carried out')

  for (let i = 0; i < 150; i++) normal.send({ type: 'debug', on: false })
  await normal.settle()
})

test('drops a tablet that stops reading, and only that one', async (t) => {
  const { port, session } = await startReady(t)
  const [stuck, normal] = [await connect(port), await connect(port)]
  stuck.ws.pause()
  const entry = { t: 0, level: 'debug', area: 'test', msg: 'x'.repeat(50_000) } as const
  // How much the operating system takes before anything waits in TouchDeck differs from system to system.
  let sent = 0
  await until('the drop', () => {
    session.emit('message', { type: 'log', entries: [entry] })
    sent++
    return log.history.some(({ msg }) => msg.startsWith('Dropped a connection'))
  })
  stuck.ws.resume()
  assert.equal(await stuck.closed(), 1006)
  await until('all messages', () => normal.all('log').length === sent)
  await normal.settle()
})

test('drops a tablet that does not answer a ping', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { port } = await startReady(t)
  const [silent, normal] = [await connect(port, { autoPong: false }), await connect(port)]
  t.mock.timers.tick(10_000)
  await Promise.all([silent.pinged(), normal.pinged()])
  await normal.settle()
  t.mock.timers.tick(10_000)
  assert.equal(await silent.closed(), 1006)
  await normal.settle()
})

test('lets go of a button within four seconds when the tablet is gone without a word', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { port, bridge } = await startReady(t)
  const [holds, idle] = [await connect(port, { autoPong: false }), await connect(port, { autoPong: false })]
  await holds.command('elec.idg1', 'press')
  t.mock.timers.tick(2_000)
  await holds.pinged()
  assert.deepEqual(bridge.sent, ['L:DEMO_IDG1=1'])
  t.mock.timers.tick(2_000)
  await until('the release', () => bridge.sent.length > 1)
  assert.deepEqual(bridge.sent, ['L:DEMO_IDG1=1', 'L:DEMO_IDG1=0'])
  assert.equal(await holds.closed(), 1006)
  // No button hangs on this one, so it has more time to answer.
  await idle.settle()
})

test('a button that only another aircraft can hold down does not count as held', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const [one, two] = aircraft as [Aircraft, Aircraft]
  const start = two.controls.get('elec.idg1') as Control
  const other = { ...two, controls: new Map([...two.controls, ['apu.start', start]]) }
  const { port } = await startReady(t, { aircraft: [one, other] })
  const tablet = await connect(port, { autoPong: false })
  await tablet.command('apu.start', 'press')
  // A tablet that holds a button is dropped when it leaves one ping without an answer.
  t.mock.timers.tick(4_000)
  await tablet.settle()
})

test('lets go of the buttons a tablet held when it disappears', async (t) => {
  const { port, bridge } = await startReady(t)
  const [one, two] = [await connect(port), await connect(port)]
  const [down, up] = ['L:DEMO_IDG1=1', 'L:DEMO_IDG1=0']

  await one.command('elec.idg1', 'press')
  await one.command('apu.start', 'press')
  await two.command('elec.idg1', 'press')
  one.ws.terminate()
  await one.closed()
  await two.settle()
  assert.deepEqual(bridge.sent, [down, 'B:DEMO_APU_START=1', down], 'released although another tablet holds it')

  bridge.sent = []
  two.ws.terminate()
  await until('the release', () => bridge.sent.length > 0)
  assert.deepEqual(bridge.sent, [up])

  // A refused connection lets go at once, not when the tablet has answered.
  for (const message of ['nonsense', 'x'.repeat(5000)]) {
    const three = await connect(port)
    bridge.sent = []
    await three.command('elec.idg1', 'press')
    three.ws.pause()
    three.send(message)
    await until('the release', () => bridge.sent.length > 1)
    assert.deepEqual(bridge.sent, [down, up])
    three.ws.resume()
    await three.closed()
  }

  // A button that was released is left alone.
  const four = await connect(port)
  await four.command('elec.idg1', 'press')
  await four.command('elec.idg1', 'release')
  four.ws.close()
  await four.closed()
  await (await connect(port)).settle()
  assert.deepEqual(bridge.sent, [down, up, down, up])

  // A press from before the aircraft was loaded again is over, so it does not count as holding.
  const [before, after] = [await connect(port), await connect(port)]
  await before.command('elec.idg1', 'press')
  bridge.emit('aircraft', { title: 'TouchDeck Demo Two', path: '' })
  bridge.emit('values', { 'L:DEMO_BAT1': 0 })
  bridge.sent = []
  await after.command('elec.idg1', 'press', { epoch: 2 })
  after.ws.terminate()
  await until('the release', () => bridge.sent.length > 1)
  assert.deepEqual(bridge.sent, [down, up])
})

test('sends the log only to tablets that asked for it', async (t) => {
  const { port } = await startReady(t)
  const [reader, other] = [await connect(port), await connect(port)]
  log.write('info', 'test', 'before')
  reader.send({ type: 'debug', on: true })
  reader.send({ type: 'debug', on: true })
  await reader.settle()
  const messages = () => reader.all('log').flatMap(({ entries }) => entries.map(({ msg }) => msg))
  assert.equal(messages().filter((msg) => msg === 'before').length, 1)

  for (const msg of ['one', 'two', 'three']) log.write('debug', 'test', msg)
  await until('the new entries', () => messages().includes('three'))
  const batch = reader.all('log').at(-1)?.entries.slice(-3)
  assert.deepEqual(
    batch?.map(({ msg }) => msg),
    ['one', 'two', 'three'],
    'not sent as one batch',
  )

  // An entry still waiting in the batch is in the history as well. A new reader gets it once.
  log.write('info', 'test', 'waiting')
  const late = await connect(port)
  late.send({ type: 'debug', on: true })
  await until('the history', () => late.all('log').length > 0)
  await until('the batch', () => messages().includes('waiting'))
  await late.settle()
  assert.equal(late.all('log').flatMap(({ entries }) => entries.filter(({ msg }) => msg === 'waiting')).length, 1)

  reader.send({ type: 'debug', on: false })
  await reader.settle()
  const before = reader.all('log').length
  log.write('info', 'test', 'after')
  await until('the entry', () => late.all('log').some(({ entries }) => entries.some(({ msg }) => msg === 'after')))
  await Promise.all([reader.settle(), other.settle()])
  assert.equal(reader.all('log').length, before)
  assert.deepEqual(other.all('log'), [])
})

test('a tablet can choose the aircraft when it was not recognised', async (t) => {
  const { port, bridge } = await startReady(t)
  const [one, two] = [await connect(port), await connect(port)]
  const current = () => two.all('aircraft').at(-1)?.aircraft?.key

  // Refused, because the aircraft was recognised.
  one.send({ type: 'select', key: 'demo-2' })
  await one.settle()
  await two.settle()
  assert.equal(current(), 'demo-1')

  bridge.emit('aircraft', { title: 'Something else', path: '' })
  await until('no aircraft', () => current() === undefined)
  one.send({ type: 'select', key: 'demo-2' })
  await until('the chosen aircraft', () => current() === 'demo-2')
})

test('loads another simulated aircraft in mock mode only', async (t) => {
  const loaded: (string | null)[] = []
  const mock = {
    screens: () => ({}),
    load(key: string | null) {
      if (key === 'demo-1') throw new Error('failed')
      loaded.push(key)
    },
  }
  const real = await connect((await startReady(t, { mode: 'simulator', mock })).port)
  real.send({ type: 'mock', aircraft: 'demo-2' })
  await real.settle()
  assert.deepEqual(loaded, [])

  const tablet = await connect((await startReady(t, { mode: 'mock', mock })).port)
  assert.equal(tablet.all('hello')[0]?.mode, 'mock')
  for (const key of ['demo-2', 'demo-1', 'unknown', null]) tablet.send({ type: 'mock', aircraft: key })
  await tablet.settle()
  assert.deepEqual(loaded, ['demo-2', null])
})

test('close() ends every connection and lets go of held buttons', async (t) => {
  const listeners = log.listenerCount('entry')
  const { port, bridge, session, gateway } = await startReady(t)
  const tablet = await connect(port)
  await tablet.command('elec.idg1', 'press')
  // A connection that never sends a request.
  const idle = connectTcp(port, '127.0.0.1')
  await once(idle, 'connect')
  idle.on('error', () => {})
  const idleClosed = new Promise((resolve) => idle.on('close', resolve))

  await gateway.close()
  assert.deepEqual(bridge.sent, ['L:DEMO_IDG1=1', 'L:DEMO_IDG1=0'])
  assert.equal(await tablet.closed(), 1006)
  await idleClosed
  await assert.rejects(http(port, '/'), { code: 'ECONNREFUSED' })
  assert.equal(session.listenerCount('message'), 0)
  assert.equal(log.listenerCount('entry'), listeners)
  await gateway.close()
})

test('close() releases every held button once and does not wait for a long queue', async (t) => {
  const idg2 = compileControl({
    id: 'elec.idg2',
    section: 'overhead',
    panel: 'ELEC',
    label: 'IDG 2',
    type: 'button',
    write: { press: 'L:DEMO_IDG2=1', release: 'L:DEMO_IDG2=0' },
    confidence: 'medium',
    sources: ['test'],
  })
  const withTwo = aircraft.map((a) => ({ ...a, controls: new Map([...a.controls, ['elec.idg2', idg2]]) }))

  const { port, bridge, gateway } = await startReady(t, { aircraft: withTwo })
  const [one, two] = [await connect(port), await connect(port)]
  await one.command('elec.idg2', 'press')
  await one.command('elec.idg1', 'press')
  await two.command('elec.idg1', 'press')
  bridge.sent = []
  await gateway.close()
  assert.deepEqual(bridge.sent.sort(), ['L:DEMO_IDG1=0', 'L:DEMO_IDG2=0'])

  const other = await startReady(t)
  const hasty = await connect(other.port)
  for (let n = 1; n < 150; n++) hasty.send({ type: 'cmd', n, epoch: 1, id: 'elec.idg1', op: 'press' })
  await hasty.settle()
  const started = performance.now()
  await other.gateway.close()
  assert.ok(performance.now() - started < 2000, 'waited for the whole queue')
})

test('reports a busy port', async (t) => {
  const { port } = await startReady(t)
  const { gateway } = start(t)
  await assert.rejects(gateway.listen(port), { code: 'EADDRINUSE' })
})
