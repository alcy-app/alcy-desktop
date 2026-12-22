// Run with `node apps/desktop/scripts/release-media/capture.mjs [scene…] [--only=pt-BR-dark]` after changing a
// highlighted screen.
// Opens the real interface over a fictional workspace (`demo-backend.js`) in the installed Firefox and writes the
// images the release notes show, in every theme and language. Uses Pillow to encode; it never contacts the network.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, preview } from 'vite'
import { installDemoBackend } from './demo-backend.js'
import { launchFirefox } from './firefox.mjs'
import { SCENES } from './scenes.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../..')
const output = join(root, 'src/features/updates/release-media')
const cache = join(root, 'dist-ssr/release-media')
const viewport = { width: 1120, height: 700, scale: 1.4 }
const { version: appVersion } = JSON.parse(readFileSync(join(root, '../../src-tauri/tauri.conf.json'), 'utf8'))

const only = process.argv.find((argument) => argument.startsWith('--only='))?.slice('--only='.length)
const variants = ['en', 'pt-BR'].flatMap((language) => ['light', 'dark'].map((theme) => ({ language, theme })))
  .filter(({ language, theme }) => !only || only === `${language}-${theme}`)
const wanted = process.argv.slice(2).filter((argument) => !argument.startsWith('--'))
const unknown = wanted.filter((name) => !SCENES[name])
if (unknown.length > 0) throw new Error(`unknown scene: ${unknown.join(', ')} (available: ${Object.keys(SCENES).join(', ')})`)
const names = wanted.length > 0 ? wanted : Object.keys(SCENES)

mkdirSync(output, { recursive: true })
rmSync(join(cache, 'frames'), { recursive: true, force: true })
mkdirSync(join(cache, 'frames'), { recursive: true })

async function capture(name, { language, theme }) {
  const id = `${name}-${language}-${theme}`
  const page = await firefox.openPage({ url: server.resolvedUrls.local[0], ...viewport, preload: installDemoBackend.toString(), argument: { language, theme, appVersion } })
  try {
    await page.waitFor('.rw-endpoint-bar')
    await page.evaluate('document.fonts.ready.then(() => null)')
    const animation = await SCENES[name](page, language)
    const frames = animation?.frames ?? [{ image: await page.screenshot(), ms: 0 }]
    const paths = frames.map(({ image }, index) => {
      const path = join(cache, 'frames', `${id}-${index}.png`)
      writeFileSync(path, image)
      return path
    })
    jobs.push({ output: join(output, `${id}.webp`), frames: [paths[animation?.poster ?? 0]], durations: [0] })
    if (animation) jobs.push({ output: join(output, `${id}.animated.webp`), frames: paths, durations: frames.map(({ ms }) => ms) })
  } catch (error) {
    writeFileSync(join(cache, `failed-${id}.png`), await page.screenshot())
    throw new Error(`${id} failed; see dist-ssr/release-media/failed-${id}.png`, { cause: error })
  } finally {
    await page.close()
  }
}

// The bundled app opens in a fraction of the time the development server takes, once per capture.
const site = join(cache, 'site')
await build({ root, configFile: join(root, 'vite.config.ts'), logLevel: 'error', build: { outDir: site, emptyOutDir: true, reportCompressedSize: false } })
const server = await preview({ root, configFile: false, logLevel: 'error', build: { outDir: site }, preview: { port: 0, host: '127.0.0.1' } })
let firefox
const jobs = []
try {
  firefox = await launchFirefox(cache)
  // Variants do not share anything, so each scene captures all of them at once.
  for (const name of names) await Promise.all(variants.map((variant) => capture(name, variant)))
} finally {
  await firefox?.close()
  await server.close()
}

const encode = spawnSync('python3', [join(here, 'encode.py')], { input: JSON.stringify(jobs), encoding: 'utf8' })
if (encode.status !== 0) throw new Error(encode.stderr)
console.log(`Wrote ${jobs.length} images to ${output}\n${encode.stdout}`)
