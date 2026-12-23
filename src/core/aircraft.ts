import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AircraftView, Detected, Page } from '../shared/protocol.ts'
import { type Control, compileControl, expandMcdu, type RawControl, type RawMcdu } from './mapping.ts'

/**
 * One rule matches when every pattern it names matches. Patterns are regular expressions that ignore upper and lower
 * case. The simulator reports paths with "\", patterns are written with "/".
 */
type MatchRule = Partial<Record<keyof Detected, string>>

interface FamilyFile {
  family: string
  variants: { key: string; name: string; match: MatchRule[]; example: Detected }[]
  pages: Page[]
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
  pages: Page[]
  /** What the simulator reports for this aircraft. The mock simulator presents itself with it. */
  example: Detected
  controls: Map<string, Control>
  matches(detected: Detected): boolean
}

const readJson = <T>(...path: string[]): T => JSON.parse(readFileSync(join(...path), 'utf8')) as T

/** Loads every aircraft family below `dir`. A family with a mistake is reported and left out; the others still work. */
export function loadAircraft(dir: string): { aircraft: Aircraft[]; problems: string[] } {
  const aircraft: Aircraft[] = []
  const problems: string[] = []
  for (const folder of readdirSync(dir, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue
    try {
      aircraft.push(
        ...buildFamily(
          readJson<FamilyFile>(dir, folder.name, 'aircraft.json'),
          readJson<ControlsFile>(dir, folder.name, 'controls.json'),
        ),
      )
    } catch (error) {
      problems.push(`${folder.name}: ${(error as Error).message}`)
    }
  }
  return { aircraft, problems }
}

export function buildFamily(file: FamilyFile, { controls, mcdu }: ControlsFile): Aircraft[] {
  const raw: FamilyControl[] = [...controls, ...(mcdu ? expandMcdu(mcdu) : [])]
  const panels = new Set(file.pages.flatMap((p) => p.panels.map((panel) => `${p.section}/${panel}`)))
  return file.variants.map(({ key, name, match, example }) => {
    const compiled = new Map<string, Control>()
    for (const c of raw) {
      if (c.only && !c.only.includes(key)) continue
      if (compiled.has(c.id)) throw new Error(`${c.id}: defined twice`)
      if (!panels.has(`${c.section}/${c.panel}`)) throw new Error(`${c.id}: no page shows the panel "${c.panel}"`)
      compiled.set(c.id, compileControl(c))
    }
    const rules = match.map((rule) =>
      Object.entries(rule).map(([field, pattern]) => {
        if (field !== 'title' && field !== 'path')
          throw new Error(`${key}: a match rule has "title" and "path", not "${field}"`)
        return { field, re: new RegExp(pattern, 'i') } as const
      }),
    )
    return {
      key,
      name,
      family: file.family,
      pages: file.pages,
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
  family: a.family,
  manual,
  pages: a.pages,
  controls: [...a.controls.values()].map((c) => c.def),
})
