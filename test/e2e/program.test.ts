/** The program as a person starts it: a process of its own, seen only from outside. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, type TestContext, test } from 'node:test'
import { checkReport } from '../../scripts/matrix.ts'
import type { RawControl } from '../../src/core/mapping.ts'
import { checklist, kindOf, type VerifyReport } from '../../src/core/verify.ts'
import { tabletUrls } from '../../src/server/network.ts'
import { until, useBrowser } from '../ui/harness.ts'
import { aircraft, openTablet, ROOT, reports, SLOW_MS, stopAfter } from './harness.ts'

useBrowser()

/** A copy of the program in a folder of its own, because it reads its settings and writes its reports beside itself. */
function install(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'touchdeck-'))
  const modules = join(folder, 'node_modules')
  stopAfter(t, () => {
    unlinkSync(modules) // the link, not what is behind it
    rmSync(folder, { recursive: true, maxRetries: 5 })
  })
  symlinkSync(join(ROOT, 'node_modules'), modules, 'junction')
  for (const part of ['package.json', 'src', 'config', 'dist/ui'])
    cpSync(join(ROOT, part), join(folder, part), { recursive: true })
  return folder
}

function start(t: TestContext, folder: string, ...args: string[]) {
  const child = spawn(process.execPath, [join(folder, 'src/server/main.ts'), ...args], {
    timeout: 60_000,
    killSignal: 'SIGKILL', // TouchDeck answers the others by itself, and one that does not end would stop the tests too
  })
  const program = {
    /** What stands in the window. */
    out: '',
    err: '',
    /** Exit code and signal. */
    ended: once(child, 'close'),
    interrupt: () => child.kill('SIGINT'),
    says: (text: string) => until(() => program.out.includes(text), `"${text}" in the window`, SLOW_MS),
    async answer(question: string, text: string) {
      await program.says(question)
      child.stdin.write(`${text}\n`)
    },
  }
  stopAfter(t, () => {
    child.kill('SIGKILL')
    return program.ended
  })
  child.stdout.on('data', (data) => {
    program.out += data
  })
  child.stderr.on('data', (data) => {
    program.err += data
  })
  return program
}

/** Starts TouchDeck for the tablets. Port 0 takes any free one. */
async function serve(t: TestContext, folder: string, port: number, ...args: string[]) {
  const program = start(t, folder, '--no-open', '--port', String(port), ...args)
  await program.says('To stop TouchDeck')
  return Object.assign(program, { port: Number(program.out.match(/http:\/\/localhost:(\d+)\/connect/)?.[1]) })
}

/** Runs an automatic check of one part of the cockpit to its end. Returns the report too. */
async function check(t: TestContext, folder: string, key: string, part: number) {
  const program = start(t, folder, '--verify', '--mock', key)
  await program.answer('Type 1, 2 or just Enter: ', '1')
  await program.answer('Type a number or just Enter: ', String(part))
  assert.deepEqual(await program.ended, [0, null], program.out + program.err)
  const [file = '', ...others] = readdirSync(join(folder, 'reports'))
  assert.deepEqual(others, [])
  assert(program.out.trimEnd().endsWith(file), program.out)
  const text = readFileSync(join(folder, 'reports', file), 'utf8')
  return { program, file, text, report: JSON.parse(text) as VerifyReport }
}

describe('the window leads to the tablet page, and nobody can take the mock for the simulator', {
  concurrency: true,
}, () => {
  for (const one of aircraft)
    test(one.name, async (t) => {
      const program = await serve(t, install(t), 0, '--mock', one.key)
      assert.match(program.out, new RegExp(`^TouchDeck \\S+ \\(mock simulator, ${one.name}\\)\n`))
      const urls = tabletUrls(program.port)
      for (const url of urls) assert(program.out.includes(`\n  ${url}\n`), program.out)

      const tablet = await openTablet(t, { ...program, url: `http://localhost:${program.port}/connect` })
      const { page } = tablet
      await page.getByText('TouchDeck runs with a mock simulator.').waitFor()
      assert.deepEqual(await page.locator('#addresses a:has(svg)').allInnerTexts(), urls)

      await page.goto(urls[0] ?? `http://127.0.0.1:${program.port}`)
      await tablet.says('READY')
      assert.equal(await page.locator('.aircraft .name').textContent(), one.name)
      const control = [...one.controls.values()].find((control) => reports(control, 'korry'))
      assert(control)
      const key = await tablet.find(control)
      const shown = await key.getAttribute('aria-label')
      await tablet.tap(key)
      await until(async () => (await key.getAttribute('aria-label')) !== shown, `${control.def.id} to move`)
      assert(await page.getByText('MOCK SIMULATOR', { exact: true }).isVisible())
      assert.equal(program.err, '')
    })

  test('only the mock says that it is one', async (t) => {
    // No simulator listens on port 1.
    const program = await serve(t, install(t), 0, '--sim-host', '127.0.0.1', '--sim-port', '1')
    const { page, says } = await openTablet(t, program)
    await says('NO SIMULATOR')
    assert.equal(await page.getByText(/mock/i).filter({ visible: true }).count(), 0)
    assert.match(program.out, /^TouchDeck \S+ \(Microsoft Flight Simulator\)\n/)
    assert.doesNotMatch(program.out, /mock/i)
  })
})

