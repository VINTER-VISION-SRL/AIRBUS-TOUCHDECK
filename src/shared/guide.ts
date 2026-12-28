/** The guide leads through a whole flight, one step at a time. An aircraft can have one: `guide.json` in its folder. */

export interface GuideControl {
  id: string
  /** The positions that finish the step, the wanted one first. Without them the user ticks the step by hand. */
  is?: string[]
}

export interface GuideStep {
  /** The action in plain words. No two steps of a phase have the same. */
  do: string
  /** The position as the cockpit writes it. */
  to?: string
  why: string
  /** For what TouchDeck cannot do itself. */
  how?: string
  controls?: GuideControl[]
  /** The page for a step without a control: `section/title`. */
  panel?: string
}

export interface GuidePhase {
  title: string
  steps: GuideStep[]
}

export interface Guide {
  /** Whose order the steps follow. */
  credit: string
  phases: GuidePhase[]
}

/** Who says that a step is done: the simulator or the user. Or the user leaves it out. */
export type Mark = 'auto' | 'hand' | 'skip'

/** What a tablet keeps of a flight. Phases go by their titles. */
export interface Progress {
  phase: string
  marks: Record<string, Mark>
  finished: string[]
}

export type PositionOf = (id: string) => string | number | null

const keyOf = (phase: GuidePhase, step: GuideStep) => `${phase.title}/${step.do}`

/** The simulator can tell when such a step is done. */
export const isAutomatic = ({ controls = [] }: GuideStep) => controls.some(({ is }) => is)

/** True when the simulator reports every wanted position. Null when it does not report one of the controls. */
export function reported({ controls = [] }: GuideStep, positionOf: PositionOf): boolean | null {
  const wanted = controls.flatMap(({ id, is }) => (is ? [{ is, value: positionOf(id) }] : []))
  if (!wanted.length || wanted.some(({ value }) => value === null)) return null
  return wanted.every(({ is, value }) => is.includes(String(value)))
}

/** A finished phase keeps its marks, because later phases move the same switches again. */
export function markOf(
  { marks, finished }: Progress,
  phase: GuidePhase,
  step: GuideStep,
  positionOf: PositionOf,
): Mark | undefined {
  const kept = marks[keyOf(phase, step)]
  const now = reported(step, positionOf) ? 'auto' : undefined
  return finished.includes(phase.title) ? (kept ?? now) : (now ?? kept)
}

/** The user ticks a step, or skips it where only the simulator can tick. The next tap takes that back. */
export function tap(progress: Progress, phase: GuidePhase, step: GuideStep): Progress {
  const key = keyOf(phase, step)
  const { [key]: mark, ...marks } = progress.marks
  if (!mark) marks[key] = isAutomatic(step) ? 'skip' : 'hand'
  return { ...progress, marks }
}

export function finish(progress: Progress, phase: GuidePhase, positionOf: PositionOf): Progress {
  const marks = { ...progress.marks }
  for (const step of phase.steps) {
    const mark = markOf(progress, phase, step, positionOf)
    if (mark) marks[keyOf(phase, step)] = mark
  }
  return { ...progress, marks, finished: [...new Set([...progress.finished, phase.title])] }
}

/** Opens a finished phase again, without its marks. */
export function again(progress: Progress, phase: GuidePhase): Progress {
  const own = new Set(phase.steps.map((step) => keyOf(phase, step)))
  return {
    ...progress,
    marks: Object.fromEntries(Object.entries(progress.marks).filter(([key]) => !own.has(key))),
    finished: progress.finished.filter((title) => title !== phase.title),
  }
}

/** What cannot be read starts a new flight. */
export function readProgress(text: string | null): Progress {
  const blank = { phase: '', marks: {}, finished: [] }
  try {
    return { ...blank, ...JSON.parse(text ?? '{}') }
  } catch {
    return blank
  }
}
