import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'

type Rgb = number[]

const css = await readFile(join(import.meta.dirname, '../../src/ui/app.css'), 'utf8')
const blockOf = (selector: string) => css.split(`\n${selector} {`)[1]?.split('\n}')[0] ?? ''
const day = { ...tokensIn(blockOf(':root')) }
const night = { ...day, ...tokensIn(blockOf(':root[data-night]')) }

function tokensIn(block: string): Record<string, Rgb> {
  const found = [...block.matchAll(/--([\w-]+): #([0-9a-f]{6});/g)]
  return Object.fromEntries(
    found.map(([, name = '', hex = '']) => [name, [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))]),
  )
}
const mix = (a: Rgb, share: number, b: Rgb) => a.map((part, i) => part * share + (b[i] ?? 0) * (1 - share))
const luminance = (rgb: Rgb) => {
  const [r = 0, g = 0, b = 0] = rgb.map((part) => {
    const c = part / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: Rgb, b: Rgb) => {
  const [dark = 0, light = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (light + 0.05) / (dark + 0.05)
}

for (const [name, tokens] of Object.entries({ day, night })) {
  const of = (token: string): Rgb => tokens[token] ?? assert.fail(`${token} is missing in app.css`)
  const atLeast = (wanted: number, what: string, a: Rgb, b: Rgb) =>
    assert(contrast(a, b) >= wanted, `${what} has a contrast of ${contrast(a, b).toFixed(2)}, wanted ${wanted}`)

  test(`${name}: every text has a contrast of at least 4.5 to what it stands on`, () => {
    atLeast(4.5, 'legend on the panel', of('legend'), of('panel'))
    atLeast(4.5, 'legend in a well', of('legend'), of('well'))
    for (const colour of ['white', 'blue', 'green', 'amber', 'red', 'digits'])
      atLeast(4.5, `${colour} on a cap`, of(colour), of('cap'))
    for (const colour of ['white', 'green', 'amber']) atLeast(4.5, `${colour} in the bar`, of(colour), of('well'))
    atLeast(4.5, 'the wanted value in a window', mix(of('digits'), 0.65, of('cap')), of('cap'))
  })

  test(`${name}: everything can be read through a closed guard`, () => {
    const under = (colour: Rgb) => mix(of('red'), 0.15, colour)
    atLeast(4.5, 'legend on the panel', under(of('legend')), under(of('panel')))
    for (const colour of ['white', 'blue', 'green', 'amber', 'red'])
      atLeast(4.5, `${colour} on a cap`, under(of(colour)), under(of('cap')))
  })

  test(`${name}: lines and handles stand out from the panel by at least 3`, () => {
    atLeast(3, 'a cap', of('cap'), mix(of('legend'), 0.72, of('panel')))
    atLeast(3, 'a panel line', mix(of('legend'), 0.62, of('panel')), of('panel'))
    atLeast(3, 'metal', mix(of('legend'), 0.72, of('panel')), of('panel'))
  })

  // An unlit legend is meant to be hard to read, like the real one. The line under the control says the state in words.
  test(`${name}: a lit legend cannot be taken for an unlit one`, () => {
    for (const colour of ['white', 'blue', 'green', 'amber', 'red'])
      atLeast(3, `lit against unlit ${colour}`, of(colour), mix(of(colour), 0.27, of('cap')))
  })
}

test('the mixed colours of app.css are those that are computed here', () => {
  for (const line of [
    '--line: color-mix(in srgb, var(--legend) 62%, var(--panel));',
    '--metal: color-mix(in srgb, var(--legend) 72%, var(--panel));',
    'color: color-mix(in srgb, var(--light) 27%, var(--cap));',
    'color: color-mix(in srgb, var(--digits) 65%, var(--cap));',
    'background: color-mix(in srgb, var(--red) 15%, transparent);',
  ])
    assert(css.includes(line), `${line} is not in app.css any more; correct this test`)
})
