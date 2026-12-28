import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { type TestContext, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { inflateSync } from 'node:zlib'
import { log } from '../../src/core/log.ts'
import { createMcduWindows, type McduWindows, POWERSHELL, stateOf, windowsHelper } from '../../src/server/mcdu.ts'
import type { OpenScreen, Screens } from '../../src/shared/mcdu.ts'
import type { ServerMessage } from '../../src/shared/protocol.ts'

/** Answers like the helper on Windows, which finds the letter in window 17. A title tells which process it is and how many questions it has had. */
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
  if (line === 'look') answer('looked')
  if (line === 'find') answer('places', '17 0.5000 0.9000 40 40\\n')
  if (line === 'pop 0.2500 1.0000') answer('opened', '18')
  if (line === 'hide 18') { answer('log', 'It is behind.'); answer('hidden') }
  if (line === 'cockpit') answer('cockpit', 'JPEG')
  if (line === 'shot 23') { console.error('broken\\nin two lines'); process.exit(3) }
})
`

/** Nothing here waits for a time limit that it does not test. */
const LONG = 60_000

function start(t: TestContext, limits = {}, command = [process.execPath, '-e', HELPER]) {
  const pressed: string[] = []
  const aircraft = {
    press: async (control: string) => pressed.push(control),
    async *views() {},
    state: () => ({ ready: true, cold: false }),
  }
  const all = { idle: LONG, first: LONG, answer: LONG, step: LONG, pause: LONG, end: LONG, ...limits }
  const windows = createMcduWindows(log, aircraft, { command }, all)
  t.after(() => windows.close())
  const told = log.history.length
  return {
    ...windows,
    pressed,
    /** The answer to all tablets when the work is done. */
    done: () =>
      until('the end of the work', async () => {
        const screens = await windows.list()
        return Object.values(screens.jobs ?? {}).some(({ running }) => running) ? undefined : screens
      }),
    /** The log since the start. */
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

test('a helper that does not end by itself is stopped', async (t) => {
  const windows = start(t, { end: 300 }, [process.execPath, '-e', `${HELPER}; setInterval(() => {}, 1000)`])
  const { pid } = await windows.who()
  windows.close()
  await until('the end of the helper', () => !runs(pid))
})

test('one tap finds the screen, and all tablets see how it goes on', async (t) => {
  const windows = start(t)
  windows.open({ unit: 'mcdu1' })
  windows.open({ unit: 'mcdu1' })
  windows.open({ unit: 'mcdu2' })
  const { jobs, units } = await windows.list()
  assert.deepEqual([Object.keys(jobs ?? {}), units], [['mcdu1', 'mcdu2'], {}])
  for (const job of Object.values(jobs ?? {})) assert.match(job.text, /^The PC .*Do not touch the mouse of the PC\.$/s)
  const { windows: found = [], ...rest } = await windows.done()
  assert.deepEqual(rest, { units: { mcdu1: '17', mcdu2: '17' }, ready: true, cold: false })
  assert.equal(found.length, 2)
  const keys = ['w', 'clr', 'w', 'clr']
  const searches = ['mcdu1', 'mcdu2'].flatMap((unit) => keys.map((key) => `${unit}.${key}`))
  assert.deepEqual(windows.pressed, searches, 'one screen after the other, because there is only one mouse')
  windows.open({ unit: 'mcdu1' })
  assert.deepEqual((await windows.done()).units, { mcdu1: '17', mcdu2: '17' })
  assert.equal(windows.pressed.length, 8, 'a unit that has its window is not searched again')
  assert.deepEqual(windows.told(), [])
})

test('a screen that was not found can be tapped in a picture of the cockpit', async (t) => {
  const windows = start(t, {}, [process.execPath, '-e', HELPER.replace('17 0.5000 0.9000 40 40', '')])
  assert.equal(windows.cockpit(), undefined)
  windows.open({ unit: 'mcdu2' })
  const { jobs, units } = await windows.done()
  assert.deepEqual(jobs, { mcdu2: { running: false, text: 'TouchDeck did not find the screen.', cockpit: 1 } })
  assert.deepEqual(units, {})
  assert.equal(String(windows.cockpit()), 'JPEG')
  assert.match(
    windows.told().join(),
    /^warn Screen mcdu2: TouchDeck did not .* The key W changed nothing on any screen/,
  )

  windows.open({ unit: 'mcdu2', x: 0.25, y: 1 })
  const next = await windows.done()
  assert.deepEqual([next.units, next.jobs], [{ mcdu2: '18' }, undefined])
  assert.equal(windows.told().at(-1), 'info It is behind.', 'the helper can write into the log')
})

test('the tablets learn whether the aircraft is loaded, and whether it has power', () => {
  const state = (...messages: object[]) => stateOf(messages as ServerMessage[])
  const ready = { type: 'status', state: 'AIRCRAFT_READY' }
  const power = (...values: string[]) => {
    const ids = ['elec.bat1', 'elec.bat2', 'elec.ac_ess_pwr']
    return { type: 'state', values: Object.fromEntries(values.map((value, i) => [ids[i], { value }])) }
  }
  assert.deepEqual(state({ type: 'status', state: 'CONNECTED' }), { ready: false, cold: false })
  assert.deepEqual(state(ready), { ready: true, cold: false })
  assert.deepEqual(state(ready, power('OFF', 'OFF', 'OFF')), { ready: true, cold: true })
  assert.deepEqual(state(ready, power('OFF', 'AUTO', 'OFF')), { ready: true, cold: false })
  assert.deepEqual(state(ready, power('OFF', 'OFF')), { ready: true, cold: false }, 'a missing value says nothing')
})

test('a window that the user has chosen is the same on all tablets, until it is gone', async (t) => {
  const windows = start(t)
  windows.open({ unit: 'mcdu1', window: '18' })
  windows.open({ unit: 'mcdu2', window: '99' })
  assert.deepEqual((await windows.list()).units, { mcdu1: '18' }, 'there is no window 99')
  windows.open({ unit: 'mcdu1', window: '' })
  assert.deepEqual((await windows.list()).units, {})
  assert.deepEqual(windows.pressed, [])
})

/** The size and the colour of the first pixel, which has no neighbours that a PNG file could point to instead. */
function corner(png: Buffer | string) {
  if (typeof png === 'string') return png
  const parts: Buffer[] = []
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12)
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT')
      parts.push(png.subarray(at + 8).subarray(0, png.readUInt32BE(at)))
  return [png.readUInt32BE(16), png.readUInt32BE(20), ...inflateSync(Buffer.concat(parts)).subarray(1, 4)]
}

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
  const limits = { first: LONG, answer: LONG, pause: 1_000 }
  const windows = createMcduWindows(
    log,
    { press: async () => {}, async *views() {} },
    windowsHelper('powershell'),
    limits,
  )
  t.after(() => windows.close())
  const list = async () => (await windows.list()).windows ?? []

  const found = await until('the windows', async () => {
    const all = await list()
    return all.length === 2 ? all : undefined
  })
  assert.deepEqual(found.map(({ title }) => title).sort(), ['Grün', 'WASMINSTRUMENT'])
  const { id = '' } = found.find(({ title }) => title === 'WASMINSTRUMENT') ?? {}

  const look = async () => corner(await windows.picture(id))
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

/** Compiles with what Windows has itself. Everything that the compiler says is in the log of the test. */
function compile(args: string[]) {
  const compiler = join(process.env.SystemRoot ?? '', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
  const { status, stdout, stderr, error } = spawnSync(compiler, ['/nologo', ...args], { encoding: 'utf8' })
  assert.equal(status, 0, `${args.at(-1)} does not compile. ${error ?? ''}\n${stdout}${stderr}`)
}

/** What `cockpit.cs`, the stand-in for the simulator, tells about itself. */
interface State {
  texts: string[]
  clicks: string[]
  front: boolean
  alt: boolean
  button: boolean
  pointer: string
  windows: { id: string; screen: string; width: number; height: number; behind: boolean; minimised: boolean }[]
}

const onWindows = { skip: process.platform !== 'win32' && 'only Windows has these windows' }

/** Starts the stand-in, with orders for it, and with TouchDeck on the same PC. */
async function startCockpit(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'touchdeck-'))
  const program = join(folder, 'FlightSimulator2024.exe')
  compile(['/target:winexe', `/out:${program}`, join(import.meta.dirname, 'cockpit.cs')])

  const simulator = spawn(program, { stdio: ['pipe', 'pipe', 'inherit'] })
  const ended = once(simulator, 'close')
  t.after(async () => {
    simulator.kill()
    await ended
    rmSync(folder, { recursive: true, maxRetries: 10, retryDelay: 200 })
  })
  const answers = createInterface({ input: simulator.stdout })[Symbol.asyncIterator]()
  const order = async (text: string): Promise<State> => {
    simulator.stdin.write(`${text}\n`)
    const { value } = await answers.next()
    return JSON.parse(value ?? assert.fail(`The stand-in ended at "${text}".`))
  }

  const press = (control: string): Promise<unknown> => order(control.replace('.clr', '').replace('.w', ' W'))
  /** Starts TouchDeck. `blind` is as if PrintWindow gave nothing. */
  const begin = ({ blind = false, keys = press } = {}) => {
    const limits = { first: LONG, answer: LONG, step: LONG, pause: 1_000 }
    const windows = createMcduWindows(log, { press: keys, async *views() {} }, windowsHelper(undefined, blind), limits)
    t.after(() => windows.close())
    return windows
  }
  /** One tap on a tablet, until the work is done. */
  const open = async (windows: McduWindows, request: OpenScreen) => {
    windows.open(request)
    await until(`the end of the work for ${JSON.stringify(request)}`, async () => {
      const { jobs = {} } = await windows.list()
      return !Object.values(jobs).some(({ running }) => running)
    })
  }
  const since = log.history.length
  const told = () => log.history.slice(since).map(({ level, msg }) => `${level} ${msg}`)
  /** Only the log of the test tells what happened on a PC far away, so it has everything. */
  const step = async (name: string, windows: McduWindows, check: (state: State, screens: Screens) => unknown) => {
    const [state, screens] = [await order('state'), await windows.list()]
    const facts = () =>
      `cockpit: ${JSON.stringify(state)}\ntablets: ${JSON.stringify(screens)}\nlog: ${told().join('\n')}`
    t.diagnostic(`${name}\n${facts()}`)
    try {
      await check(state, screens)
    } catch (error) {
      assert.fail(`${name}: ${error}\n${facts()}`)
    }
  }
  /** The window shows this screen and nothing else, and what changes on it, also while the simulator covers it. */
  const showsOnly = async (
    windows: McduWindows,
    id: string,
    screen: 'mcdu1' | 'mcdu2',
    width: number,
    height: number,
  ) => {
    const colour = screen === 'mcdu1' ? [0, 0, 90] : [90, 0, 0]
    const wanted = String([width, height, ...colour])
    let last = ''
    // A new window may still be empty. The tablets ask again, too.
    for (let look = 0; look < 40 && last !== wanted; look++) {
      if (look) await sleep(250)
      last = String(corner(await windows.picture(id)))
    }
    assert.equal(last, wanted)
    const picture = async () => String(await windows.picture(id))
    const empty = await picture()
    await order(`${screen} HELLO`)
    await until('the new text in the picture', async () => (await picture()) !== empty)
    await order(screen)
    await until('the picture from before', async () => (await picture()) === empty)
  }
  return { order, begin, open, step, told, showsOnly }
}

test('on Windows, the helper brings both screens out of a stand-in for the simulator', onWindows, async (t) => {
  const { order, begin, open, step, showsOnly } = await startCockpit(t)
  const { pointer } = await order('state')
  const first = begin()
  await step('the helper works and finds the simulator', first, (_, { problem, windows }) => {
    assert.deepEqual([problem, windows], [undefined, []])
  })

  await open(first, { unit: 'mcdu1' })
  await step('one tap opens MCDU 1', first, async (state, { units, jobs }) => {
    assert.equal(jobs, undefined)
    assert.deepEqual(state.clicks, ['mcdu1 with Alt'], 'the helper finds the letter and clicks there once')
    assert.deepEqual(state.texts, ['', ''], 'the letter is gone')
    const [{ id, ...window } = assert.fail('There is no window.')] = state.windows
    assert.deepEqual(units, { mcdu1: id })
    assert.deepEqual(window, { screen: 'mcdu1', width: 900, height: 675, behind: true, minimised: false })
    assert.deepEqual(
      [state.front, state.alt, state.button],
      [true, false, false],
      'the simulator is in front, no key held',
    )
    assert.equal(state.pointer, pointer, 'the mouse is back')
    await showsOnly(first, id, 'mcdu1', 900, 675)
  })

  await order('pop mcdu2')
  await open(first, { unit: 'mcdu2' })
  await step('a window that the user has opened by hand needs no click', first, async (state, { units }) => {
    assert.equal(state.clicks.length, 1)
    const [one, two] = state.windows
    assert.deepEqual(units, { mcdu1: one?.id, mcdu2: two?.id })
    await showsOnly(first, two?.id ?? '', 'mcdu2', 320, 240)
  })

  const second = begin()
  await open(second, { unit: 'mcdu1' })
  await open(second, { unit: 'mcdu2' })
  await step('the next start of TouchDeck finds the same windows', second, (state, { units }) => {
    assert.equal(state.clicks.length, 1)
    assert.deepEqual(units, { mcdu1: state.windows[0]?.id, mcdu2: state.windows[1]?.id })
  })

  second.open({ unit: 'mcdu1', window: '' })
  await open(second, { unit: 'mcdu1', x: 0.02, y: 0.02 })
  await step('a tap beside the screen opens nothing and shows the cockpit again', second, (state, { units, jobs }) => {
    assert.deepEqual(state.clicks, ['mcdu1 with Alt', 'nothing with Alt'])
    assert.deepEqual([state.alt, state.button, state.pointer], [false, false, pointer])
    assert.deepEqual(units, { mcdu2: state.windows[1]?.id })
    assert.match(jobs?.mcdu1?.text ?? '', /opened no window/)
    assert.equal(second.cockpit()?.toString('hex', 0, 2), 'ffd8', 'a JPEG file')
  })
})

test(
  'on Windows, a tap in the picture of the cockpit opens the right screen while the keys do nothing',
  onWindows,
  async (t) => {
    const { begin, open, step, told, showsOnly } = await startCockpit(t)
    const windows = begin({ keys: async () => {} })
    await open(windows, { unit: 'mcdu2' })
    await step('nothing is clicked, and the tablet gets the cockpit', windows, (state, { units, jobs }) => {
      assert.deepEqual([state.clicks, state.windows, units], [[], [], {}])
      assert.match(jobs?.mcdu2?.text ?? '', /did not find the screen/)
      assert.equal(jobs?.mcdu2?.cockpit, 1)
      assert.equal(windows.cockpit()?.toString('hex', 0, 2), 'ffd8', 'a JPEG file')
      assert.match(told().join(), /The key W changed nothing on any screen/)
    })

    // Where the stand-in has its screens.
    await open(windows, { unit: 'mcdu2', x: 0.675, y: 0.75 })
    await open(windows, { unit: 'mcdu1', x: 0.325, y: 0.75 })
    await step('each tap opens the screen that was tapped', windows, async (state, { units = {}, jobs }) => {
      assert.equal(jobs, undefined)
      assert.deepEqual(state.clicks, ['mcdu2 with Alt', 'mcdu1 with Alt'])
      assert.deepEqual(units, { mcdu2: state.windows[0]?.id, mcdu1: state.windows[1]?.id })
      await showsOnly(windows, units.mcdu2 ?? '', 'mcdu2', 900, 675)
      await showsOnly(windows, units.mcdu1 ?? '', 'mcdu1', 900, 675)
    })
  },
)

test(
  'on Windows, there is a second way to take the pictures when the first one gives nothing',
  onWindows,
  async (t) => {
    const { begin, open, step, told, showsOnly } = await startCockpit(t)
    const windows = begin({ blind: true })
    await open(windows, { unit: 'mcdu1' })
    await step('one tap opens MCDU 1', windows, async (state, { units = {}, jobs }) => {
      assert.equal(jobs, undefined)
      assert.deepEqual(state.clicks, ['mcdu1 with Alt'])
      assert.deepEqual(units, { mcdu1: state.windows[0]?.id })
      await showsOnly(windows, units.mcdu1 ?? '', 'mcdu1', 900, 675)
      assert.match(told().join('\n'), /^info Picture of FlightSimulator2024 .*: by Windows Graphics Capture/m)
      assert.doesNotMatch(told().join('\n'), /by PrintWindow/)
    })
  },
)
