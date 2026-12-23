import type { ClientMessage, ServerMessage } from '../shared/protocol.ts'

export type Ack = Extract<ServerMessage, { type: 'ack' }>
type Command = Extract<ClientMessage, { type: 'cmd' }>

/** The app talks to the server only through this. */
export interface Link {
  send(message: Exclude<ClientMessage, Command>): void
  /** Resolves to the answer, or to null when the link broke before it came. */
  command(command: Omit<Command, 'type' | 'n'>): Promise<Ack | null>
  onMessage(handler: (message: Exclude<ServerMessage, Ack>) => void): void
  onState(handler: (up: boolean) => void): void
}

const RETRY_MS = 1_000
const CHECK_MS = 5_000

export function connect(url: string): Link {
  let socket: WebSocket | undefined
  let retry: ReturnType<typeof setTimeout>
  let lastCommand = 0
  const unanswered = new Map<number, (ack: Ack | null) => void>()
  let onMessage: Parameters<Link['onMessage']>[0] = () => {}
  let onState: Parameters<Link['onState']>[0] = () => {}

  const open = () => {
    const ws = new WebSocket(url)
    socket = ws
    ws.onopen = () => {
      if (ws === socket) onState(true)
    }
    ws.onclose = () => {
      if (ws === socket) lose()
    }
    ws.onmessage = ({ data }) => {
      if (ws !== socket) return
      const message = JSON.parse(data) as ServerMessage
      if (message.type !== 'ack') return onMessage(message)
      unanswered.get(message.n)?.(message)
      unanswered.delete(message.n)
    }
  }

  const lose = (retryMs = RETRY_MS) => {
    const dead = socket
    socket = undefined
    dead?.close()
    for (const answer of unanswered.values()) answer(null)
    unanswered.clear()
    onState(false)
    clearTimeout(retry)
    retry = setTimeout(open, retryMs)
  }

  const send = (message: ClientMessage) => {
    if (socket?.readyState !== WebSocket.OPEN) return false
    socket.send(JSON.stringify(message))
    return true
  }

  // A socket to a PC that crashed or left the network stays "open" for minutes. Without this check the
  // tablet would keep showing old positions as if they were live.
  setInterval(() => {
    const ws = socket
    if (!ws) return
    fetch('/api/info', { cache: 'no-store', signal: AbortSignal.timeout(CHECK_MS - 1_000) }).catch(() => {
      if (ws === socket) lose()
    })
  }, CHECK_MS)

  // While a tablet sleeps it misses messages. A new connection starts with a full state.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) lose(0)
  })

  open()
  return {
    send,
    command: (command) =>
      new Promise((resolve) => {
        const n = ++lastCommand
        if (send({ type: 'cmd', n, ...command })) unanswered.set(n, resolve)
        else resolve(null)
      }),
    onMessage(handler) {
      onMessage = handler
    },
    onState(handler) {
      onState = handler
    },
  }
}
