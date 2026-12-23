import type { ValueSpec } from '../../shared/protocol.ts'

/** How many steps the next notch of a drag is worth. Short drags stay exact, long ones get across big ranges. */
export function stepsPerNotch({ min, max, step = 1 }: ValueSpec, notch: number): number {
  const range = min === undefined || max === undefined ? 200 : (max - min) / step
  if (range <= 60 || notch <= 6) return 1
  if (notch <= 12) return 5
  let coarse = 10
  while (coarse < range / 20) coarse *= String(coarse).startsWith('2') ? 2.5 : 2
  return coarse
}

/** The steps a turn really makes: several at once land on round numbers, and the ends of the range stop it. */
export function stepsFrom(spec: ValueSpec, from: number, steps: number): number {
  const { min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY, step = 1, wrap } = spec
  const size = Math.abs(steps)
  const at = from / step
  const onGrid = Math.abs(at - Math.round(at)) < 1e-6
  let by = steps
  if (size > 1 && onGrid)
    by = (steps > 0 ? Math.floor(at / size + 1e-6) + 1 : Math.ceil(at / size - 1e-6) - 1) * size - Math.round(at)
  return wrap ? by : Math.min((max - from) / step, Math.max((min - from) / step, by))
}

export function valueAfter({ min, max, step = 1, wrap, decimals = 0 }: ValueSpec, from: number, steps: number): number {
  let value = from + steps * step
  if (wrap && min !== undefined && max !== undefined) {
    const span = max - min + step
    value = min + ((((value - min) % span) + span) % span)
  }
  // Rounds away what floating point adds, for example 0.1 + 0.2.
  return Number(value.toFixed(Math.max(decimals, (String(step).split('.')[1] ?? '').length)))
}
