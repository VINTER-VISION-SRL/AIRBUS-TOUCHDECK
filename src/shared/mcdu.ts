/** The answer to `/api/mcdu`: the windows of the simulator that can hold the screen of an MCDU. */
export interface Screens {
  windows?: { id: string; title: string }[]
  /** Why there are none, in words for the user. */
  problem?: string
  /** The mock simulator has no windows, so the page draws a screen of its own. */
  mock?: true
}
