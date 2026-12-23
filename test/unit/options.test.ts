import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import pkg from '../../package.json' with { type: 'json' }
import { HELP, parseOptions } from '../../src/server/options.ts'

const defaults = {
  port: 8320,
  mock: undefined,
  simHost: undefined,
  simPort: undefined,
  debug: false,
  open: true,
  help: false,
  version: false,
}

test('has a default for everything', () => {
  assert.deepEqual(parseOptions([]), defaults)
})

test('reads every flag', () => {
  assert.deepEqual(
    parseOptions(['--port', '8321', '--sim-host', '192.168.1.20', '--sim-port=500', '--debug', '--no-open']),
    { ...defaults, port: 8321, simHost: '192.168.1.20', simPort: 500, debug: true, open: false },
  )
  assert.equal(parseOptions(['--port', '0']).port, 0)
  assert.equal(parseOptions(['--help']).help, true)
  assert.equal(parseOptions(['--version']).version, true)
})

test('--mock works with and without an aircraft', () => {
  assert.equal(parseOptions(['--mock', 'a350-900']).mock, 'a350-900')
  assert.equal(parseOptions(['--mock=a350-900', '--debug']).mock, 'a350-900')
  assert.equal(parseOptions(['--mock']).mock, '')
  const { mock, port } = parseOptions(['--mock', '--port', '1'])
  assert.deepEqual({ mock, port }, { mock: '', port: 1 })
})

test('touchdeck.json holds the same names and the command line wins', () => {
  const file = JSON.stringify({ port: 9000, mock: true, debug: true, 'no-open': false })
  assert.deepEqual(parseOptions([], file), { ...defaults, port: 9000, mock: '', debug: true })
  assert.deepEqual(parseOptions(['--port', '9001', '--mock', 'demo-2'], file), {
    ...defaults,
    port: 9001,
    mock: 'demo-2',
    debug: true,
  })
  assert.equal(parseOptions([], '\uFEFF{"port":"9002"}').port, 9002)
  assert.equal(parseOptions(['--sim-port', '500'], '{"sim-host":"cockpit"}').simHost, 'cockpit')
})

test('says in one sentence what is wrong', () => {
  const mistakes: [string[], string | undefined, RegExp][] = [
    [['--prot', '1'], undefined, /^Unknown option '--prot'\. Start TouchDeck with --help/],
    [['--verify'], undefined, /^Unknown option '--verify'\./],
    [['--__proto__'], undefined, /^Unknown option '--__proto__'\./],
    [['a320neo'], undefined, /^Unexpected argument 'a320neo'\./],
    [['--port'], undefined, /^Option '--port <value>' argument missing\./],
    [['--debug=1'], undefined, /^Option '--debug' does not take an argument\./],
    ...['', 'x', '-1', '1.5', '1e3', '0x10', ' 80', '65536', '123456'].map((port): [string[], undefined, RegExp] => [
      [`--port=${port}`],
      undefined,
      /^--port must be a whole number up to 65535/,
    ]),
    [['--sim-host', 'pc', '--sim-port', '0'], undefined, /^--sim-port must be a whole number/],
    [['--sim-host', 'pc'], undefined, /^--sim-host and --sim-port belong together/],
    [['--sim-port', '500'], undefined, /^--sim-host and --sim-port belong together/],
    [['--sim-host', 'http://pc/', '--sim-port', '500'], undefined, /^--sim-host must be the name or the IP address/],
    [['--sim-host', '', '--sim-port', '500'], undefined, /^--sim-host must be the name or the IP address/],
    [[], '', /^touchdeck\.json is not valid JSON/],
    [[], '{"port":8321,}', /^touchdeck\.json is not valid JSON/],
    [[], '[]', /^touchdeck\.json must look like/],
    [[], 'null', /^touchdeck\.json must look like/],
    [[], '"port"', /^touchdeck\.json must look like/],
    [[], '{"port":null}', /^touchdeck\.json: "port" must be a text, a number, true or false/],
    [[], '{"prot":1}', /^touchdeck\.json: Unknown option '--prot'\./],
    [[], '{"open":false}', /^touchdeck\.json: Unknown option '--open'\./],
    [[], '{"debug":"yes"}', /^touchdeck\.json: Option '--debug' does not take an argument\./],
    [[], '{"port":99999}', /^--port must be a whole number/],
  ]
  for (const [argv, file, message] of mistakes)
    assert.throws(
      () => parseOptions(argv, file),
      (error: Error) => {
        assert.match(error.message, message)
        assert.doesNotMatch(error.message, /\n/)
        return true
      },
    )
})

test('a broken touchdeck.json does not hide the help or the version', () => {
  assert.equal(parseOptions(['--help'], '{').help, true)
  assert.equal(parseOptions(['--version'], '{').version, true)
})

test('the program answers a wrong option with one sentence and exit code 1', () => {
  const main = join(import.meta.dirname, '../../src/server/main.ts')
  const start = (option: string) => {
    // Node 24.0 to 24.2 warn about running TypeScript.
    const args = ['--disable-warning=ExperimentalWarning', main, option]
    const { status, stdout, stderr } = spawnSync(process.execPath, args, { encoding: 'utf8' })
    return { status, stdout, stderr }
  }
  assert.deepEqual(start('--version'), { status: 0, stdout: `${pkg.version}\n`, stderr: '' })
  assert.deepEqual(start('--prot'), {
    status: 1,
    stdout: '',
    stderr: "Unknown option '--prot'. Start TouchDeck with --help to see every option.\n",
  })
})

test('the help names every option', () => {
  for (const name of ['port', 'mock', 'sim-host', 'sim-port', 'debug', 'no-open', 'version', 'help'])
    assert.match(HELP, new RegExp(`--${name}\\b`))
})
