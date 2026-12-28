import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Board, idsOf } from '../shared/board.ts'
import type { Guide } from '../shared/guide.ts'
import { type AircraftView, type Detected, type Keyboard, MAX_ID, type Page, SECTIONS } from '../shared/protocol.ts'
import { checkBoard } from './board.ts'
import { checkGuide } from './guide.ts'
import {
  type Control,
  checkFields,
  compileControl,
  expandMcdu,
  keyboardUnits,
  type RawControl,
  type RawMcdu,
  reason,
} from './mapping.ts'

/**
 * One rule matches when every pattern it names matches. Patterns are regular expressions that ignore upper and lower
 * case. The simulator reports paths with "\", patterns are written with "/".
 */
type MatchRule = Partial<Record<keyof Detected, string>>

interface FamilyFile {
  family: string
  /** Where the text of the MCDU screens comes from, when the aircraft does not draw it for TouchDeck itself. */
  mcduText?: 'fenix'
  variants: { key: string; name: string; match: MatchRule[]; example: Detected }[]
  /** `board` is the name of a file in the folder `boards`. */
  pages: (Omit<Page, 'board'> & { board?: string })[]
}

/** `only` limits a control to some variants of the family. */
type FamilyControl = RawControl & { only?: string[] }

interface ControlsFile {
  controls: FamilyControl[]
  mcdu?: RawMcdu | null
}

export interface Aircraft {
  key: string
  name: string
  family: string
  mcduText?: 'fenix'
  pages: Page[]
  keyboards: Keyboard[]
  /** Missing when the folder has none. */
  guide?: Guide
  /** What the simulator reports for this aircraft. The mock simulator presents itself with it. */
  example: Detected
  controls: Map<string, Control>
  matches(detected: Detected): boolean
}

/** Notepad may put an invisible byte order mark in front of a file. */
export const parseJson = (text: string) => JSON.parse(text.replace(/^\uFEFF/, ''))

/**
 * Loads every aircraft family below `dir`. A control with a mistake is left out, and one line says so. A family is left
 * out as a whole when one of its files cannot be understood: exactly one aircraft must match, and that is only safe to
 * say when every rule is there.
 */
