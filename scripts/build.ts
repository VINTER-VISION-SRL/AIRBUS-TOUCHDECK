/** Builds the tablet page into dist/ui. */
import { cp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { build } from 'esbuild'

const root = join(import.meta.dirname, '..')
const from = join(root, 'src/ui')
const to = join(root, 'dist/ui')

await rm(to, { recursive: true, force: true })
await build({
  entryPoints: [
    { in: join(from, 'app.css'), out: 'app' },
    { in: join(from, 'main.ts'), out: 'app' },
    { in: join(from, 'connect.ts'), out: 'connect' },
  ],
  outdir: to,
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['safari16', 'chrome111'],
  loader: { '.woff2': 'file' },
  assetNames: 'fonts/[name]',
  logLevel: 'warning',
})
for (const file of ['index.html', 'connect.html', 'manifest.webmanifest', 'icons'])
  await cp(join(from, file), join(to, file), { recursive: true })
// The font licence asks for its text beside every copy of the fonts.
for (const font of ['b612', 'b612-mono'])
  await cp(join(root, 'node_modules/@fontsource', font, 'LICENSE'), join(to, 'fonts', `${font}-LICENSE.txt`))