/** The Fenix does not draw its MCDU for us, it says what stands on it. */
test('what is typed on the tablet and on the phone comes back as the text of the Fenix MCDU', async (t) => {
  const fenix = aircraft.find(({ mcduText }) => mcduText === 'fenix')
  assert(fenix)
  const program = await serve(t, install(t), 0, '--mock', fenix.key)
  const tablet = await openTablet(t, program)
  await tablet.says('READY')
  const rows = tablet.page.locator('.glass pre').first().locator('> div')
  const shows = (wanted: RegExp) =>
    until(async () => {
      const lines = await rows.evaluateAll((all) => all.map((row) => row.getAttribute('aria-label')))
      return wanted.test(lines.map((line) => line?.trimEnd()).join('\n'))
    }, String(wanted))
  const press = async (...keys: string[]) => {
    for (const key of keys) {
      const control = fenix.controls.get(`mcdu1.${key}`)
      assert(control, key)
      await tablet.tap(await tablet.find(control))
    }
  }
  await press('init', 'a', 'b', '1', 'slash', 'c')
  await shows(/INIT.*\nAB1\/C$/s)
  await tablet.page.setViewportSize({ width: 390, height: 844 })
  await press('clr', 'd')
  await shows(/INIT.*\nAB1\/D$/s)
  await press('menu')
  await shows(/MCDU MENU/)
  assert.equal(program.err, '')
})

test('the advice about a port in use never names that port', async (t) => {
  // It does not matter if another program already uses the port.
  const other = createServer()
    .on('error', () => {})
    .listen(9000)
  t.after(() => other.close())
  const program = start(t, install(t), '--no-open', '--port', '9000', '--mock')
  assert.deepEqual(await program.ended, [1, null])
  assert.match(program.err, /port 9000\. .* --port 9001\.\n$/)
})

test('a second TouchDeck says what to do about the port, and the first one goes on', async (t) => {
  const folder = install(t)
  const first = await serve(t, folder, 0, '--mock')
  const second = start(t, folder, '--no-open', '--port', String(first.port), '--mock')
  assert.deepEqual(await second.ended, [1, null])
  assert.match(second.err, new RegExp(`^The port is already in use: .* port ${first.port}\\. .* --port 9000\\.\n$`))
  assert.doesNotMatch(second.out, /http/)
  await (await openTablet(t, first)).says('READY')
})

test('Ctrl+C ends TouchDeck without a trace, and the open page finds the next one', async (t) => {
  const folder = install(t)
  const files = readdirSync(folder)
  const first = await serve(t, folder, 0, '--mock')
  const tablet = await openTablet(t, first)
  await tablet.says('READY')
  first.interrupt()
  // Windows cannot send Ctrl+C to another program: kill() ends it at once.
  assert.deepEqual(await first.ended, process.platform === 'win32' ? [null, 'SIGINT'] : [0, null])
  assert.equal(first.err, '')
  assert.deepEqual(readdirSync(folder), files)
  await tablet.says('NO CONNECTION')
  await serve(t, folder, first.port, '--mock')
  await tablet.says('READY')
})

