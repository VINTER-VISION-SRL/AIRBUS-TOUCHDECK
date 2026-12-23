import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { type TestContext, test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { buildFamily } from '../../src/core/aircraft.ts'
import type { RawControl } from '../../src/core/mapping.ts'
import { Session } from '../../src/core/session.ts'
import { runVerify } from '../../src/server/verify.ts'
import { FakeBridge } from '../helpers/fake-bridge.ts'

/** Far from London, so that a mix-up of local time and UTC shows on every computer. */
process.env.TZ = 'Asia/Kolkata'

const A320 = { title: 'Airbus A320neo', path: 'SimObjects/a320/aircraft.cfg' }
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

class Cockpit extends FakeBridge {
  /** Does the simulator report this action back? */
  reacts: (sent: string) => boolean = () => true
  override execute(action: { ref: string; value?: number }) {
    super.execute(action)
    const { ref, value = 0 } = action
    if (this.reacts(this.sent.at(-1) ?? '')) queueMicrotask(() => this.emit('values', { [ref]: value }))
  }
}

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
  const pages = [{ section: 'overhead' as const, title: 'P', panels: ['P'] }]
  const session = new Session(bridge, buildFamily({ family: 'A320', variants, pages }, { controls }))
  const load = () => {
    bridge.emit('aircraft', A320)
    bridge.emit('values', { ...Object.fromEntries(bridge.watched.map((ref) => [ref, 0])), 'L:volts': 28.06 })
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
    const settings = { mode: 'simulator' as const, version: '1.2.3', reportsDir, input, output, ...options }
    const exit = runVerify(session, settings).finally(() => {
      running = false
    })
    exit.catch(() => {}) // the test looks at the error
    for (const limit = performance.now() + 5_000; running && performance.now() < limit; await flush())
      t.mock.timers.tick(20)
    assert.equal(running, false, `the run does not end:\n${text}`)
    assert.equal(session.listenerCount('message'), 0, 'a listener is left')
    assert.ok(input.isPaused(), 'the input is still open, so the program could not end')
    const code = await exit
    const files = existsSync(reportsDir) ? readdirSync(reportsDir).sort() : []
    const report = files[0] && JSON.parse(readFileSync(join(reportsDir, files[0]), 'utf8'))
    return { code, text, files, report }
  }
  return { bridge, load, input, output, reportsDir, run, sent: bridge.sent }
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
    'SKIPPED   P / fire.pull: not touched, please check it by hand',
    'OK        P / a.volts: 28.1 V',
    '',
    'Finished.',
    '    2  OK        the simulator reported it, but nobody confirmed it in the cockpit',
    '    1  BY HAND   TouchDeck cannot tell, please try it yourself',
    '    1  SKIPPED   not touched, see the reason above',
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
    checks: [
      { id: 'a.bat', result: 'pass' },
      { id: 'a.button', result: 'manual', detail: 'not pressed, because nobody was asked to watch' },
      { id: 'fire.pull', result: 'skipped', detail: 'not touched, please check it by hand' },
      { id: 'a.volts', result: 'pass', detail: '28.1 V' },
    ],
  })
  assert.deepEqual(sent, ['L:bat=1', 'L:bat=0'])
  assert.equal(code, 0)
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
  const question = 'Did you see it react? y yes / n no / r repeat / s skip / q stop: '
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

test('a yes for a knob that cannot be read covers everything it can do', async (t) => {
  const vs = define('a.vs', { type: 'rotary', write: { inc: 'K:VS_UP', dec: 'K:VS_DOWN' } })
  // This one can be read, so its steps are compared and the rest is not tried.
  const write = { inc: 'L:hdg=1', dec: 'L:hdg=0', push: 'K:HDG_PUSH' }
  const hdg = define('a.hdg', { type: 'rotary', read: 'L:hdg', write })
  const { run } = setup(t, [vs, hdg, button])
  const { text, report } = await run(['2', 'y', 'y', 'y'])
  assert.deepEqual(text.match(/Did you .*\?/g), [
    'Did you see it react each time (step up, step down)?',
    'Did you see it react?',
    'Did you see it react?',
  ])
  assert.deepEqual(report.checks, [
    { id: 'a.vs', result: 'manual', seen: true },
    { id: 'a.hdg', result: 'pass', detail: 'not tried: push', seen: true },
    { id: 'a.button', result: 'manual', seen: true },
  ])
})

test('stopping at the last question leaves nothing out', async (t) => {
  const { run } = setup(t, [lamp('bat')])
  const { code, text, report } = await run(['2', 'q'])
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
  assert.deepEqual(report.checks, [{ id: 'a.bat', result: 'fail', detail, seen: true }])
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
  assert.deepEqual(report.checks, [{ id: 'a.bat', result: 'pass' }])
  assert.equal(code, 1)
})

test('another aircraft at the first question starts over instead of being moved', async (t) => {
  const { load, run, input, sent } = setup(t, [lamp('bat')])
  const reload = () => {
    load()
    input.write('1\n')
  }
  const { code, text } = await run([reload, ''])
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

test('the caller can stop it while it waits', async (t) => {
  const { bridge, run } = setup(t, [lamp('bat')])
  bridge.emit('aircraft', null)
  const stop = new AbortController()
  setTimeout(() => stop.abort(), 500)
  const { code, text } = await run([], { signal: stop.signal })
  assert.match(text, /Load a flight to begin\.\nCancelled\. Nothing was moved\.\n$/)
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
