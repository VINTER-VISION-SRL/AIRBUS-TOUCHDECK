import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CommandError } from '../../src/core/mapping.ts'
import { Failure, openScreen } from '../../src/server/mcdu-open.ts'

/** Where the letter comes and goes, as the helper tells it: window, place, points there, all points. */
const NOWHERE = '0 0.5000 0.5000 3 90\n17 0.1000 0.1000 0 0\n'
const COCKPIT = '0 0.2500 0.7500 40 50\n17 0.1000 0.1000 4 4\n'
const WINDOW = '0 0.2500 0.7500 90 90\n17 0.1000 0.1000 40 40\n'
const STILL = '0 0.5000 0.5000 0 0\n17 0.1000 0.1000 0 0\n'

/** Plays the PC. `found` are the answers to one search after the other, `answers` those that differ from a good day. */
function pc(found: string[], answers: Record<string, string> = {}, views = 0) {
  const done: string[] = []
  const said: string[] = []
  const usual: Record<string, string> = { look: 'looked', pop: 'opened 23', hide: 'hidden', cockpit: 'cockpit JPEG' }
  return {
    done,
    said,
    say: (text: string) => said.push(text),
    wait: async () => {},
    async ask(question: string) {
      done.push(question)
      const [name = ''] = question.split(' ')
      const [, word = '', body = ''] =
        /^(\w+) ?(.*)$/s.exec(name === 'find' ? `places ${found.shift()}` : (answers[name] ?? usual[name] ?? '')) ?? []
      return { word, body: Buffer.from(body) }
    },
    async press(control: string) {
      done.push(control)
      const key = control.slice(control.indexOf('.') + 1)
      if (key in answers) throw new CommandError('NOT_READY', answers[key] ?? '')
    },
    async *views(unit: string) {
      try {
        for (let view = 0; view < views; view++) {
          done.push(`view ${view} for ${unit}`)
          yield
        }
      } finally {
        done.push('old view')
      }
    },
  }
}
const LETTER = ['mcdu1.w', 'look', 'mcdu1.clr', 'look']
const SEARCH = ['look', ...LETTER, ...LETTER, 'find']
const failure = async (work: Promise<string>) => {
  const error = await work.then(
    (id) => assert.fail(`It has opened ${id}`),
    (reason) => reason,
  )
  assert(error instanceof Failure, `${error}`)
  return error
}

test('a screen that has its own window already needs no mouse', async () => {
  const tools = pc([WINDOW])
  assert.equal(await openScreen('mcdu1', undefined, tools), '17')
  assert.deepEqual(tools.done, SEARCH)
})

test('a screen in the cockpit is opened and put behind the simulator', async () => {
  const tools = pc([COCKPIT])
  assert.equal(await openScreen('mcdu1', undefined, tools), '23')
  assert.deepEqual(tools.done, [...SEARCH, 'pop 0.2500 0.7500', 'hide 23'])
  assert.equal(tools.said.length, 2)
})

test('a letter that has only wiped a message from the screen is typed once more', async () => {
  const tools = pc([NOWHERE, COCKPIT])
  assert.equal(await openScreen('mcdu1', undefined, tools), '23')
  assert.deepEqual(tools.done, [...SEARCH, ...SEARCH, 'pop 0.2500 0.7500', 'hide 23'])
})

test('without the screen in sight, the PC shows one instrument after the other and then the old view', async () => {
  const tools = pc([NOWHERE, NOWHERE, NOWHERE, COCKPIT], {}, 5)
  assert.equal(await openScreen('mcdu1', undefined, tools), '23')
  assert.deepEqual(tools.done.slice(2 * SEARCH.length), [
    ...['view 0 for mcdu1', ...SEARCH, 'view 1 for mcdu1', ...SEARCH],
    ...['pop 0.2500 0.7500', 'hide 23', 'old view'],
  ])
})

test('a screen that nobody finds can be tapped in a picture of the cockpit', async () => {
  const tools = pc([NOWHERE, NOWHERE, NOWHERE], {}, 1)
  const { message, picture, seen } = await failure(openScreen('mcdu1', undefined, tools))
  assert.match(message, /did not find the screen/)
  assert.equal(String(picture), 'JPEG')
  assert.deepEqual(tools.done.slice(-3), ['old view', 'look', 'cockpit'], 'as the user sees the cockpit')
  assert.match(seen, /0 0.5000 0.5000 3 90/, 'the log tells what was there')

  const tapped = pc([])
  assert.equal(await openScreen('mcdu2', { x: 0.123456, y: 1 }, tapped), '23')
  assert.deepEqual(tapped.done, ['pop 0.1235 1.0000', 'hide 23'], 'the user knows the place, so there is no letter')
})

test('a place that opens no window is no reason to stop, because the right one may be out of sight', async () => {
  const tools = pc([COCKPIT, WINDOW], { pop: 'nothing' }, 1)
  assert.equal(await openScreen('mcdu1', undefined, tools), '17')
  assert.deepEqual(tools.done, [...SEARCH, 'pop 0.2500 0.7500', 'view 0 for mcdu1', ...SEARCH, 'old view'])
})

test('keys that do nothing are no dead end', async () => {
  const { picture, seen } = await failure(openScreen('mcdu1', undefined, pc([STILL, STILL])))
  assert.equal(String(picture), 'JPEG')
  assert.equal(seen, 'The key W changed nothing on any screen.')
})

test('each letter that is typed is taken back, whatever happens', async () => {
  let looks = 0
  const broken = pc([])
  const ask = (question: string) =>
    ++looks === 2 ? Promise.resolve({ word: 'failed', body: Buffer.alloc(0) }) : broken.ask(question)
  assert.match(
    (await failure(openScreen('mcdu1', undefined, { ...broken, ask }))).message,
    /TouchDeck window on the PC/,
  )
  assert.deepEqual(broken.done, ['look', 'mcdu1.w', 'mcdu1.clr'])

  const refused = pc([], { w: 'The aircraft is not ready.' })
  const { message, picture } = await failure(openScreen('mcdu1', undefined, refused))
  assert.deepEqual([message, String(picture)], ['The aircraft is not ready.', 'JPEG'])
  assert.deepEqual(refused.done, ['look', 'mcdu1.w', 'look', 'cockpit'], 'no letter, so nothing to take back')
})

test('each failure has its own words, and a picture only where a tap can help', async () => {
  const words = new Set<string>()
  for (const [answers, picture] of [
    [{ look: 'missing' }, false],
    [{ look: 'looked blank' }, false],
    [{ look: 'failed' }, false],
    [{ pop: 'behind' }, false],
    [{ pop: 'covered' }, false],
    [{ pop: 'nothing' }, true],
  ] as const) {
    const error = await failure(
      openScreen('mcdu1', undefined, pc('look' in answers ? [NOWHERE, NOWHERE] : [COCKPIT], answers)),
    )
    assert.equal(Boolean(error.picture), picture, error.message)
    words.add(error.message)
  }
  assert.equal(words.size, 6)
})