describe('a check runs to its end, and its report claims nothing about the real aircraft', {
  concurrency: true,
}, () => {
  for (const one of aircraft)
    test(one.name, async (t) => {
      // All parts take two minutes. This is the shortest one with everything that a check can do.
      const kinds = (list: ReturnType<typeof checklist>) => new Set(list.map(kindOf)).size
      const parts = [...new Set(one.pages.map(({ section }) => section))]
        .map((section) => checklist(one, section))
        .filter(({ length }) => length)
      const [part] = parts.filter((list) => kinds(list) === kinds(checklist(one))).sort((a, b) => a.length - b.length)
      assert(part)

      const { program, file, report } = await check(t, install(t), one.key, parts.indexOf(part) + 1)
      assert.match(file, new RegExp(`^verify-mock-${one.key}-.*\\.json$`))
      assert.equal(report.mode, 'mock')
      assert.match(report.simulator, /Mock/)
      assert.equal(report.aircraft, one.key)
      assert.equal(report.complete, true)
      assert.deepEqual(
        report.checks.map(({ id }) => id),
        part.map(({ def }) => def.id),
      )
      assert(report.checks.some(({ result }) => result === 'pass'))
      assert(!report.checks.some(({ seen }) => seen !== undefined), 'nobody saw anything')
      assert.throws(() => checkReport(report, aircraft), /not from the real simulator/)
      assert.equal(program.out.match(/MOCK SIMULATOR/g)?.length, 2, 'at the start and at the end')
      assert.equal(program.err, '')
    })
})

test('aircraft files may have a mistake, a keyboard with another name and nothing to read', async (t) => {
  const folder = install(t)
  const read = (file: string) => JSON.parse(readFileSync(join(ROOT, 'test/fixtures/aircraft/demo', file), 'utf8'))
  const about = read('aircraft.json')
  const { controls, mcdu } = read('controls.json')
  const broken = controls.find((control: RawControl) => control.type === 'toggle')
  // The files can come from someone else. They must not control the terminal.
  broken.states = { '\u001b[31mON': '1' }
  about.variants[0].name += '\u001b[31m'
  for (const control of controls) if (control.read) control.only = ['demo-1']
  about.pages.at(-1).panels = ['KCCU 1']
  mcdu.name = 'KCCU'
  const { example } = about.variants[0]
  example.path = `C:\\Users\\Some Pilot\\Packages\\Community\\demo\\${example.path}`
  const files = join(folder, 'config/aircraft/demo')
  mkdirSync(files)
  writeFileSync(join(files, 'aircraft.json'), JSON.stringify(about))
  writeFileSync(join(files, 'controls.json'), JSON.stringify({ controls, mcdu }))
  const problem = `demo/controls.json: ${broken.id}: "\u001b[31mON" must be a number, without quotes. TouchDeck leaves this out.`
  const printed = problem.replace('\u001b', '?')

  const program = await serve(t, folder, 0, '--debug', '--mock', 'demo-1')
  const tablet = await openTablet(t, program)
  const { page } = tablet
  await tablet.says('READY')
  const shown = await page.locator('[data-id]').evaluateAll((all) => all.map((el) => el.getAttribute('data-id')))
  const wanted = [
    ...controls.filter((control: RawControl) => control !== broken).map(({ id }: RawControl) => id),
    ...Object.keys(mcdu.keys).map((key) => `mcdu1.${key.toLowerCase()}`),
  ]
  assert.deepEqual(shown.sort(), wanted.sort())
  const { aircraft: view } = tablet.heard.map((text) => JSON.parse(text)).findLast(({ type }) => type === 'aircraft')
  assert.deepEqual(view.keyboards, [{ panel: 'KCCU 1', name: 'KCCU', unit: '1' }])

  await page.locator('.aircraft').tap()
  const details = page.locator('.details')
  await details.getByText(problem).waitFor()
  await details.getByText('Community\\demo\\SimObjects').first().waitFor()
  await details.getByRole('button', { name: 'Demo Two' }).tap()
  await page.locator('.aircraft[data-ready] .name', { hasText: 'Demo Two' }).waitFor()
  assert(program.out.includes(printed), program.out)

  const { program: checked, text, report } = await check(t, folder, 'demo-1', 1)
  assert.equal(checked.err, `${printed}\n`)
  assert.match(report.detected.path, /^Community/)
  for (const said of [program.out, checked.out]) assert(!said.includes('\u001b'), said)
  for (const said of [program.out, ...tablet.heard, await page.innerText('body'), checked.out, text])
    assert(!said.includes('Some Pilot'), said)
})
