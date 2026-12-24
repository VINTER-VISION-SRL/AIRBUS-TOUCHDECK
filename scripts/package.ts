/**
 * Builds dist/TouchDeck, a folder that runs on Windows with nothing to install, and a zip of it.
 *
 * It holds the official node.exe, our source, and the runtime packages as separate files. Nothing is bundled, so
 * anyone can replace a package (node-simconnect is LGPL) by replacing its folder.
 */
import { execFileSync, execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, globSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import pkg from '../package.json' with { type: 'json' }

const NODE = '24.24.0'
const GITHUB = 'https://raw.githubusercontent.com'
/** What npm does not bring: file in the package, address, SHA-256. */
const DOWNLOADS = [
  [
    'app/node.exe',
    `https://nodejs.org/dist/v${NODE}/win-x64/node.exe`,
    '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e',
  ],
  [
    'licences/node.txt',
    `${GITHUB}/nodejs/node/v${NODE}/LICENSE`,
    '0d3371e921ea91519c5fb046f169eb2fb3ac3a9cee53d06a7e87604425dc491b',
  ],
  // The LGPL of node-simconnect asks for the text of the GPL too.
  [
    'licences/gpl-3.0.txt',
    `${GITHUB}/gcc-mirror/gcc/releases/gcc-14.2.0/COPYING3`,
    '8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903',
  ],
  [
    'licences/qrcode-generator.txt',
    `${GITHUB}/kazuhikoarase/qrcode-generator/83b7e8fe3fddd3b0368dbafd6ce56995bd25e3c8/LICENSE`,
    '3a850fa5f08101db6f40676c2786e10bd2cd5fff7b12ffdf1e0c434d4e49d90c',
  ],
] as const

// A window that closes by itself would take the message of an error with it, so an error waits for a key.
// Without cd: in a command prompt that would last, and the next "TouchDeck.cmd" would not be found.
const LAUNCHER = String.raw`@echo off
title TouchDeck
if not exist "%~dp0app\node.exe" (
  echo TouchDeck is still inside the zip file, or a part of it is missing.
  echo Extract the whole zip file into a folder, then start TouchDeck.cmd there.
  pause
  exit /b 1
)
"%~dp0app\node.exe" "%~dp0app\src\server\main.ts" %* && exit /b
pause
exit /b 1
`

process.chdir(join(import.meta.dirname, '..'))
const out = 'dist/TouchDeck'
const app = `${out}/app`
const licences = `${out}/licences`

rmSync(out, { recursive: true, force: true })
mkdirSync(app, { recursive: true })
mkdirSync(licences)

for (const [file, url, sha256] of DOWNLOADS) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  const found = createHash('sha256').update(bytes).digest('hex')
  if (found !== sha256) throw new Error(`${url} has the wrong checksum: ${found}`)
  writeFileSync(join(out, file), bytes)
}

execFileSync(process.execPath, ['scripts/build.ts'], { stdio: 'inherit' })
const sources = ['server', 'core', 'bridge', 'mock', 'shared'].map((name) => `src/${name}`)
// Without hidden files: a .DS_Store tells something about the computer that it comes from.
for (const path of [...sources, 'config', 'dist/ui', 'package.json', 'package-lock.json'])
  cpSync(path, join(app, path), { recursive: true, filter: (file) => !basename(file).startsWith('.') })
execSync('npm ci --omit=dev --ignore-scripts --no-audit --no-fund', { cwd: app, stdio: 'inherit' })
rmSync(join(app, 'package-lock.json'))

writeFileSync(join(out, 'TouchDeck.cmd'), LAUNCHER.replaceAll('\n', '\r\n'))
cpSync('LICENSE', join(out, 'LICENSE.txt'))
cpSync('docs/USER_GUIDE.md', join(out, 'README.txt'))

// The fonts are part of the built page, so they are not in the runtime packages.
for (const dir of globSync([`${app}/node_modules/*`, 'node_modules/@fontsource/*'])) {
  const licence = readdirSync(dir).find((file) => /^licen[cs]e/i.test(file))
  if (!licence) throw new Error(`${dir} has no licence file`)
  const about = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const address = about.homepage ?? `https://www.npmjs.com/package/${about.name}`
  const text = readFileSync(join(dir, licence), 'utf8')
  writeFileSync(
    join(licences, `${basename(dir)}.txt`),
    `${about.name} ${about.version}\n${about.license}\n${address}\n\n${text}`,
  )
}

const zip = `TouchDeck-${pkg.version}-windows-x64.zip`
rmSync(join('dist', zip), { force: true })
// Only bsdtar can write a zip file. In Windows it is tar.exe, but Git for Windows puts GNU tar before it in the path.
const tar =
  process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'bsdtar'
// macOS would add a hidden file with its own notes for every file.
const env = { ...process.env, COPYFILE_DISABLE: '1' }
execFileSync(tar, ['-a', '-cf', zip, 'TouchDeck'], { cwd: 'dist', stdio: 'inherit', env })
console.log(`dist/${zip}`)
