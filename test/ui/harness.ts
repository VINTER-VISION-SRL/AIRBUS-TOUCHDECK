import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, normalize } from 'node:path'
import { after, before } from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { type Browser, chromium, type WebSocketRoute } from 'playwright-core'
import { describeAircraft, loadAircraft } from '../../src/core/aircraft.ts'
import type { Screens } from '../../src/shared/mcdu.ts'
import {
  type AircraftView,
  type ClientMessage,
  type ControlDef,
  type ControlState,
  type ErrorCode,
  type Page as PageOfPanels,
  PROTOCOL_VERSION,
  SECTIONS,
  type ServerMessage,
} from '../../src/shared/protocol.ts'

const DIST = join(import.meta.dirname, '../../dist/ui')
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
}

/** The tablets the layout is made for, in CSS pixels. */
export const SIZES = {
  'iPad 10.9"': { width: 1180, height: 820 },
  'iPad 9.7"': { width: 1024, height: 768 },
  'iPad Pro 12.9"': { width: 1366, height: 1024 },
  'Android 10"': { width: 1280, height: 800 },
  'Android 8"': { width: 960, height: 600 },
}

type Status = Extract<ServerMessage, { type: 'status' }>
type Values = Record<string, ControlState['value'] | ControlState>
export type Command = Omit<Extract<ClientMessage, { type: 'cmd' }>, 'type' | 'n' | 'epoch'>
export interface Info {
  version: string
  mode: string
  urls: string[]
}

let browser: Browser
let origin = ''
/** What the server answers, and what the page has asked it for. */
export const api = {
  /** `GET /api/info`. `null` makes it fail. */
  info: null as Info | null,
  /** `GET /api/mcdu`. */
  mcdu: {} as Screens,
  /** `GET /api/mcdu/<id>`. */
  pictures: {} as Record<string, Buffer>,
  asked: [] as string[],
}

