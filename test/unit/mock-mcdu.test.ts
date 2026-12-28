import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MockMcdu } from '../../src/mock/mcdu.ts'

const after = (...keys: string[]) => {
  const mcdu = new MockMcdu()
  for (const key of keys) mcdu.press(key)
  return mcdu.text.split('\n')
}

test('every page has 14 lines of 24 characters at most, and says that it is a demo', () => {
  const pages = 'DIR PROG PERF INIT DATA FPLAN RADNAV FUEL SEC ATC MENU AIRPORT'.split(' ')
  const titles = pages.map((page) => {
    const full = after(page, ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'LSK1L', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'LSK1R')
    for (const lines of [after(page), full, after(page, ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ')]) {
      assert.equal(lines.length, 14, page)
      assert(
        lines.every((line) => line.length <= 24),
        lines.join('\n'),
      )
      assert.match(lines[0] ?? '', /^DEMO /)
    }
    assert.match(after(page).at(-1) ?? '', /NOT A REAL SCREEN/)
    return after(page)[0]
  })
  assert.equal(new Set(titles).size, pages.length)
})

test('letters go to the last line, and a line key puts them beside itself', () => {
  assert.equal(after('INIT', 'A', '1', 'SLASH', 'DECIMAL', 'SPACE', 'B').at(-1), 'A1/. B')
  assert.equal(after('INIT', 'A', 'B', 'CLR').at(-1), 'A')
  assert.equal(after('CLR', 'A').at(-1), 'A')
  assert.equal(after('PLUS').at(-1), '-')
  assert.equal(after('PLUS', 'PLUS').at(-1), '+')
  const init = after('INIT', 'A', 'B', 'LSK1R', 'MENU', 'INIT')
  assert.match(init[2] ?? '', /^__________ +AB$/)
  assert.match(after('INIT', 'A', 'B', 'LSK1R', 'CLR', 'LSK1R')[2] ?? '', /____\/____$/, 'CLR takes the entry away')
})

test('the arrow keys move the route and the sheets', () => {
  assert.match(after('FPLAN')[2] ?? '', /^WPT01 /)
  assert.match(after('FPLAN', 'UARROW', 'UARROW')[2] ?? '', /^WPT03 /)
  assert.match(after('FPLAN', 'DOWN')[2] ?? '', /^WPT01 /)
  assert.match(after('NEXT')[0] ?? '', /2\/3$/)
  assert.match(after('PREV')[0] ?? '', /3\/3$/)
})

test('a key that means nothing here changes nothing', () => {
  assert.deepEqual(after('BRT_SWITCH', 'TOSTRING'), after())
})
