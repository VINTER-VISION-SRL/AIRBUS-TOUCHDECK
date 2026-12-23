import { type ClientMessage, OPS } from '../shared/protocol.ts'

/** The mock can also load no aircraft at all. */
type MockMessage = { type: 'mock'; aircraft: string | null }
type Check = (value: unknown) => boolean

const text =
  (max: number): Check =>
  (v) =>
    typeof v === 'string' && v.length <= max
const whole =
  (min: number, max = Number.MAX_SAFE_INTEGER): Check =>
  (v) =>
    Number.isSafeInteger(v) && Number(v) >= min && Number(v) <= max
const or =
  (empty: null | undefined, check: Check): Check =>
  (v) =>
    v === empty || check(v)

const id = text(64)
const FIELDS: Record<ClientMessage['type'], Record<string, Check>> = {
  cmd: {
    n: whole(0),
    epoch: whole(0),
    id,
    op: (v) => OPS.some((op) => op === v),
    value: or(undefined, (v) => text(32)(v) || Number.isFinite(v)),
    count: or(undefined, whole(1, 100)),
  },
  select: { key: or(null, id) },
  debug: { on: (v) => typeof v === 'boolean' },
  mock: { aircraft: or(null, id) },
}

/** A message of a type TouchDeck knows, whatever its fields hold. Null for everything else. */
export function readKnown(json: string): (Record<string, unknown> & Pick<ClientMessage, 'type'>) | null {
  try {
    const message = JSON.parse(json)
    return typeof message?.type === 'string' && Object.hasOwn(FIELDS, message.type) ? message : null
  } catch {
    return null
  }
}

/** Null unless every field is there, has the right type and size, and nothing else came with it. */
export function parseClientMessage(json: string): ClientMessage | MockMessage | null {
  const message = readKnown(json)
  if (!message) return null
  const fields = FIELDS[message.type]
  const complete = Object.entries(fields).every(([name, check]) => check(message[name]))
  const known = Object.keys(message).every((name) => name === 'type' || Object.hasOwn(fields, name))
  return complete && known ? (message as ClientMessage) : null
}
