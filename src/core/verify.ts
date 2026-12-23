import type { ControlDef, Detected } from '../shared/protocol.ts'
import type { Session } from './session.ts'

/** Written by `--verify` and read by scripts/matrix.ts to fill the tables in docs/A320.md, A340.md and A350.md. */
export interface VerifyReport {
  /** Mock reports show that the software works. They say nothing about the real aircraft. */
  mode: 'simulator' | 'mock'
  version: string
  /** ISO time. */
  started: string
  simulator: string
  /** Variant key, for example `a350-900`. */
  aircraft: string
  detected: Detected
  checks: Check[]
}

export interface Check {
  id: string
  /**
   * pass: moved, reported back and put back. fail: see detail. manual: nothing to read back.
   * skipped: not touched, see detail.
   */
  result: 'pass' | 'fail' | 'manual' | 'skipped'
  /**
   * Did the person at the cockpit see it move, or show the same value? Missing when nobody was asked.
   * Only this proves a mapping: the simulator may store and report a value under a misspelt variable name.
   */
  seen?: boolean
  detail?: string
  /** Other controls whose state changed during the check. */
  effects?: string[]
}

export interface VerifyOptions {
  /** Asks the person at the cockpit about one control. Without it nobody is asked and no button is pressed. */
  ask?: (control: ControlDef, check: Check) => Promise<boolean | 'repeat' | undefined>
  onCheck?: (check: Check, done: number, total: number) => void
  signal?: AbortSignal
  pauseMs?: number
}

export async function verify(_session: Session, _options: VerifyOptions = {}): Promise<Check[]> {
  throw new Error('not implemented')
}
