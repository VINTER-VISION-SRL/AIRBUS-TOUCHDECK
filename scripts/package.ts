/**
 * Builds dist/TouchDeck, a folder that runs on Windows with nothing to install, and a zip of it.
 *
 * It holds the official node.exe, our source, and the runtime packages as separate files. Nothing is bundled, so
 * anyone can replace a package (node-simconnect is LGPL) by replacing its folder.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const NODE_VERSION = '24.24.0'
const NODE_SHA256 = '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e'

const LAUNCHER = `@echo off
title TouchDeck
cd /d "%~dp0app"
node.exe src\\server\\main.ts %*
if errorlevel 1 pause
`

process.chdir(join(import.meta.dirname, '..'))
const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
const windows = process.platform === 'win32'
const out = join('dist', 'TouchDeck')
const app = join(out, 'app')

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}

rmSync(out, { recursive: true, force: true })
mkdirSync(app, { recursive: true })

execFileSync(process.execPath, ['scripts/build.ts', 'ui'], { stdio: 'inherit' })
for (const path of ['src/server', 'src/core', 'src/bridge', 'src/mock', 'src/shared', 'config', 'dist/ui'])
  cpSync(path, join(app, path), { recursive: true })
for (const file of ['package.json', 'package-lock.json']) cpSync(file, join(app, file))
execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], {
  cwd: app,
  stdio: 'inherit',
  shell: windows,
})

const node = await download(`https://nodejs.org/dist/v${NODE_VERSION}/win-x64/node.exe`)
const digest = createHash('sha256').update(node).digest('hex')
if (digest !== NODE_SHA256) throw new Error(`node.exe has the wrong checksum: ${digest}`)
writeFileSync(join(app, 'node.exe'), node)

writeFileSync(join(out, 'TouchDeck.cmd'), LAUNCHER.replaceAll('\n', '\r\n'))
cpSync('LICENSE', join(out, 'LICENSE.txt'))
cpSync('docs/USER_GUIDE.md', join(out, 'README.txt'))

const licences = join(out, 'licences')
mkdirSync(licences)
writeFileSync(
  join(licences, 'node.txt'),
  await download(`https://raw.githubusercontent.com/nodejs/node/v${NODE_VERSION}/LICENSE`),
)
// The LGPL of node-simconnect asks for the text of the GPL too, and the package does not hold it.
writeFileSync(join(licences, 'gpl-3.0.txt'), await download('https://www.gnu.org/licenses/gpl-3.0.txt'))
const packages = readdirSync(join(app, 'node_modules')).filter((name) => !name.startsWith('.'))
// The fonts are part of the UI build, so they are not in the runtime packages.
for (const name of [...packages, '@fontsource/b612', '@fontsource/b612-mono']) {
  const dir = join('node_modules', name)
  const file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f))
  const { license, homepage, main } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  // qrcode-generator has no licence file: its notice is the comment at the top of its code.
  const text = file
    ? readFileSync(join(dir, file), 'utf8')
    : readFileSync(join(dir, main), 'utf8').split(/\n(?!\/\/)/, 1)[0]
  writeFileSync(
    join(licences, `${name.replace(/^@.*\//, '')}.txt`),
    `${name}\n${license}\n${homepage ?? ''}\n\n${text}`,
  )
}

const zip = `TouchDeck-${version}-windows-x64.zip`
rmSync(join('dist', zip), { force: true })
// Windows and macOS both ship bsdtar, which writes zip files. Git for Windows puts GNU tar first in the path.
const tar = windows ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
execFileSync(tar, ['-a', '-cf', zip, 'TouchDeck'], { cwd: 'dist', stdio: 'inherit' })
console.log(`dist/${zip}`)
