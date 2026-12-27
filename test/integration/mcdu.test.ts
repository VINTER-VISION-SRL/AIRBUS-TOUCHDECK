import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type TestContext, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { inflateSync } from 'node:zlib'
import { log } from '../../src/core/log.ts'
import { createMcduWindows, POWERSHELL, windowsHelper } from '../../src/server/mcdu.ts'

/** Answers like the helper on Windows. A title tells which process it is and how many questions it has had. */
const HELPER = `
let asked = 0
const answer = (word, body = '') => {
  process.stdout.write(word + ' ' + Buffer.byteLength(body) + '\\n')
  process.stdout.write(body)
}
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  asked++
  if (line === 'list') answer('windows', '17 MCDU  für ' + process.pid + ' ' + asked + '\\n18 \\n')
  if (line === 'shot 17') answer('picture', Buffer.from([0x89, 10, 13, 0, 255, 10]))
  if (line === 'shot 18') answer('picture', Buffer.alloc(300_000, 7))
  if (line === 'shot 20') answer('minimised')
  if (line === 'shot 21') answer('gone')
  if (line === 'shot 22') answer('error', 'no memory')
  if (line === 'shot 23') { console.error('broken\\nin two lines'); process.exit(3) }
})
`

/** Nothing here waits for a time limit that it does not test. */
const LONG = 60_000

function start(t: TestContext, limits = {}, command = [process.execPath, '-e', HELPER]) {
  const windows = createMcduWindows(log, { command }, { idle: LONG, first: LONG, answer: LONG, pause: LONG, ...limits })
  t.after(() => windows.close())
  const told = log.history.length
  return {
    ...windows,
    /** The warnings since the start. */
    told: () => log.history.slice(told).map(({ level, msg }) => `${level} ${msg}`),
    /** The process that answers, and how many questions it has had. */
    async who() {
      const { windows: [first] = [] } = await windows.list()
      const [pid, asked] = first?.title.split(' ').slice(-2).map(Number) ?? []
      assert(pid && asked, 'the helper has answered')
      return { pid, asked }
    },
  }
}

const runs = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

async function until<T>(what: string, find: () => T | Promise<T>, ms = LONG): Promise<NonNullable<T>> {
  for (const end = performance.now() + ms; performance.now() < end; await sleep(20)) {
    const found = await find()
    if (found) return found
  }
  throw new Error(`Waited too long for ${what}. ${JSON.stringify(log.history.slice(-5))}`)
}

test('the helper lists the windows and takes their pictures', async (t) => {
  const windows = start(t)
  const { windows: found = [] } = await windows.list()
  assert.deepEqual(
    found.map(({ id, title }) => [id, title.replace(/[\d ]+$/, '')]),
    [
      ['17', 'MCDU  für'],
      ['18', ''],
    ],
  )
  assert.deepEqual(await windows.picture('17'), Buffer.from([0x89, 10, 13, 0, 255, 10]))
  assert.deepEqual(await windows.picture('18'), Buffer.alloc(300_000, 7), 'a picture that comes in many parts')
  assert.match(String(await windows.picture('20')), /minimised/)
  assert.match(String(await windows.picture('21')), /closed/)
  assert.deepEqual(windows.told(), [])
})

test('one helper gets one question after the other, and equal questions only once', async (t) => {
  const windows = start(t)
  const [first, second, , , third] = await Promise.all([
    windows.who(),
    windows.who(),
    windows.picture('17'),
    windows.picture('17'),
    windows.who(),
  ])
  assert.deepEqual([first.asked, second, third], [1, first, first])
  // The list and the picture above were two questions.
  assert.deepEqual(await windows.who(), { pid: first.pid, asked: 3 })
})

test('the helper runs only while somebody asks', async (t) => {
  const windows = start(t, { idle: 300 })
  const { pid } = await windows.who()
  assert(runs(pid))
  await until('the end of the helper', () => !runs(pid))
  assert.notEqual((await windows.who()).pid, pid, 'the next question starts a new one')
  assert.deepEqual(windows.told(), [], 'and that is no failure')
})

test('a helper that breaks is told once and gets a new chance later', async (t) => {
  const windows = start(t, { pause: 1_000 })
  const { pid } = await windows.who()
  assert.match(String(await windows.picture('23')), /TouchDeck window on the PC/)
  assert(!runs(pid))
  assert.match((await windows.list()).problem ?? '', /TouchDeck window on the PC/, 'no new start right away')
  const again = await until('the next helper', async () => (await windows.list()).windows)
  assert.equal(again.length, 2)
  await windows.picture('23')
  const [told = '', ...more] = windows.told()
  assert.match(told, /^warn .*broken in two lines$/)
  assert.deepEqual(more, [], 'the same words are not repeated')
})