export function loadAircraft(dir: string): { aircraft: Aircraft[]; problems: string[] } {
  const aircraft: Aircraft[] = []
  // Variants share most controls. The same mistake in several of them is one problem.
  const problems = new Set<string>()
  for (const folder of readdirSync(dir, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue
    let file = ''
    const read = (name: string, of = folder.name) => {
      file = `${of}/${name}`
      return parseJson(readFileSync(join(dir, file), 'utf8'))
    }
    try {
      const controls: ControlsFile = read('controls.json')
      if (!Array.isArray(controls.controls)) throw new Error('"controls" must be a list')
      checkFields(controls, { controls: 1, mcdu: 1 })
      const leaveOut = (mistake: string, file = 'controls.json') =>
        problems.add(`${folder.name}/${file}: ${mistake}. TouchDeck leaves this out.`)
      // With "base", an aircraft has the pages and boards of another folder and only its own controls.
      const { base, ...own } = read('aircraft.json')
      if (base !== undefined && (own.pages || !/^[\w-]+$/.test(base)))
        throw new Error('"base" takes the place of "pages"')
      const pages = base ? read('aircraft.json', base).pages : own.pages
      const family = buildFamily({ ...own, pages }, controls, leaveOut, (name) => read(name, base))
      const keys = [...aircraft, ...family].map((a) => a.key)
      const twice = keys.find((key, i) => keys.indexOf(key) < i)
      if (twice) throw new Error(`the key "${twice}" is used twice`)
      aircraft.push(...family)
      const source = [folder.name, base].find((name) => name && existsSync(join(dir, name, 'guide.json')))
      if (!source) continue
      try {
        const raw = read('guide.json', source)
        for (const one of family) {
          const { guide, mistakes, unread } = checkGuide(raw, one.pages, (id) => one.controls.get(id)?.def)
          one.guide = guide
          // A guide that was written for another aircraft may wait for what this one does not report.
          for (const mistake of [...mistakes, ...(source === folder.name ? unread : [])])
            leaveOut(mistake, 'guide.json')
        }
      } catch (error) {
        // Without its guide the aircraft can still be flown.
        const why = error instanceof TypeError ? 'this is not a guide' : reason(error)
        leaveOut(why.replace(/\s+/g, ' '), 'guide.json')
      }
    } catch (error) {
      // The text of a file error names the folders of this computer. The text of a JSON error can have several lines.
      const why = 'code' in (error as Error) ? 'the file is missing or cannot be read' : reason(error)
      problems.add(`${file}: ${why.replace(/\s+/g, ' ')}. TouchDeck leaves this aircraft out.`)
    }
  }
  return { aircraft, problems: [...problems] }
}

/**
 * `onMistake` gets a line for each control, or part of a board, that is left out. Without it the first mistake is an
 * error. `read` reads another file of the family.
 */
export function buildFamily(
  file: FamilyFile,
  { controls, mcdu }: ControlsFile,
  onMistake: (mistake: string, file?: string) => void = (mistake) => {
    throw new Error(mistake)
  },
  read: (name: string) => Board = (name) => {
    throw new Error(`there is no file "${name}"`)
  },
): Aircraft[] {
  checkFields(file, { family: 1, variants: 1, pages: 1, mcduText: 1 })
  if (typeof file.family !== 'string' || !file.family) throw new Error('"family" must be a text, for example "A330"')
  if (file.mcduText !== undefined && file.mcduText !== 'fenix') throw new Error('"mcduText" must be "fenix"')
  for (const page of file.pages) {
    checkFields(page, { section: 1, title: 1, panels: 1, board: 1 })
    if (!SECTIONS.includes(page.section)) throw new Error(`unknown section "${page.section}"`)
    if (!page.title) throw new Error(`a page of the section "${page.section}" has no title`)
    if (!page.panels === !page.board) throw new Error(`the page "${page.title}" needs either "panels" or "board"`)
  }
  for (const variant of file.variants) {
    checkFields(variant, { key: 1, name: 1, match: 1, example: 1 })
    if (variant.key?.length > MAX_ID) throw new Error(`the key "${variant.key}" has more than ${MAX_ID} characters`)
  }
  const variants = file.variants.map((v) => v.key)
  const panels = new Set(file.pages.flatMap((p) => p.panels?.map((panel) => `${p.section}/${panel}`) ?? []))
  const byId = new Map(controls.map((c) => [c?.id, c]))
  const onBoard = new Set<string>()
  const pages = file.pages.map(({ board: name, ...page }): Page => {
    if (!name) return page
    const file = `boards/${name}.json`
    const content = read(file)
    const { board, mistakes } = checkBoard(content, byId)
    for (const mistake of mistakes) onMistake(mistake, file)
    // Also the controls of a part that has a mistake. One line about it is enough.
    for (const id of idsOf(content)) onBoard.add(id)
    return { ...page, board }
  })
  let keys: RawControl[] = []
  let keyboards: Keyboard[] = []
  if (mcdu)
    try {
      keys = expandMcdu(mcdu)
      keyboards = keyboardUnits(mcdu)
    } catch (error) {
      onMistake(`mcdu: ${reason(error)}`)
    }
  return file.variants.map(({ key, name, match, example }) => {
    if (!key || !name || !match || !example) throw new Error('every variant needs "key", "name", "match" and "example"')
    const compiled = new Map<string, Control>()
    const seen = new Set<string>()
    /** Adds a control of this variant, or returns what is wrong with it. */
    const add = (c: FamilyControl, i: number): string[] => {
      if (typeof c?.id !== 'string') return [`entry ${i + 1} has no id`]
      const { only = variants } = c
      if (!Array.isArray(only) || !only.length || only.some((variant) => !variants.includes(variant)))
        return [`${c.id}: "only" must be a list of variants of this aircraft: ${variants.join(', ')}`]
      if (!only.includes(key)) return []
      if (seen.has(c.id)) {
        // Nobody knows which one is right, so the first one goes as well.
        compiled.delete(c.id)
        return [`${c.id}: defined twice`]
      }
      seen.add(c.id)
      if (!panels.has(`${c.section}/${c.panel}`) && !onBoard.has(c.id))
        return [
          `${c.id}: no page of the section "${c.section}" shows the panel "${c.panel}", and no board shows the control`,
        ]
      try {
        compiled.set(c.id, compileControl(c))
        return []
      } catch (error) {
        return [(error as Error).message]
      }
    }
    for (const mistake of controls.flatMap(add)) onMistake(mistake)
    for (const { def } of compiled.values()) {
      const from = def.value?.stepFrom
      const wrong = from && Object.keys(from.at).find((name) => !compiled.get(from.id)?.def.states?.includes(name))
      if (wrong === undefined) continue
      compiled.delete(def.id)
      onMistake(`${def.id}: "stepFrom" names the position "${wrong}" of "${from?.id}", which does not exist`)
    }
    for (const [panel, unit] of Map.groupBy(keys, (c) => c.panel)) {
      const mistakes = unit.flatMap(add)
      // What is wrong with a keyboard is wrong with each of its keys. One line is enough.
      if (mistakes.length === unit.length) onMistake(`all keys of ${panel}, for example ${mistakes[0]}`)
      else for (const mistake of mistakes) onMistake(mistake)
    }
    const rules = match.map((rule) =>
      Object.entries(rule).map(([field, pattern]) => {
        if (field !== 'title' && field !== 'path')
          throw new Error(`${key}: a match rule has "title" and "path", not "${field}"`)
        if (!pattern) throw new Error(`${key}: the "${field}" of a match rule is empty and would fit every aircraft`)
        return { field, re: new RegExp(pattern, 'i') } as const
      }),
    )
    return {
      key,
      name,
      family: file.family,
      ...(file.mcduText && { mcduText: file.mcduText }),
      pages,
      keyboards,
      example,
      controls: compiled,
      matches: (detected) =>
        rules.some(
          (rule) => rule.length > 0 && rule.every(({ field, re }) => re.test(detected[field].replaceAll('\\', '/'))),
        ),
    }
  })
}

/** The one aircraft that matches, or null. Two matches are as bad as none: guessing could send wrong commands. */
export function detectAircraft(list: Aircraft[], detected: Detected): Aircraft | null {
  const found = list.filter((a) => a.matches(detected))
  return found.length === 1 ? (found[0] ?? null) : null
}

export const describeAircraft = (a: Aircraft, manual: boolean): AircraftView => ({
  key: a.key,
  name: a.name,
  manual,
  pages: a.pages,
  ...(a.keyboards.length && { keyboards: a.keyboards }),
  ...(a.guide && { guide: a.guide }),
  controls: [...a.controls.values()].map((c) => c.def),
})
