/** Tells screen readers where a slider stands. */
export function describe(
  slider: HTMLElement,
  { min, max, now }: { min?: number | undefined; max?: number | undefined; now: string | number | null },
  text: string,
) {
  for (const [name, value] of Object.entries({ valuemin: min, valuemax: max, valuenow: now, valuetext: text }))
    if (value === undefined || value === null) slider.removeAttribute(`aria-${name}`)
    else slider.setAttribute(`aria-${name}`, String(value))
}
