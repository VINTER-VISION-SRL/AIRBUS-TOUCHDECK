/**
 * The MCDU screens of the Fenix A320 as text.
 *
 * The Fenix runs a small web service on the simulator PC. It hands out what each MCDU shows and sends it again with
 * every change. TouchDeck only listens there: keys go through the simulator like every other control. Address and
 * format are the ones MobiFlight uses for hardware MCDUs, see docs/A320.md.
 */
import { WebSocket } from 'ws'
import type { Screens } from '../shared/mcdu.ts'
import { MCDU_COLUMNS, MCDU_ROWS, type McduColour, type McduRun, type McduText } from '../shared/mcdu-text.ts'

const SERVICE = 'ws://localhost:8083/graphql/'
const UNITS = ['aircraft.mcdu1.display', 'aircraft.mcdu2.display']
const QUERY = 'subscription Screens($names: [String!]!) { dataRefs(names: $names) { name value } }'
const RETRY_MS = 3000

const COLOURS: Record<string, McduColour> = {
  w: 'white',
  a: 'amber',
  c: 'cyan',
  g: 'green',
  m: 'magenta',
  y: 'yellow',
}
const SIGNS: Record<string, string> = { '#': '☐', '¤': '↑', '¥': '↓', '¢': '→', '£': '←', '&': 'Δ' }
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

const plain = (text: string) =>
  text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, decimal, hex, name) =>
    name ? (ENTITIES[name] ?? whole) : String.fromCodePoint(decimal ? Number(decimal) : Number.parseInt(hex, 16)),
  )

/** Reads a screen: one XML element per line. In its text a small letter is no character, it sets colour or size. */
export function readScreen(xml: string): McduText {
  const cells: McduRun[] = []
  for (const [, , line = ''] of xml.matchAll(/<([\w.:-]+)(?:\s[^<>]*)?>([^<]*)<\/\1>/g)) {
    let colour: McduColour = 'white'
    let small = false
    for (const char of plain(line)) {
      if (char === 's' || char === 'l') small = char === 's'
      else if (COLOURS[char]) colour = COLOURS[char]
      else cells.push({ text: SIGNS[char] ?? char, colour, ...(small && { small }) })
    }
  }
  return Array.from({ length: MCDU_ROWS }, (_, row) => {
    const runs: McduRun[] = []
    for (const cell of cells.slice(row * MCDU_COLUMNS, (row + 1) * MCDU_COLUMNS)) {
      const last = runs.at(-1)
      if (last?.colour === cell.colour && last.small === cell.small) last.text += cell.text
      else runs.push(cell)
    }
    return runs
  })
}

interface Message {
  type?: string
  payload?: { data?: { dataRefs?: { name?: unknown; value?: unknown } } }
}

/**
 * Listens until `close` is called and comes back by itself when the aircraft is loaded later or again.
 * `show` gets no screen when the connection is lost: an old page must not look like a live one.
 */
export function watchFenixMcdu(
  show: (unit: number, screen: McduText | undefined) => void,
  note: (text: string) => void,
  service = SERVICE,
): { close(): void } {
  let socket: WebSocket
  let retry: NodeJS.Timeout | undefined
  let closed = false
  let told = ''
  // There are two ways to speak GraphQL over a web socket. A service that names none speaks the older one.
  let dialects = ['graphql-ws', 'graphql-transport-ws']

  const tell = (text: string) => {
    if (text !== told) note(text)
    told = text
  }

  const connect = () => {
    let wait = RETRY_MS
    let live = false
    const ws = new WebSocket(service, dialects, { handshakeTimeout: 5000, maxPayload: 1_000_000 })
    socket = ws
    const send = (message: object) => ws.send(JSON.stringify(message))
    ws.on('open', () => send({ type: 'connection_init', payload: {} }))
    ws.on('message', (data) => {
      if (closed) return
      let message: Message
      try {
        message = JSON.parse(String(data))
      } catch {
        return
      }
      if (message.type === 'connection_ack') {
        const type = ws.protocol === 'graphql-transport-ws' ? 'subscribe' : 'start'
        send({ id: '1', type, payload: { query: QUERY, variables: { names: UNITS } } })
        tell('Listening to the MCDU screens of the Fenix.')
      } else if (message.type === 'ping') send({ type: 'pong' })
      else if (message.type === 'error' || message.type === 'connection_error')
        tell(`The Fenix does not hand out its MCDU screens: ${JSON.stringify(message.payload).slice(0, 200)}`)
      const { name, value } = message.payload?.data?.dataRefs ?? {}
      const unit = UNITS.indexOf(String(name)) + 1
      if (!unit || typeof value !== 'string') return
      live = true
      show(unit, readScreen(value))
    })
    ws.on('error', (error) => {
      if (dialects.length && error.message === 'Server sent no subprotocol') {
        dialects = []
        wait = 0
      } else if (!closed) tell(`No MCDU screens from the Fenix yet: ${error.message || 'no answer'}`)
    })
    ws.on('close', () => {
      if (live && !closed) UNITS.forEach((_, index) => void show(index + 1, undefined))
      if (!closed) retry = setTimeout(connect, wait)
    })
  }

  connect()
  return {
    close() {
      closed = true
      clearTimeout(retry)
      socket.terminate()
    },
  }
}

/** Keeps what the MCDUs show while the loaded aircraft hands it out as text. */
export function createMcduTexts(note: (text: string) => void, service?: string) {
  let watcher: ReturnType<typeof watchFenixMcdu> | undefined
  let text: Record<string, McduText> = {}

  const close = () => {
    watcher?.close()
    watcher = undefined
    text = {}
  }

  return {
    /** To be called when another aircraft is loaded, or none. */
    follow(hasText: boolean) {
      if (hasText === Boolean(watcher)) return
      close()
      if (!hasText) return
      watcher = watchFenixMcdu(
        (unit, screen) => {
          const { [`mcdu${unit}`]: _, ...others } = text
          text = screen ? { ...others, [`mcdu${unit}`]: screen } : others
        },
        note,
        service,
      )
    },
    /** Nothing when the loaded aircraft does not hand out its screens as text. */
    list(): Screens | undefined {
      if (!watcher) return
      return Object.keys(text).length ? { text } : { problem: 'Waiting for the MCDU screens of the Fenix …' }
    },
    close,
  }
}
