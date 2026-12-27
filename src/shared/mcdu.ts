/** The answer to `/api/mcdu`: the windows of the simulator that can hold the screen of an MCDU. */
export interface Screens {
  windows?: { id: string; title: string }[]
  /** The window of each unit, the same on all tablets. */
  units?: Record<string, string>
  job?: ScreenJob
  /** Why there are none, in words for the user. */
  problem?: string
  /** The mock simulator has no windows, so the page draws a screen of its own. */
  mock?: true
}

/** What the PC does after a tap on "Show the screen", or why it could not do it. */
export interface ScreenJob {
  unit: string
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
