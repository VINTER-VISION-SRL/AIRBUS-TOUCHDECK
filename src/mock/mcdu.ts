/**
 * The screens of the MCDUs of the mock simulator. They hear only the keys that have reached the mock aircraft, so a
 * letter on the tablet has made the whole way there and back. They are no real pages, and they say so.
 */

const WIDTH = 24

/** The title of each page, by the name that its key has in the aircraft. */
const PAGES: Record<string, string> = {
  DIR: 'DIR TO',
  PROG: 'PROGRESS',
  PERF: 'PERF',
  INIT: 'INIT',
  DATA: 'DATA INDEX',
  FPLAN: 'F-PLN',
  RADNAV: 'RADIO NAV',
  FUEL: 'FUEL PRED',
  SEC: 'SEC F-PLN',
  ATC: 'ATC COMM',
  MENU: 'MCDU MENU',
  AIRPORT: 'AIRPORT',
}

/** What stands above and beside a line key before anybody types. */
const FIELDS: Record<string, [string, string]> = {
  'MENU LSK1L': ['', '<FMGC'],
  'MENU LSK2L': ['', '<ATSU'],
  'INIT LSK1L': ['CO RTE', '__________'],
  'INIT LSK1R': ['FROM/TO', '____/____'],
  'INIT LSK2L': ['ALTN/CO RTE', '----/------'],
  'INIT LSK3L': ['FLT NBR', '________'],
  'INIT LSK5L': ['COST INDEX', '___'],
  'INIT LSK6L': ['CRZ FL/TEMP', '_____/___'],
}

const SIGNS: Record<string, string> = { SLASH: '/', SPACE: ' ', DECIMAL: '.', OVERFLY: 'Δ' }

const both = (left: string, right: string) => left.padEnd(WIDTH - right.length) + right

export class MockMcdu {
  #page = 'MENU'
  #sheet = 1
  #first = 1
  #typed = ''
  /** What the user has put beside the line keys. */
  #entries = new Map<string, string>()

  press(key: string) {
    const typed = this.#typed
    const field = `${this.#page} ${key}`
    if (PAGES[key]) [this.#page, this.#sheet, this.#first] = [key, 1, 1]
    else if (key === 'NEXT') this.#sheet = (this.#sheet % 3) + 1
    else if (key === 'PREV') this.#sheet = ((this.#sheet + 1) % 3) + 1
    else if (key === 'UARROW') this.#first = Math.min(this.#first + 1, 20)
    else if (key === 'DOWN') this.#first = Math.max(this.#first - 1, 1)
    else if (key.startsWith('LSK')) {
      if (typed === 'CLR') this.#entries.delete(field)
      else if (typed) this.#entries.set(field, typed.slice(0, 11))
      this.#typed = ''
    } else if (key === 'CLR') this.#typed = typed ? (typed === 'CLR' ? '' : typed.slice(0, -1)) : 'CLR'
    else if (key === 'PLUS') this.#typed = typed.endsWith('-') ? `${typed.slice(0, -1)}+` : `${typed}-`
    else if ((SIGNS[key] ?? key).length === 1 && typed.length < WIDTH - 2)
      this.#typed = (typed === 'CLR' ? '' : typed) + (SIGNS[key] ?? key)
  }

  /** 14 lines with 24 characters, like a real MCDU. */
  get text(): string {
    const title = PAGES[this.#page] ?? ''
    const lines = [1, 2, 3, 4, 5, 6].flatMap((line) => {
      const [left, right] = ['L', 'R'].map((side): [string, string] => {
        const field = `${this.#page} LSK${line}${side}`
        const [label, value] = FIELDS[field] ?? ['', this.#page === 'FPLAN' ? this.#leg(line, side) : '']
        return [label, this.#entries.get(field) ?? value]
      }) as [[string, string], [string, string]]
      return [both(left[0] && ` ${left[0]}`, right[0]), both(left[1], right[1])]
    })
    return [
      both(`DEMO${title.padStart((WIDTH + title.length) / 2 - 4)}`, `${this.#sheet}/3`),
      ...lines,
      this.#typed || 'NOT A REAL SCREEN'.padStart((WIDTH + 17) >> 1),
    ].join('\n')
  }

  /** A route without real names, long enough for the arrow keys. */
  #leg(line: number, side: string) {
    const leg = this.#first + line - 1
    return side === 'L' ? `WPT${String(leg).padStart(2, '0')}` : `${leg * 10}NM`
  }
}
