import type { McduText } from './mcdu-text.ts'

/** The answer to `/api/mcdu`: the windows of the simulator that can hold the screen of an MCDU. */
export interface Screens {
  windows?: { id: string; title: string }[]
  /** The window of each unit, the same on all tablets. */
  units?: Record<string, string>
  /** What the PC does for a unit, or why it could not do it. */
  jobs?: Record<string, ScreenJob>
  /** The aircraft is loaded, so a page can ask for its screens by itself. */
  ready?: boolean
  /** The values of the aircraft say that it has no electrical power. */
  cold?: boolean
  /** Why there are none, in words for the user. */
  problem?: string
  /** The aircraft hands out what its units show as text. Then no window is needed. */
  text?: Record<string, McduText>
  /** The mock simulator has no windows, but the text of each unit. */
  mock?: Record<string, string>
}

/** What the PC does to show a screen, or why it could not do it. */
export interface ScreenJob {
  /** In words for the user. */
  text: string
  running: boolean
  /** The number of a picture of the cockpit, `/api/mcdu/cockpit`. The user can tap the screen in it. */
  cockpit?: number
}

/** What a tablet sends to `/api/mcdu/open` to see the screen of a unit. */
export interface OpenScreen {
  unit: string
  /** Where the user has tapped the screen in the picture of the cockpit, as parts of its width and height. */
  x?: number
  y?: number
  /** The window that the user has chosen instead. Empty means none of them. */
  window?: string
}
