import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { type WebSocket, WebSocketServer } from 'ws'
import { MCDU_COLUMNS, MCDU_ROWS } from '../shared/mcdu-text.ts'

/** Keys that have another name in the Fenix than in the simulated MCDU. */
const KEYS: Record<string, string> = {
  ARROW_DOWN: 'DOWN',
  ARROW_LEFT: 'PREV',
  ARROW_RIGHT: 'NEXT',
  ARROW_UP: 'UARROW',
  ATC_COM: 'ATC',
  CLEAR: 'CLR',
  DOT: 'DECIMAL',
  FPLN: 'FPLAN',
  FUEL_PRED: 'FUEL',
  MINUS: 'PLUS',
  OVFLY: 'OVERFLY',
  RAD_NAV: 'RADNAV',
  SEC_FPLN: 'SEC',
}

/** The unit and the key of the simulated MCDU that a variable of the Fenix stands for. */
export function fenixKey(ref: string): [unit: string, key: string] | undefined {
  const [, unit, key] = /^L:S_CDU([12])_KEY_(\w+)$/.exec(ref) ?? []
  return unit && key ? [`MCDU${unit}`, KEYS[key] ?? key] : undefined
}

const SIGNS: Record<string, string> = { '☐': '#', '↑': '¤', '↓': '¥', '→': '¢', '←': '£', Δ: '&amp;', '<': '&lt;' }

/** The labels are small and white, and what belongs to them is cyan. */
const mark = (row: number) => (row === 0 || row === MCDU_ROWS - 1 ? '' : row % 2 ? 's' : 'c')

const xml = (text: string) => {
  const rows = text.toUpperCase().split('\n')
  const lines = Array.from({ length: MCDU_ROWS }, (_, row) => {
    const signs = (rows[row] ?? '').padEnd(MCDU_COLUMNS).replace(/[☐↑↓→←Δ<]/g, (sign) => SIGNS[sign] ?? sign)
    return `<line>${mark(row)}${signs}</line>`
  })
  return `<root>${lines.join('')}</root>`
}

/** Stands in for the service in which the Fenix hands out its MCDU screens. `screens` gives the text of both units. */
export async function startFenixService(screens: () => string[]) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0, handleProtocols: () => 'graphql-transport-ws' })
  await once(server, 'listening')
  const listeners = new Map<WebSocket, string>()

  const send = (page: WebSocket, id: string) => {
    for (const [index, text] of screens().entries()) {
      const dataRefs = { name: `aircraft.mcdu${index + 1}.display`, value: xml(text) }
      page.send(JSON.stringify({ id, type: 'next', payload: { data: { dataRefs } } }))
    }
  }

  server.on('connection', (page) => {
    page.on('message', (data) => {
      const { id, type } = JSON.parse(String(data))
      if (type === 'connection_init') page.send(JSON.stringify({ type: 'connection_ack' }))
      if (type !== 'subscribe') return
      listeners.set(page, id)
      send(page, id)
    })
    page.on('close', () => listeners.delete(page))
  })

  return {
    address: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/graphql/`,
    /** To be called when a screen shows something else. */
    changed: () => listeners.forEach((id, page) => void send(page, id)),
    close() {
      for (const page of server.clients) page.terminate()
      server.close()
    },
  }
}