/** Starts the browser and a server for the built files, with the same security policy as the real one. */
export function useBrowser() {
  const server = createServer(async (request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname
    response.setHeader(
      'content-security-policy',
      `default-src 'self'; connect-src 'self' ws://${request.headers.host}; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    )
    if (path === '/api/info') {
      response.statusCode = api.info ? 200 : 503
      return response.end(JSON.stringify(api.info))
    }
    if (path.startsWith('/api/mcdu')) {
      api.asked.push(path)
      if (path === '/api/mcdu') return response.end(JSON.stringify(api.mcdu))
      const picture = api.pictures[path.slice('/api/mcdu/'.length)]
      if (!picture) return response.end(JSON.stringify({ problem: 'The window was closed.' }))
      const etag = `"${crc32(picture)}"`
      if (request.headers['if-none-match'] === etag) return response.writeHead(304).end()
      return response.setHeader('content-type', 'image/png').setHeader('etag', etag).end(picture)
    }
    const name = { '/': 'index.html', '/connect': 'connect.html' }[path] ?? normalize(path)
    try {
      const body = await readFile(join(DIST, name))
      response.setHeader('content-type', TYPES[extname(name)] ?? 'application/octet-stream').end(body)
    } catch {
      response.writeHead(404).end()
    }
  })
  before(async () => {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    browser = await chromium.launch({ channel: 'chrome' })
    // On a cold Windows PC its very first picture takes seconds, even of an empty page. No test should wait for that.
    const page = await browser.newPage()
    await page.screenshot()
    await page.close()
  })
  after(async () => {
    await browser?.close()
    server.closeAllConnections()
    server.close()
  })
}

export async function newPage(size = SIZES['iPad 9.7"']) {
  const context = await browser.newContext({
    viewport: size,
    hasTouch: true,
    isMobile: true,
    timezoneId: 'Europe/Paris',
  })
  const page = await context.newPage()
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(String(error)))
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()))
  page.setDefaultTimeout(20_000)
  await page.exposeFunction('reportViolation', (text: string) =>
    problems.push(`blocked by the security policy: ${text}`),
  )
  await page.addInitScript(() =>
    document.addEventListener('securitypolicyviolation', (event) =>
      (window as unknown as { reportViolation(text: string): void }).reportViolation(
        `${event.violatedDirective} ${event.blockedURI}`,
      ),
    ),
  )
  return { page, problems, goto: (path: string) => page.goto(origin + path) }
}

/** A tablet with the page open. The test plays the server and decides every message. */
export async function openTablet(size = SIZES['iPad 9.7"']) {
  // Without a window, the screen of an MCDU has the most words.
  Object.assign(api, { info: { version: 'test', mode: 'simulator', urls: [] }, mcdu: {}, pictures: {}, asked: [] })
  const { page, problems, goto } = await newPage(size)
  const sent: ClientMessage[] = []
  let socket: WebSocketRoute | undefined
  let accept = true
  let epoch = 1
  await page.routeWebSocket('**/ws', (ws) => {
    if (!accept) return void ws.close()
    socket = ws
    ws.onMessage((text) => {
      const message = JSON.parse(String(text)) as ClientMessage
      sent.push(message)
      if (message.type === 'cmd') tablet.onCommand(message)
    })
  })
  await page.clock.install()
  await goto('/')
  await page.evaluate(() => document.fonts.ready)
  const touch = await page.context().newCDPSession(page)
  const fingers = new Map<number, { x: number; y: number }>()
  const all = () => [...fingers].map(([id, at]) => ({ id, ...at }))
  /** What a real finger does. Give each finger a number when there are several. The time is in seconds, usually now. */
  const point = async (
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
    at = { x: 0, y: 0 },
    finger = 0,
    timestamp = Date.now() / 1_000,
  ) => {
    let touchPoints = all()
    if (type === 'touchStart' || type === 'touchMove') {
      fingers.set(finger, at)
      touchPoints = all()
    } else {
      // Chrome wants to know which finger lifts, but takes no point at all for the last one.
      touchPoints = fingers.size > 1 && type === 'touchEnd' ? touchPoints.filter(({ id }) => id === finger) : []
      if (type === 'touchEnd') fingers.delete(finger)
      else fingers.clear()
    }
    await touch.send('Input.dispatchTouchEvent', { type, touchPoints, timestamp })
  }

  const tablet = {
    page,
    problems,
    sent,
    /** Called with every command. Tests replace it to answer. */
    onCommand: (_: Extract<ClientMessage, { type: 'cmd' }>) => {},
    /** The commands so far, without counter and epoch. */
    commands: () => sent.flatMap((m) => (m.type === 'cmd' ? [(({ type, n, epoch, ...command }) => command)(m)] : [])),
    say(...messages: ServerMessage[]) {
      for (const message of messages) socket?.send(JSON.stringify(message))
    },
    hello(more: Partial<Extract<ServerMessage, { type: 'hello' }>> = {}) {
      tablet.say({
        type: 'hello',
        protocol: PROTOCOL_VERSION,
        version: '0.1.0',
        mode: 'simulator',
        aircraft: [],
        ...more,
      })
    },
    status(state: Status['state'], message: string = state, more: Partial<Status> = {}) {
      tablet.say({ type: 'status', state, message, ...more })
    },
    state(values: Values, more: { full?: boolean; epoch?: number } = {}) {
      const states = Object.entries(values).map(([id, value]) => [id, isState(value) ? value : { value }])
      tablet.say({ type: 'state', epoch, full: false, values: Object.fromEntries(states), ...more })
    },
    aircraft(aircraft: AircraftView | null, values: Values = {}) {
      tablet.say({ type: 'aircraft', epoch: ++epoch, aircraft })
      tablet.state(values, { full: true })
    },
    /** The usual greeting: an aircraft with its positions, ready to be operated. */
    async ready(aircraft: AircraftView, values: Values = {}) {
      tablet.hello()
      tablet.aircraft(aircraft, values)
      tablet.status('AIRCRAFT_READY', `${aircraft.name} is ready.`)
      await page.locator('.aircraft[data-ready]').waitFor()
    },
    answer(n: number, id: string, error?: { error: ErrorCode; message: string }) {
      tablet.say(
        error ? { type: 'ack', n, id, ok: false, ...error } : { type: 'ack', n, id, ok: true, confirmed: true },
      )
    },
    get epoch() {
      return epoch
    },
    /** Breaks the connection. With `accept: false` the server stays away. */
    async cut({ accept: is = true } = {}) {
      accept = is
      const old = socket
      socket = undefined
      await old?.close()
    },
    /** Whether the server takes new connections. */
    allow(is = true) {
      accept = is
    },
    connected: () => until(() => socket !== undefined),
    control: (id: string) => page.locator(`[data-id="${id}"]`),
    /** Stops the clock of the page. Then only `pass` lets time go by. */
    async freeze() {
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000)
    },
    pass: (ms: number) => page.clock.runFor(ms),
    /** Where an element is, for real touches. */
    async at(selector: string, x = 0.5, y = 0.5) {
      const box = await page.locator(selector).boundingBox()
      assert(box, `${selector} is not on screen`)
      return { x: box.x + box.width * x, y: box.y + box.height * y }
    },
    point,
    /**
     * A quick finger. As on a tablet, every event carries the time of the finger, here 20 ms after the last one.
     * So the finger is as fast on a busy computer, and a page that it lets go rolls on.
     */
    async drag(from: { x: number; y: number }, dx: number, dy: number, steps = 10) {
      const start = Date.now() - 20 * (steps + 1)
      const time = (i: number) => (start + 20 * i) / 1_000
      await point('touchStart', from, 0, time(0))
      for (let i = 1; i <= steps; i++)
        await point('touchMove', { x: from.x + (dx * i) / steps, y: from.y + (dy * i) / steps }, 0, time(i))
      await point('touchEnd', undefined, 0, time(steps + 1))
    },
    async tap(selector: string, x = 0.5, y = 0.5) {
      const at = await tablet.at(selector, x, y)
      await page.touchscreen.tap(at.x, at.y)
    },
    /** Holds a finger down for so long that Chrome calls it a long press, and lifts it, there or elsewhere. */
    async longPress(from: { x: number; y: number }, to = from) {
      // Chrome watches for long presses only when it makes the touches itself, from a mouse.
      await touch.send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' })
      // It never answers these, so there is nothing to wait for.
      const mouse = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', at: { x: number; y: number }) =>
        void touch.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 }).catch(() => {})
      mouse('mousePressed', from)
      await page.waitForTimeout(1_000)
      if (to !== from) mouse('mouseMoved', to)
      mouse('mouseReleased', to)
    },
    async close() {
      await page.context().close()
      assert.deepEqual(problems, [], 'errors in the browser')
    },
  }
  await tablet.connected()
  return tablet
}
export type Tablet = Awaited<ReturnType<typeof openTablet>>

const isState = (value: unknown): value is ControlState => typeof value === 'object' && value !== null

/** Waits for something that is not in the page. In the page, the locators of Playwright wait by themselves. */
export async function until(check: () => unknown, what = 'the expected state', ms = 5_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((done) => setTimeout(done, 5)))
    if (await check()) return
  assert.fail(`waited ${ms} ms for ${what}`)
}

/** A PNG picture. `grey` tells how bright each point is, from 0 to 255. */
export function png(width: number, height: number, grey: (x: number, y: number) => number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const frame = Buffer.alloc(8)
    frame.writeUInt32BE(data.length, 0)
    frame.writeUInt32BE(crc32(body), 4)
    return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head[8] = 8
  const rows = Array.from({ length: height }, (_, y) => [0, ...Array.from({ length: width }, (_, x) => grey(x, y))])
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.from(rows.flat()))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

export async function demo(key: 'demo-1' | 'demo-2' = 'demo-1'): Promise<AircraftView> {
  const { aircraft } = await loadAircraft(join(import.meta.dirname, '../fixtures/aircraft'))
  const found = aircraft.find((one) => one.key === key)
  assert(found)
  return describeAircraft(found, false)
}

/** A control for a made-up aircraft. Everything that is not given is the simplest thing possible. */
export const control = (id: string, more: Partial<ControlDef> = {}): ControlDef => ({
  id,
  section: 'overhead',
  panel: 'PANEL',
  label: id.toUpperCase(),
  type: 'korry',
  capability: 'READ_WRITE',
  ops: ['set'],
  confidence: 'high',
  ...more,
})

/** A made-up aircraft with one page per section, or with the given pages. */
export function aircraftOf(controls: ControlDef[], pages?: PageOfPanels[]): AircraftView {
  const panelsOf = (section: string) => [...new Set(controls.filter((c) => c.section === section).map((c) => c.panel))]
  const own = SECTIONS.flatMap((section) => {
    const panels = panelsOf(section)
    return panels.length ? [{ section, title: section, panels }] : []
  })
  return { key: 'made-up', name: 'Made-up 100', manual: false, pages: pages ?? own, controls }
}

/** A plausible position for every control that reports one. */
export function positionsOf({ controls }: AircraftView): Record<string, ControlState> {
  const position = ({ capability, states, value, lights }: ControlDef, i: number): ControlState => ({
    value:
      capability === 'WRITE' || capability === 'UNSUPPORTED'
        ? null
        : (states?.[i % states.length] ??
          // Without names and a range, the gateway sends the bare number of the simulator.
          (value ? Math.round(((value.min ?? 0) + (value.max ?? 100)) / 2) : lights ? null : 1)),
    ...(lights ? { lit: i % 3 ? [] : [lights[i % lights.length] ?? ''] } : {}),
  })
  return Object.fromEntries(controls.map((def, i) => [def.id, position(def, i)]))
}