test('a helper that does not answer is stopped', async (t) => {
  const windows = start(t, { answer: 300 })
  const { pid } = await windows.who()
  assert.match(String(await windows.picture('99')), /TouchDeck window on the PC/)
  await until('the end of the helper', () => !runs(pid))
  assert.match(windows.told().join(), /did not answer/)
})

test('an error of a single picture does not stop the helper', async (t) => {
  const windows = start(t)
  const { pid } = await windows.who()
  assert.match(String(await windows.picture('22')), /TouchDeck window on the PC/)
  assert.equal((await windows.who()).pid, pid)
  assert.match(windows.told().join(), /no memory$/)
})

test('a helper that cannot start is told in words', async (t) => {
  const windows = start(t, {}, ['touchdeck-has-no-such-program'])
  assert.match((await windows.list()).problem ?? '', /TouchDeck window on the PC/)
  assert.match(windows.told().join(), /touchdeck-has-no-such-program/)
})

test('the end of TouchDeck is the end of the helper, also in the middle of a question', async (t) => {
  const windows = start(t)
  const { pid } = await windows.who()
  const open = windows.picture('99')
  windows.close()
  await open
  await until('the end of the helper', () => !runs(pid))
  await windows.list()
  assert.deepEqual(windows.told(), [])
})

/**
 * Plays the simulator: its main window, a green window that was popped out, and a black one that covers it. The window
 * with the picture is minimised as soon as a file is there.
 */
const SIMULATOR = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function Show-Window([string] $title, [string] $colour) {
  $form = New-Object System.Windows.Forms.Form
  $form.Text = $title
  $form.BackColor = $colour
  $form.StartPosition = 'Manual'
  $form.Location = New-Object System.Drawing.Point -ArgumentList 40, 40
  $form.ClientSize = New-Object System.Drawing.Size -ArgumentList 300, 280
  $form.Show()
  $form
}
$main = Show-Window 'Microsoft Flight Simulator 2024 - 1.0' 'Red'
$screen = Show-Window 'WASMINSTRUMENT' 'Lime'
$cover = Show-Window ('Gr' + [char] 0xfc + 'n') 'Black'
$cover.TopMost = $true
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 50
$timer.add_Tick({ if (Test-Path -LiteralPath $env:MINIMISE) { $screen.WindowState = 'Minimized' } })
$timer.Start()
[System.Windows.Forms.Application]::Run($main)
`

test('on Windows, the pictures come from the windows of the simulator and never from its main window', {
  skip: process.platform !== 'win32' && 'only Windows has these windows',
}, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'touchdeck-'))
  const minimise = join(folder, 'minimise')
  const code = Buffer.from(SIMULATOR, 'utf16le').toString('base64')
  const simulator = spawn(POWERSHELL, ['-NoProfile', '-OutputFormat', 'Text', '-EncodedCommand', code], {
    env: { ...windowsHelper().env, MINIMISE: minimise },
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  const ended = once(simulator, 'close')
  t.after(async () => {
    simulator.kill()
    await ended
    rmSync(folder, { recursive: true })
  })
  const windows = createMcduWindows(log, windowsHelper('powershell'), { first: LONG, answer: LONG, pause: 1_000 })
  t.after(() => windows.close())
  const list = async () => (await windows.list()).windows ?? []

  const found = await until('the windows', async () => {
    const all = await list()
    return all.length === 2 ? all : undefined
  })
  assert.deepEqual(found.map(({ title }) => title).sort(), ['Grün', 'WASMINSTRUMENT'])
  const { id = '' } = found.find(({ title }) => title === 'WASMINSTRUMENT') ?? {}

  /** The size and the colour of the first pixel, which has no neighbours that a PNG file could point to instead. */
  const look = async () => {
    const png = await windows.picture(id)
    if (typeof png === 'string') return png
    const parts: Buffer[] = []
    for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12)
      if (png.toString('latin1', at + 4, at + 8) === 'IDAT')
        parts.push(png.subarray(at + 8).subarray(0, png.readUInt32BE(at)))
    return [png.readUInt32BE(16), png.readUInt32BE(20), ...inflateSync(Buffer.concat(parts)).subarray(1, 4)]
  }
  await until('the green window under the black one', async () => String(await look()) === '300,280,0,255,0').catch(
    async (error) => assert.fail(`${error}\nlast picture: ${await look()}`),
  )
  assert.deepEqual(await windows.picture(id), await windows.picture(id), 'the same picture is the same file')

  writeFileSync(minimise, '')
  await until('the news that it is minimised', async () => /minimised/.test(String(await windows.picture(id))))
  assert.equal((await list()).length, 2, 'a minimised window is still in the list')

  simulator.kill()
  await until('the end of the windows', async () => (await list()).length === 0)
  assert.match(String(await windows.picture(id)), /closed/)
  assert.match(String(await windows.picture('1')), /closed/, 'other windows are not shown')
})
