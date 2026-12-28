import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocketServer } from 'ws'
import { fenixKey, startFenixService } from '../../src/mock/fenix.ts'
import { createMcduTexts, readScreen, watchFenixMcdu } from '../../src/server/fenix-mcdu.ts'
import type { McduText } from '../../src/shared/mcdu-text.ts'

const line = (codes: string, text: string) => `<line>${codes}${text}</line>`
const words = (screen: McduText | undefined) => screen?.map((row) => row.map((run) => run.text).join(''))

test('a line becomes characters with colour and size', () => {
  const screen = readScreen(
    `<root><title>${'g   INITw'.padEnd(26)}</title>${line('s', ' CO RTE'.padEnd(24))}${line('a', `##########c${' '.repeat(8)}&lt;A&amp;£¢¤`)}</root>`,
  )
  assert.equal(screen.length, 14)
  assert.deepEqual(screen[0], [
    { text: '   INIT', colour: 'green' },
    { text: ' '.repeat(17), colour: 'white' },
  ])
  assert.deepEqual(screen[1], [{ text: ' CO RTE'.padEnd(24), colour: 'white', small: true }])
  assert.deepEqual(screen[2], [
    { text: '☐'.repeat(10), colour: 'amber' },
    { text: `${' '.repeat(8)}<AΔ←→↑`, colour: 'cyan' },
  ])
  assert.deepEqual(screen[13], [])
})

test('text that is no screen gives empty rows instead of an error', () => {
  for (const text of ['', 'offline', '<root/>', '<root><a>', '{"a":1}']) assert.deepEqual(readScreen(text).flat(), [])
})

for (const dialect of ['graphql-ws', 'graphql-transport-ws', undefined])
  test(`the screens arrive and go again (${dialect ?? 'service without a dialect'})`, { timeout: 10_000 }, async () => {
    const service = new WebSocketServer({ host: '127.0.0.1', port: 0, handleProtocols: () => dialect ?? false })
    await once(service, 'listening')
    const modern = dialect === 'graphql-transport-ws'
    const asked: string[] = []
    service.on('connection', (page) =>
      page.on('message', (data) => {
        const message = JSON.parse(String(data))
        asked.push(message.type)
        if (message.type === 'connection_init') page.send('{"type":"connection_ack"}')
        if (message.type !== (modern ? 'subscribe' : 'start')) return
        page.send('no json')
        for (const name of ['aircraft.other', message.payload.variables.names[1]]) {
          const dataRefs = { name, value: `<root>${line('', 'MCDU MENU'.padEnd(24))}</root>` }
          page.send(JSON.stringify({ id: message.id, type: modern ? 'next' : 'data', payload: { data: { dataRefs } } }))
        }
      }),
    )
    const shown: [number, string | undefined][] = []
    let arrived = () => {}
    const next = () => new Promise<void>((resolve) => (arrived = resolve))
    const notes: string[] = []
    const first = next()
    const watcher = watchFenixMcdu(
      (unit, screen) => {
        shown.push([unit, words(screen)?.[0]?.trim()])
        arrived()
      },
      (text) => notes.push(text),
      `ws://127.0.0.1:${(service.address() as AddressInfo).port}/graphql/`,
    )
    try {
      await first
      assert.deepEqual(shown, [[2, 'MCDU MENU']])
      assert.deepEqual(asked, ['connection_init', modern ? 'subscribe' : 'start'])
      assert.deepEqual(notes, ['Listening to the MCDU screens of the Fenix.'])
      const gone = next()
      for (const page of service.clients) page.terminate()
      await gone
      assert.deepEqual(shown.slice(1), [
        [1, undefined],
        [2, undefined],
      ])
    } finally {
      watcher.close()
      service.close()
    }
  })

test('the screens are kept only while the loaded aircraft hands them out', async () => {
  let page = 'INIT'
  const service = await startFenixService(() => [`${page}\n FROM→TO\n<Δ☐`, 'MCDU MENU'])
  const texts = createMcduTexts(() => {}, service.address)
  const until = async (first: string) => {
    for (const end = Date.now() + 5_000; words(texts.list()?.text?.mcdu1)?.[0]?.trim() !== first; await delay(5))
      assert.ok(Date.now() < end, `no ${first}`)
  }
  try {
    assert.equal(texts.list(), undefined)
    texts.follow(true)
    assert.match(texts.list()?.problem ?? '', /Waiting/)
    await until('INIT')
    const { mcdu1, mcdu2 } = texts.list()?.text ?? {}
    assert.deepEqual(words(mcdu1)?.slice(1, 3), [' FROM→TO'.padEnd(24), '<Δ☐'.padEnd(24)])
    assert.deepEqual(mcdu1?.[1]?.[0], { text: ' FROM→TO'.padEnd(24), colour: 'white', small: true })
    assert.equal(words(mcdu2)?.[0]?.trim(), 'MCDU MENU')
    page = 'PERF'
    service.changed()
    await until('PERF')
    texts.follow(false)
    assert.equal(texts.list(), undefined)
  } finally {
    texts.close()
    service.close()
  }
})

test('the keys of the Fenix press the keys of the simulated MCDU', () => {
  assert.deepEqual(fenixKey('L:S_CDU2_KEY_ARROW_UP'), ['MCDU2', 'UARROW'])
  assert.deepEqual(fenixKey('L:S_CDU1_KEY_LSK1L'), ['MCDU1', 'LSK1L'])
  assert.equal(fenixKey('L:S_FCU_AP1'), undefined)
})
