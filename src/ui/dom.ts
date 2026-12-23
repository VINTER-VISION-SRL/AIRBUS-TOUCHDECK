/** Creates an element. `true` sets an empty attribute, `false` leaves it out. Text is never read as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | boolean> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [name, value] of Object.entries(attributes))
    if (value !== false) el.setAttribute(name, value === true ? '' : value)
  el.append(...children)
  return el
}

/** What this tablet keeps from one visit to the next. Private windows may refuse storage. Then it keeps nothing. */
export const memory = {
  get(key: string) {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value)
    } catch {}
  },
}
