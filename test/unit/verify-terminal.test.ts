import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { type TestContext, test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { buildFamily } from '../../src/core/aircraft.ts'
import type { RawControl } from '../../src/core/mapping.ts'
import { Session } from '../../src/core/session.ts'
import { type Check, fingerprint } from '../../src/core/verify.ts'
import { runVerify } from '../../src/server/verify.ts'
import { FakeBridge } from '../helpers/fake-bridge.ts'

/** Far from London, so that a mix-up of local time and UTC shows on every computer. */
process.env.TZ = 'Asia/Kolkata'

const A320 = { title: 'Airbus A320neo', path: 'SimObjects/a320neo/aircraft.cfg' }
const REPORT = 'verify-a320-2026-12-23-0905.json'
const MOCK = 'This is the MOCK SIMULATOR. The result says nothing about the real aircraft.'

const define = (id: string, rest: Partial<RawControl>) =>
  ({ section: 'overhead', panel: 'P', label: id, confidence: 'high', id, ...rest }) as RawControl
/** An OFF/ON switch that works with the variable `L:<name>`. */
const lamp = (name: string) =>
  define(`a.${name}`, { type: 'korry', states: { OFF: 0, ON: 1 }, read: `L:${name}`, write: `L:${name}` })
const volts = define('a.volts', { type: 'display', value: { unit: 'V', decimals: 1 }, read: 'L:volts' })
const button = define('a.button', { type: 'button', write: { press: 'L:button=1', release: 'L:button=0' } })
const fire = define('fire.pull', { type: 'button', write: { press: 'L:fire=1' } })
/** The same control on another panel, in another part of the cockpit. */
const onFcu = (control: RawControl): RawControl => ({ ...control, section: 'fcu', panel: 'F' })

class Cockpit extends FakeBridge {
  /** Does the simulator report this action back? */
  reacts: (sent: string) => boolean = () => true
  override execute(action: { ref: string; value?: number }) {
    super.execute(action)
    const { ref, value = 0 } = action
    if (this.reacts(this.sent.at(-1) ?? '')) queueMicrotask(() => this.emit('values', { [ref]: value }))
  }
}

/** Without the mapping that every check names: one test looks at it, the others need not repeat it. */
const readReport = (path: string) =>
  JSON.parse(readFileSync(path, 'utf8'), (key, value) => (key === 'mapping' ? undefined : value))

/** A person at a terminal and an A320 that is ready. */
function setup(t: TestContext, controls: RawControl[]) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 23, 9, 5) })
  const dir = mkdtempSync(join(tmpdir(), 'touchdeck-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const reportsDir = join(dir, 'reports')

  const bridge = new Cockpit()
  const variants = ['a321', 'a320'].map((key) => {
    const path = key
    return { key, name: `${key.toUpperCase()}neo`, match: [{ path }], example: { title: '', path } }
  })
  const pages = [
    { section: 'overhead' as const, title: 'Overhead', panels: ['P'] },
    { section: 'fcu' as const, title: 'FCU', panels: ['F'] },
  ]
  const session = new Session(bridge, buildFamily({ family: 'A320', variants, pages }, { controls }))
  /** It does not say whether it stands on the ground. That must not hold up a check. */
  const load = () => {
    bridge.emit('aircraft', { ...A320, path: `C:/Users/Anna/${A320.path}` })
    const switches = bridge.watched.filter((ref) => ref.startsWith('L:'))
    bridge.emit('values', { ...Object.fromEntries(switches.map((ref) => [ref, 0])), 'L:volts': 28.06 })
  }
  session.start()
  bridge.emit('open', 'Test simulator')
  load()

  const input = new PassThrough()
  const output = new PassThrough()
  /** Every question takes the next answer: a line to type, or something that happens instead. Then the input ends. */
  const run = async (answers: (string | (() => void))[], options: Partial<Parameters<typeof runVerify>[1]> = {}) => {
    let text = ''
    output.setEncoding('utf8').on('data', (chunk: string) => {
      text += chunk
      if (!chunk.endsWith(': ')) return
      const next = answers.shift()
      if (next === undefined) input.end()
      else if (typeof next === 'function') next()
      else {
        text += `${next}\n`
        input.write(`${next}\n`)
      }
    })
    let running = true
    const settings = { mode: 'simulator' as const, version: '1.2.3', reportsDir, input, output }
    const exit = runVerify(session, { ...settings, ...options }).finally(() => {
      running = false
    })
    exit.catch(() => {}) // the test looks at the error
    // The clock stands still while the disk works. Otherwise a slow disk would move it by minutes.
    const disk = () => process.getActiveResourcesInfo().some((name) => /^(FSReq|FileHandle)/.test(name))
    for (const limit = performance.now() + 5_000; running && performance.now() < limit; await flush())
      if (!disk()) t.mock.timers.tick(20)
    assert.equal(running, false, `the run does not end:\n${text}`)
    assert.equal(session.listenerCount('message'), 0, 'a listener is left')
    assert.ok(input.isPaused(), 'the input is still open, so the program could not end')
    const code = await exit
    const files = existsSync(reportsDir) ? readdirSync(reportsDir).sort() : []
    return { code, text, files, report: files[0] && readReport(join(reportsDir, files[0])) }
  }
  return { bridge, dir, load, input, output, reportsDir, run, sent: bridge.sent }
}

test('the person is warned first, and Enter cancels without moving anything', async (t) => {
  const { run, sent } = setup(t, [lamp('bat'), lamp('gen'), button, volts, fire])
  const { code, text, files } = await run([''])
  for (const part of [
    'Found: A320neo ("Airbus A320neo") with 5 controls.',
    'The switches in the cockpit will really move.',
    'Park the aircraft, set the parking brake and switch the engines off.',
    'Do not use a flight that you want to keep.',
    'moves 2 controls and puts them back',
    'also tries 1 buttons and knobs once',
  ])
    assert.ok(text.includes(part), part)
  assert.doesNotMatch(text, /MOCK/)
  assert.match(text, /Cancelled\. Nothing was moved\.\n$/)
  assert.deepEqual([code, sent, files], [0, [], []])
})

test('any other answer is asked again', async (t) => {
  const { run, sent } = setup(t, [lamp('bat')])
  const { code, text } = await run(['3', 'yes', ''])
  assert.equal(text.split('Type 1, 2 or just Enter: ').length - 1, 3)
  assert.deepEqual([code, sent], [0, []])
})

test('the automatic check shows one line per control, a summary and the path of the report', async (t) => {
  const { run, sent, reportsDir } = setup(t, [lamp('bat'), button, fire, volts])
  const { code, text, files, report } = await run(['1'])
  assert.deepEqual(text.split('Enter: 1\n')[1]?.split('\n'), [
    'OK        P / a.bat',
    'BY HAND   P / a.button: not pressed, because nobody was asked to watch',
    'SKIPPED   P / fire.pull: not touched, because it is for a fire or an evacuation',
    'OK        P / a.volts: 28.1 V',
    '',
    '1 control left for you:',
    '  P / fire.pull (fire.pull): not touched, because it is for a fire or an evacuation',
    '',
    'How to check a control by hand, with a flight that you do not want to keep:',
    '  1. Start TouchDeck in the normal way and open it on the tablet.',
    '  2. Operate it on the tablet: the cockpit has to follow.',
    '  3. Operate it in the cockpit: the tablet has to follow, if it shows a position.',
    '  4. To record what you saw, add "seen": true or "seen": false to its id in the report.',
    '',
    'Finished.',
    '    2  OK        the simulator reported it, but nobody confirmed it in the cockpit',
    '    1  BY HAND   TouchDeck cannot tell. Try it yourself, or check a display again when it shows something else',
    '    1  SKIPPED   not touched, see the list above',
    '',
    `Report: ${join(reportsDir, REPORT)}`,
    '',
  ])
  assert.deepEqual(files, [REPORT])
  const { started, ...rest } = report
  assert.match(started, /^2026-12-23T03:35:\d\d\.\d{3}Z$/)
  assert.deepEqual(rest, {
    mode: 'simulator',
    version: '1.2.3',
    simulator: 'Test simulator',
    aircraft: 'a320',
    detected: A320,
    complete: true,
    checks: [
      { id: 'a.bat', result: 'pass' },
      { id: 'a.button', result: 'manual', detail: 'not pressed, because nobody was asked to watch' },
      { id: 'fire.pull', result: 'skipped', detail: 'not touched, because it is for a fire or an evacuation' },
      { id: 'a.volts', result: 'pass', detail: '28.1 V' },
    ],
  })
  assert.deepEqual(sent, ['L:bat=1', 'L:bat=0'])
  assert.equal(code, 0)
})

test('the report says which mapping was checked', async (t) => {
  const { reportsDir, run } = setup(t, [lamp('bat'), button])
  await run(['1'])
  const { checks } = JSON.parse(readFileSync(join(reportsDir, REPORT), 'utf8'))
  const mappings = checks.map(({ mapping }: Check) => mapping)
  assert.deepEqual(mappings, [fingerprint(lamp('bat')), fingerprint(button)])
})

test('one part of the cockpit can be checked alone', async (t) => {
  const { run, sent } = setup(t, [lamp('bat'), onFcu(lamp('hdg')), lamp('gen')])
  const { code, text, report } = await run(['1', '3', '2'])
  assert.deepEqual(text.split('Enter: 1\n')[1]?.split('\n').slice(0, 12), [
    '',
    'Which part of the cockpit do you want to check?',
    '',
    '  1      Overhead: 2 controls',
    '  2      FCU: 1 control',
    '  Enter  Everything',
    '',
    'Type a number or just Enter: 3',
    'Type a number or just Enter: 2',
    'OK        F / a.hdg',
    '',
    'Finished.',
  ])
  assert.deepEqual(sent, ['L:hdg=1', 'L:hdg=0'])
  const { section, complete, checks } = report
  assert.deepEqual([section, complete, checks], ['fcu', true, [{ id: 'a.hdg', result: 'pass' }]])
  assert.equal(code, 0)
})

test('Enter checks every part', async (t) => {
  const { run } = setup(t, [lamp('bat'), onFcu(lamp('hdg'))])
  const { text, report } = await run(['2', '', 'y', 'y'])
  assert.ok(text.includes('Look at F / a.hdg (2 of 2)'))
  assert.ok(!('section' in report))
  assert.equal(report.checks.length, 2)
})

test('nothing moves when the person stops at the question for the part', async (t) => {
  const { run, sent } = setup(t, [lamp('bat'), onFcu(lamp('hdg'))])
  const { code, text, files } = await run(['1'])
  assert.match(text, /a number or just Enter: \r\nCancelled\. Nothing was moved\.\n$/)
  assert.deepEqual([code, sent, files], [0, [], []])
})

test('controls that are not back in their position are listed again at the end', async (t) => {
  const { bridge, run } = setup(t, [lamp('bat'), lamp('gen')])
  bridge.reacts = (sent) => sent !== 'L:bat=0'
  const { code, text, report } = await run(['1'])
  const detail = 'NOT PUT BACK, move it to OFF by hand'
  assert.ok(text.includes(`FAILED    P / a.bat: ${detail}\n`))
  assert.ok(text.includes(`\n*** NOT PUT BACK: please move these controls by hand ***\n  P / a.bat: ${detail}\n\n`))
  assert.deepEqual(report.checks, [
    { id: 'a.bat', result: 'fail', detail },
    { id: 'a.gen', result: 'pass' },
  ])
  assert.equal(code, 1)
})

test('the guided check knows yes, no, repeat, skip and stop', async (t) => {
  const { run, sent } = setup(t, ['one', 'two', 'three', 'four', 'five', 'six'].map(lamp))
  const { signal } = new AbortController() // main.ts always passes one
  const { code, text, report } = await run(['2', 'y', 'n', 'r', 'y', 'stop', 's', 'q'], { signal })
  assert.deepEqual(report.checks, [
    { id: 'a.one', result: 'pass', seen: true },
    { id: 'a.two', result: 'pass', seen: false },
    { id: 'a.three', result: 'pass', seen: true },
    { id: 'a.four', result: 'pass' },
    { id: 'a.five', result: 'pass' },
  ])
  const question = 'Did you see it go to ON, then back to OFF? y yes / n no / r repeat / s skip / q stop: '
  assert.ok(
    text.includes(`\nLook at P / a.one (1 of 6)\n${question}y\nSEEN      P / a.one\n\nLook at P / a.two (2 of 6)`),
  )
  assert.ok(text.includes(`\nNOT SEEN  P / a.two\n`))
  assert.ok(text.includes(`${question}r\n${question}y\nSEEN      P / a.three\n`))
  assert.ok(text.includes(`${question}stop\n${question}s\nOK        P / a.four\n`))
  assert.ok(text.includes('INCOMPLETE: Stopped early. 5 of 6 controls were checked.\n'))
  assert.match(text, /\nIncomplete report: .+\.json\n$/)
  assert.doesNotMatch(text, /a\.six/)
  assert.equal(sent.filter((action) => action === 'L:three=1').length, 2)
  assert.ok(!sent.includes('L:six=1'))
  assert.equal(code, 1)
})

test('a guided check with nothing but yes succeeds', async (t) => {
  const { run, sent } = setup(t, [lamp('bat'), button, volts, fire])
  const { code, text, report } = await run(['2', 'Y ', 'y', 'y'])
  assert.ok(text.includes('P / a.volts: 28.1 V. Does the cockpit show the same? y yes'))
  assert.equal(text.split('Look at ').length - 1, 2, 'only for controls that move')
  assert.ok(text.includes('Finished.\n    3  SEEN      you saw it in the cockpit\n    1  SKIPPED'))
  assert.deepEqual(
    report.checks.map(({ seen }: { seen?: boolean }) => seen),
    [true, true, true, undefined],
  )
  assert.deepEqual(sent, ['L:bat=1', 'L:bat=0', 'L:button=1', 'L:button=0'])
  assert.equal(code, 0)
})

test('text from the files of an aircraft cannot control the terminal', async (t) => {
  const { run } = setup(t, [{ ...lamp('bat'), label: 'BAT\u0007', states: { 'O\u001b[31mFF': 0, ON: 1 } }])
  const { text } = await run(['2', 'y'])
  assert.ok(text.includes('Look at P / BAT? (1 of 1)\nDid you see it go to ON, then back to O?[31mFF? y yes'), text)
  assert.doesNotMatch(text, /(?!\n)\p{Cc}/u)
})

test('a yes for a knob that cannot be read covers everything it can do', async (t) => {
  const vs = define('a.vs', { type: 'rotary', write: { inc: 'K:VS_UP', dec: 'K:VS_DOWN' } })
  // This one can be read, so its steps are compared and the rest is not tried.
  const write = { inc: 'L:hdg=1', dec: 'L:hdg=0', push: 'K:HDG_PUSH' }
  const hdg = define('a.hdg', { type: 'rotary', read: 'L:hdg', write })
  const { run } = setup(t, [vs, hdg, button])
  const { text, report } = await run(['2', 'y', 'y', 'y'])
  assert.deepEqual(text.match(/Did you .*\?/g), [
    'Did you see it react each time (step up, step down)?',
    'Did you see it go to 1, then back to 0?',
    'Did you see it react?',
  ])
  assert.deepEqual(report.checks, [
    { id: 'a.vs', result: 'manual', detail: 'tried: step up, step down', seen: true },
    { id: 'a.hdg', result: 'pass', detail: 'not tried: push', seen: true },
    { id: 'a.button', result: 'manual', seen: true },
  ])
})

test('a yes covers the lights and the display that TouchDeck shows', async (t) => {
  const light = define('a.light', { type: 'korry', lights: { ON: 'L:light', FAULT: 'L:x' }, write: 'L:light=1' })
  const amps = { ...volts, id: 'a.amps', label: 'a.amps', read: 'L:amps' }
  const { run } = setup(t, [light, volts, amps])
  const { code, text, report } = await run(['2', 'y', 'y', 'y'])
  for (const question of [
    'Did you see it react, and does the cockpit show the same as TouchDeck now (ON lit)? y yes',
    'P / a.volts: 28.1 V. Does the cockpit show the same? y yes',
    'P / a.amps: 0 V. Does the cockpit show the same? y yes',
  ])
    assert.ok(text.includes(question), question)
  const detail = 'before the press: nothing lit, after it: ON lit'
  assert.deepEqual(report.checks, [
    { id: 'a.light', result: 'manual', detail, unproven: ['FAULT'], seen: true },
    { id: 'a.volts', result: 'pass', detail: '28.1 V', seen: true },
    { id: 'a.amps', result: 'manual', detail: '0 V, as with a wrong variable name' },
  ])
  assert.ok(text.includes('\nBY HAND   P / a.amps: 0 V, as with a wrong variable name\n'))
  assert.equal(code, 0)
})

test('a switch with a spring is not called broken before the person has answered', async (t) => {
  const names = ['yes', 'no', 'skip', 'fast_yes', 'fast_no']
  const spring = (name: string) => ({ ...lamp(name), type: 'selector' }) as RawControl
  const { bridge, run } = setup(t, names.map(spring))
  bridge.reacts = (sent) => {
    const [ref = '', value] = sent.split('=')
    if (value === '1') setTimeout(() => bridge.emit('values', { [ref]: 0 }), 60)
    return !ref.includes('fast')
  }
  const { code, text, report } = await run(['2', 'y', 'n', 's', 'y', 'n'])
  // It may also be a switch that the aircraft sets back.
  const question = 'Did you see it move and jump back at once (ON), and does the real switch have a spring? y yes'
  assert.equal(text.split(question).length, 6)
  const jumps = 'jumps back by itself: ON'
  const missing = 'ON: the simulator did not report it back'
  assert.deepEqual(text.match(/^[A-Z ]{8} {2}P .*/gm), [
    `SEEN      P / a.yes: ${jumps}`,
    `NOT SEEN  P / a.no: ${jumps}`,
    `BY HAND   P / a.skip: ${jumps}`,
    `SEEN      P / a.fast_yes: ${jumps}`,
    `FAILED    P / a.fast_no: ${missing}`,
  ])
  assert.equal(text.split(missing).length, 2, 'only after the answer')
  assert.deepEqual(report.checks, [
    { id: 'a.yes', result: 'pass', detail: jumps, seen: true },
    { id: 'a.no', result: 'manual', detail: jumps, seen: false },
    { id: 'a.skip', result: 'manual', detail: jumps },
    { id: 'a.fast_yes', result: 'pass', detail: jumps, unproven: ['value'], seen: true },
    { id: 'a.fast_no', result: 'fail', detail: missing, seen: false },
  ])
  assert.equal(code, 1)
})

test('stopping at the last question leaves nothing out', async (t) => {
  const { run } = setup(t, [lamp('bat')])
  const { code, text, report } = await run(['2', 'q'])
  assert.equal(report.complete, true)
  assert.ok(text.includes('Finished.\n    1  OK'))
  assert.deepEqual(report.checks, [{ id: 'a.bat', result: 'pass' }])
  assert.equal(code, 0)
})

test('something the person did not see counts as failed', async (t) => {
  const { run } = setup(t, [lamp('bat')])
  const { code, text } = await run(['2', 'n'])
  assert.ok(text.includes('Finished.\n    1  NOT SEEN  you did not see it in the cockpit\n'))
  assert.equal(code, 1)
})

test('a failed control is explained before the question, and a yes does not hide it', async (t) => {
  const { bridge, run } = setup(t, [lamp('bat')])
  bridge.reacts = () => false
  const { code, text, report } = await run(['2', 'y'])
  const detail = 'ON: the simulator did not report it back'
  assert.ok(text.includes(`P / a.bat: ${detail}\nDid you see it react?`))
  assert.ok(text.includes(`\nFAILED    P / a.bat: ${detail}\n`))
  assert.deepEqual(report.checks, [{ id: 'a.bat', result: 'fail', detail, unproven: ['value'], seen: true }])
  assert.equal(code, 1)
})

test('an input that ends cancels at the first question', async (t) => {
  const { run, sent } = setup(t, [lamp('bat')])
  const { code, text, files } = await run([])
  assert.match(text, /Cancelled\. Nothing was moved\.\n$/)
  assert.deepEqual([code, sent, files], [0, [], []])
})

test('an input that ended before the start cancels too', async (t) => {
  const { run, input, sent } = setup(t, [lamp('bat')])
  input.resume().end()
  await once(input, 'end')
  const { code, text } = await run([])
  assert.match(text, /Cancelled\. Nothing was moved\.\n$/)
  assert.deepEqual([code, sent], [0, []])
})

test('an input that ends later stops the check and keeps what is there', async (t) => {
  const { run } = setup(t, [lamp('one'), lamp('two'), lamp('three')])
  const { code, text, report } = await run(['2', 'y'])
  assert.ok(text.includes('INCOMPLETE: Stopped early. 2 of 3 controls were checked.'))
  assert.equal(report.complete, false)
  assert.deepEqual(report.checks, [
    { id: 'a.one', result: 'pass', seen: true },
    { id: 'a.two', result: 'pass' },
  ])
  assert.equal(code, 1)
})

test('there is no report when no control was checked', async (t) => {
  const { run, input, sent } = setup(t, [lamp('bat')])
  const { code, text, files } = await run([() => input.end('1\n')])
  assert.match(text, /INCOMPLETE: .*0 of 1 .*\n\nThere is no report, because no control was checked\.\n$/)
  assert.deepEqual([code, sent, files], [1, [], []])
})

test('Ctrl+C puts the current control back and saves the report', async (t) => {
  const { bridge, run, input, output, sent } = setup(t, [lamp('one'), lamp('two'), lamp('three')])
  Object.assign(output, { isTTY: true })
  bridge.reacts = (action) => {
    if (action === 'L:two=1') input.write('\x03')
    return true
  }
  const { code, text, report } = await run(['1'])
  assert.deepEqual(sent, ['L:one=1', 'L:one=0', 'L:two=1', 'L:two=0'])
  assert.ok(text.includes('\nStopping. If a control is being moved, it is put back first.\n'))
  assert.ok(text.includes('INCOMPLETE: Stopped early. 1 of 3 controls were checked.'))
  assert.deepEqual(report.checks, [{ id: 'a.one', result: 'pass' }])
  assert.equal(code, 1)
})

for (const broken of ['input', 'output'] as const)
  test(`a closed window (${broken}) puts the current control back and saves the report`, async (t) => {
    const { run, sent, bridge, ...terminal } = setup(t, [lamp('one'), lamp('two'), lamp('three')])
    bridge.reacts = (action) => {
      if (action === 'L:two=1') terminal[broken].destroy(new Error('the window is gone'))
      return true
    }
    const { code, report } = await run(['1'])
    assert.deepEqual(sent, ['L:one=1', 'L:one=0', 'L:two=1', 'L:two=0'])
    assert.deepEqual(report.checks, [{ id: 'a.one', result: 'pass' }])
    assert.equal(code, 1)
  })

test('a lost connection ends an open question, even the last one', async (t) => {
  const { bridge, run } = setup(t, [lamp('bat')])
  const { code, text, report } = await run(['2', () => bridge.emit('closed', { wasOpen: true, reason: 'test' })])
  const end = 'INCOMPLETE: The connection to the simulator was lost. 1 of 1 controls were checked.'
  assert.ok(text.includes(`q stop: \r\nOK        P / a.bat\n\n${end}\n`), text)
  assert.equal(report.complete, false)
  assert.deepEqual(report.checks, [{ id: 'a.bat', result: 'pass' }])
  assert.equal(code, 1)
})

for (const [question, before] of [
  ['first question', []],
  ['question for the part', ['1']],
] as const)
  test(`another aircraft at the ${question} starts over instead of being moved`, async (t) => {
    const { load, run, input, sent } = setup(t, [lamp('bat'), ...(before.length ? [onFcu(lamp('hdg'))] : [])])
    const reload = () => {
      load()
      input.write('1\n')
    }
    const { code, text } = await run([...before, reload, ''])
    assert.ok(text.includes('The flight was restarted or closed, or another aircraft was loaded.'))
    assert.equal(text.split('Found: ').length - 1, 2)
    assert.deepEqual([code, sent], [0, []])
  })

test('it waits for an aircraft it knows and shows every status once', async (t) => {
  const { bridge, load, run } = setup(t, [lamp('bat')])
  const unknown = () => bridge.emit('aircraft', { title: 'Cessna\u001b[2J 172', path: 'c172/aircraft.cfg' })
  unknown()
  setTimeout(unknown, 300) // the same flight is restarted
  setTimeout(load, 500)
  const { code, text } = await run([''])
  assert.deepEqual(text.split('\n').slice(2, 6), [
    '"Cessna?[2J 172" is not recognised, so its controls are switched off.',
    'Loading A320neo…',
    'A320neo is ready.',
    '',
  ])
  assert.equal(code, 0)
})

test('in the air it moves nothing, and goes on after the landing', async (t) => {
  const { bridge, run, sent } = setup(t, [lamp('bat')])
  const ground = (value: number) => bridge.emit('values', { 'A:SIM ON GROUND,Bool': value })
  ground(0)
  let before: string[] = []
  setTimeout(() => {
    before = [...sent]
    ground(1)
  }, 60_000)
  const { code, text, report } = await run(['1'])
  const lines = text.split('\n')
  assert.deepEqual(lines.slice(2, 5), [
    'A320neo is ready.',
    'The aircraft is in the air. Land and park it, then the check can start.',
    '',
  ])
  assert.ok(lines[5]?.startsWith('Found: A320neo'), lines[5])
  assert.deepEqual([code, before, sent, report.complete], [0, [], ['L:bat=1', 'L:bat=0'], true])
  assert.ok(!JSON.stringify(report).includes('GROUND'))
})

test('it stops when the aircraft takes off, and says why', async (t) => {
  const { bridge, run, sent } = setup(t, [lamp('one'), lamp('two')])
  bridge.reacts = () => {
    bridge.emit('values', { 'A:SIM ON GROUND,Bool': 0 })
    return true
  }
  const { code, text, report } = await run(['1'])
  assert.match(text, /^INCOMPLETE: The aircraft is in the air\. 1 of 2 controls were checked\.$/m)
  assert.deepEqual([code, sent, report.complete], [1, ['L:one=1', 'L:one=0'], false], 'the first one was put back')
})

for (const [what, happens] of Object.entries({
  'a flight': (bridge: Cockpit) => bridge.emit('aircraft', null),
  'the landing': (bridge: Cockpit) => bridge.emit('values', { 'A:SIM ON GROUND,Bool': 0 }),
}))
  test(`the caller can stop it while it waits for ${what}`, async (t) => {
    const { bridge, run } = setup(t, [lamp('bat')])
    happens(bridge)
    const stop = new AbortController()
    setTimeout(() => stop.abort(), 500)
    const { code, text } = await run([], { signal: stop.signal })
    assert.match(text, /(Load a flight to begin|then the check can start)\.\nCancelled\. Nothing was moved\.\n$/)
    assert.equal(code, 0)
  })

test('the mock simulator cannot be confused with the real one', async (t) => {
  const { run } = setup(t, [lamp('bat')])
  const { code, text, files, report } = await run(['1'], { mode: 'mock' })
  assert.ok(text.startsWith(`${MOCK}\n`))
  assert.ok(text.includes(`\n\n${MOCK}\nReport: `))
  assert.deepEqual(files, ['verify-mock-a320-2026-12-23-0905.json'])
  assert.equal(report.mode, 'mock')
  assert.equal(code, 0)
})

test('an older report is never replaced', async (t) => {
  const { run, reportsDir } = setup(t, [lamp('bat')])
  mkdirSync(reportsDir)
  writeFileSync(join(reportsDir, REPORT), '{"checks":"old"}')
  const { text, files, report } = await run(['1'])
  const second = REPORT.replace('.json', '-2.json')
  assert.deepEqual(files, [second, REPORT].sort())
  assert.ok(text.includes(`Report: ${join(reportsDir, second)}\n`))
  assert.equal(readFileSync(join(reportsDir, REPORT), 'utf8'), '{"checks":"old"}')
  assert.deepEqual(report.checks, [{ id: 'a.bat', result: 'pass' }])
})

test('every answer is saved at once, because the PC can crash in the middle of a long check', async (t) => {
  const { dir, input, reportsDir, run } = setup(t, [lamp('one'), lamp('two')])
  const second = join(dir, 'second-name.json')
  const linkAndAnswer = () => {
    linkSync(join(reportsDir, REPORT), second)
    input.write('y\n')
  }
  const { files, report } = await run(['2', 'y', linkAndAnswer])
  assert.deepEqual(report.checks, [
    { id: 'a.one', result: 'pass', seen: true },
    { id: 'a.two', result: 'pass', seen: true },
  ])
  assert.equal(report.complete, true)
  assert.deepEqual(files, [REPORT])
  // It was replaced as a whole. A crash in the middle of overwriting it would lose all answers.
  const early = readReport(second)
  assert.deepEqual(early, { ...report, complete: false, checks: report.checks.slice(0, 1) })
})

test('a report that cannot be saved for a moment does not end the check', async (t) => {
  const { bridge, reportsDir, run } = setup(t, [lamp('one'), lamp('two')])
  bridge.reacts = (sent) => {
    if (sent === 'L:one=1') rmSync(reportsDir, { recursive: true })
    if (sent === 'L:two=1') mkdirSync(reportsDir)
    return true
  }
  const { code, report } = await run(['1'])
  assert.deepEqual(report.checks, [
    { id: 'a.one', result: 'pass' },
    { id: 'a.two', result: 'pass' },
  ])
  assert.deepEqual([code, report.complete], [0, true])
})

test('a report that cannot be replaced at the end gets a new name', async (t) => {
  const { bridge, reportsDir, run } = setup(t, [lamp('one'), lamp('two')])
  bridge.reacts = (sent) => {
    // Stands for a program that holds the file: Windows does not replace it then.
    if (sent === 'L:two=1') for (const file of readdirSync(reportsDir)) mkdirSync(join(reportsDir, `${file}.tmp`))
    return true
  }
  const { code, text, report } = await run(['1'])
  assert.match(text, /^Report: .+-2\.json$/m)
  assert.deepEqual([code, report.complete, report.checks.length], [0, true, 2])
})

for (const [problem, prepare] of Object.entries({
  'its folder cannot be created': (path: string) => writeFileSync(path, ''),
  // Stands for a read-only folder, which not every system and user can have.
  'no file can be written': (path: string) => mkdirSync(join(path, 'write-test.tmp'), { recursive: true }),
}))
  test(`nothing moves when ${problem} for the report`, async (t) => {
    const { run, reportsDir, sent } = setup(t, [lamp('bat')])
    prepare(reportsDir)
    await assert.rejects(run(['1']), /^Error: TouchDeck cannot save the report: /)
    assert.deepEqual(sent, [])
  })

test('a folder that disappears during the check is reported', async (t) => {
  const { bridge, run, reportsDir } = setup(t, [lamp('bat')])
  bridge.reacts = () => {
    rmSync(reportsDir, { recursive: true, force: true })
    return true
  }
  await assert.rejects(run(['1']), /^Error: TouchDeck cannot save the report: ENOENT/)
})
