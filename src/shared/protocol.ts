/**
 * Contract between the TouchDeck server and the tablet UI.
 *
 * The UI only knows controls, states and operations. Simulator variable names never
 * cross this boundary, except as text in the debug log and in error messages.
 */

import type { Board } from './board.ts'
import type { Guide } from './guide.ts'

export const PROTOCOL_VERSION = 1

export const CONNECTION_STATES = [
  'DISCONNECTED',
  'CONNECTING',
  'CONNECTED',
  'RECONNECTING',
  'SIMULATOR_UNAVAILABLE',
  'AIRCRAFT_UNSUPPORTED',
  'AIRCRAFT_LOADING',
  'AIRCRAFT_READY',
] as const
export type ConnectionState = (typeof CONNECTION_STATES)[number]

export const SECTIONS = ['overhead', 'fcu', 'efis', 'pedestal', 'mcdu', 'ecam', 'displays', 'flight'] as const
export type Section = (typeof SECTIONS)[number]

/**
 * toggle: two latching positions. selector: three or more positions. button: momentary.
 * korry: illuminated pushbutton. rotary: number with steps, optional push and pull.
 * lever: detents (`states`) or continuous (`value`). display: read only.
 */
export const CONTROL_TYPES = ['toggle', 'selector', 'button', 'korry', 'rotary', 'lever', 'display'] as const
export type ControlType = (typeof CONTROL_TYPES)[number]

export type Capability = 'READ' | 'WRITE' | 'READ_WRITE' | 'UNSUPPORTED'

/** How well the mapping is supported by evidence. It does not mean "tested in the simulator". */
export const CONFIDENCES = ['high', 'medium', 'low'] as const
export type Confidence = (typeof CONFIDENCES)[number]

export const OPS = ['set', 'press', 'release', 'inc', 'dec', 'push', 'pull'] as const
export type Op = (typeof OPS)[number]

/** Characters that a tablet can send back: the id of a control or an aircraft, and the name of a position. */
export const MAX_ID = 64
export const MAX_POSITION = 32

export interface ValueSpec {
  min?: number
  max?: number
  step?: number
  wrap?: boolean
  unit?: string
  decimals?: number
  /**
   * What one click is depends on the position of the control `id`: 100 or 1000 ft. In a position that `at` does not
   * list, nobody knows what the knob turns.
   */
  stepFrom?: { id: string; at: Record<string, number> }
}

export interface ControlDef {
  id: string
  section: Section
  panel: string
  label: string
  type: ControlType
  capability: Capability
  ops: Op[]
  guard?: boolean
  /** Position labels in physical order. */
  states?: string[]
  value?: ValueSpec
  /** Legends that can light up, in display order. */
  lights?: string[]
  confidence: Confidence
  note?: string
}

/** `value` is a position label, a number, or null while the simulator has not reported it. */
export interface ControlState {
  value: string | number | null
  /** Legends that are lit now. Missing until the simulator has reported everything that the lights depend on. */
  lit?: string[]
}

/** A page shows either panels, each with its controls in a row, or a piece of the real cockpit. */
export interface Page {
  section: Section
  title: string
  panels?: string[]
  board?: Board
}

/** A panel that is a keyboard: unit number `unit` of the kind `name`, for example `MCDU`. Its keys are its controls. */
export interface Keyboard {
  panel: string
  name: string
  unit: string
}

export interface AircraftChoice {
  key: string
  name: string
}

export interface AircraftView {
  key: string
  /** Shown to the user, for example `A350-900`. */
  name: string
  /** True when the user picked the aircraft by hand. */
  manual: boolean
  pages: Page[]
  /** Missing when the aircraft has none. */
  keyboards?: Keyboard[]
  /** Missing when the aircraft has none. */
  guide?: Guide
  controls: ControlDef[]
}

export interface Detected {
  title: string
  /** Tablets, the log and reports get it without what comes before the packages: that can name a person. */
  path: string
}

export interface LogEntry {
  /** Milliseconds since the epoch. */
  t: number
  level: 'debug' | 'info' | 'warn' | 'error'
  area: string
  msg: string
  data?: Record<string, unknown>
}

export type ErrorCode =
  | 'BAD_MESSAGE'
  | 'NOT_READY'
  | 'STALE_AIRCRAFT'
  | 'UNKNOWN_CONTROL'
  | 'UNSUPPORTED'
  | 'BAD_VALUE'
  | 'NO_RESPONSE'
  | 'SIMULATOR_ERROR'

export type ServerMessage =
  | { type: 'hello'; protocol: number; version: string; mode: 'simulator' | 'mock'; aircraft: AircraftChoice[] }
  | { type: 'status'; state: ConnectionState; message: string; simulator?: string; detected?: Detected }
  /** Always followed by a full `state` message with the same epoch. Null clears the cockpit. */
  | { type: 'aircraft'; epoch: number; aircraft: AircraftView | null }
  /** `full` replaces everything known, otherwise only the listed controls changed. */
  | { type: 'state'; epoch: number; full: boolean; values: Record<string, ControlState> }
  /** `confirmed` is true when the simulator reported the requested state back. */
  | { type: 'ack'; n: number; id: string; ok: true; confirmed: boolean }
  | { type: 'ack'; n: number; id: string; ok: false; error: ErrorCode; message: string }
  | { type: 'log'; entries: LogEntry[] }

/**
 * Only `cmd` is answered. A `select` is refused while no aircraft is loaded, the link is down or the simulator reports a
 * known aircraft, and the last `status` already says so. A `mock` is refused only outside mock mode, where no tablet
 * offers it. The keys for both come from `hello`. Every refusal is in the log.
 */
export type ClientMessage =
  /** `count` repeats `inc` and `dec`. Everything else happens once. */
  | { type: 'cmd'; n: number; epoch: number; id: string; op: Op; value?: string | number; count?: number }
  /** Manual aircraft choice. Null returns to automatic detection. */
  | { type: 'select'; key: string | null }
  | { type: 'debug'; on: boolean }
  /** Mock mode only: load another simulated aircraft. Null unloads it, as if no flight were loaded. */
  | { type: 'mock'; aircraft: string | null }
