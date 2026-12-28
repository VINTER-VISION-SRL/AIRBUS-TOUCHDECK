/** What an MCDU shows, as text. An aircraft that hands it out needs no picture of its screen. */

export const MCDU_ROWS = 14
export const MCDU_COLUMNS = 24

export type McduColour = 'white' | 'amber' | 'cyan' | 'green' | 'magenta' | 'yellow'

/** Characters side by side that look the same. Blanks count, so the texts of a full row add up to 24 characters. */
export interface McduRun {
  text: string
  colour: McduColour
  small?: true
}

/** The rows from top to bottom: title, six pairs of label and line, scratchpad. */
export type McduText = McduRun[][]
