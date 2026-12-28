import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type TestContext, test } from 'node:test'
import { loadAircraft } from '../../src/core/aircraft.ts'
import { log } from '../../src/core/log.ts'
import { Session } from '../../src/core/session.ts'
import { createGateway } from '../../src/server/gateway.ts'
import type { OpenScreen, Screens } from '../../src/shared/mcdu.ts'
import { FakeBridge } from '../helpers/fake-bridge.ts'

async function start(t: TestContext, picture?: Buffer, texts?: { list(): Screens | undefined }) {
  const uiDir = mkdtempSync(join(tmpdir(), 'touchdeck-'))
  for (const name of ['index.html', 'connect.html']) writeFileSync(join(uiDir, name), '')
  const { aircraft } = loadAircraft('test/fixtures/aircraft')
  const session = new Session(new FakeBridge(), aircraft)
  const opened: string[] = []
  const screens = {
    list: async () => ({ windows: [], units: { mcdu1: '17' } }),
    picture: async () => '',
    open: (request: OpenScreen) => void opened.push(JSON.stringify(request)),
    cockpit: () => picture,
    close() {},
  }
  const gateway = createGateway({ session, aircraft, log, mode: 'simulator', version: '1', uiDir, screens, texts })
  t.after(async () => {
    await gateway.close()
    session.stop()
    rmSync(uiDir, { recursive: true })
  })
  const address = `http://127.0.0.1:${await gateway.listen(0)}`
  const ask = (path: string, options?: RequestInit) => fetch(address + path, options)
  const post = (body: string, headers: Record<string, string> = { origin: address }) =>
    ask('/api/mcdu/open', { method: 'POST', body, headers })
  return { ask, post, opened }
}

test('opens a screen for our own page, and for no other one', async (t) => {
  const { ask, post, opened } = await start(t)
  // A page of the internet can send this without a question to TouchDeck first, and it moves the mouse of the PC.
  for (const headers of [{}, { origin: 'http://evil.example' }, { origin: 'null' }] as Record<string, string>[])
    assert.equal((await post('{"unit":"mcdu1"}', headers)).status, 403)
  assert.equal((await ask('/api/mcdu/open')).status, 404)
  for (const path of ['/', '/api/mcdu', '/api/mcdu/17'])
    assert.equal((await ask(path, { method: 'POST' })).status, 405, path)
  assert.deepEqual(opened, [])

  const good = [
    '{"unit":"mcdu1"}',
    '{"unit":"mcdu2","x":0.25,"y":1}',
    '{"unit":"mcdu1","window":"17"}',
    '{"unit":"mcdu2","window":""}',
  ]
  for (const body of good) {
    const answer = await post(body)
    assert.deepEqual([answer.status, await answer.json()], [200, { windows: [], units: { mcdu1: '17' } }])
  }
  assert.deepEqual(opened, good)
})

test('does not open a screen when the question makes no sense', async (t) => {
  const { post, opened } = await start(t)
  for (const body of [
    ...[
      '',
      'null',
      '[]',
      '{}',
      '{"unit":"mcdu3"}',
      '{"unit":1}',
      '{"unit":"mcdu1","x":0.5}',
      '{"unit":"mcdu1","x":-0.1,"y":0}',
    ],
    ...['{"unit":"mcdu1","x":0,"y":1.1}', '{"unit":"mcdu1","window":17}', '{"unit":"mcdu1","window":"17 18"}'],
  ])
    assert.equal((await post(body)).status, 400, body)
  assert.equal((await post(`{"unit":"mcdu1"}${' '.repeat(1024)}`)).status, 413)
  assert.deepEqual(opened, [])
})

test('shows our own page the cockpit in which the user can tap the screen', async (t) => {
  const { ask } = await start(t, Buffer.from('JPEG'))
  const picture = await ask('/api/mcdu/cockpit?1')
  assert.deepEqual([picture.status, picture.headers.get('content-type')], [200, 'image/jpeg'])
  assert.equal(picture.headers.get('cross-origin-resource-policy'), 'same-origin')
  assert.equal(await picture.text(), 'JPEG')
  assert.equal((await ask('/api/mcdu/cockpit', { headers: { origin: 'http://evil.example' } })).status, 403)
  const none = await start(t)
  assert.equal((await none.ask('/api/mcdu/cockpit')).status, 404)
})

test('the text of the screens comes before the windows while the aircraft hands it out', async (t) => {
  let text: Screens | undefined = { text: { mcdu1: [[{ text: 'INIT', colour: 'white' }]] } }
  const { ask } = await start(t, undefined, { list: () => text })
  const screens = async () => (await ask('/api/mcdu')).json()
  assert.deepEqual(await screens(), text)
  text = undefined
  assert.deepEqual(await screens(), { windows: [], units: { mcdu1: '17' } })
})
