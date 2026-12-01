// Real setup and dev in a fresh owned copy of this checkout, then the
// desk and technician journeys at 1440 and 390 px in headless Chromium.
import { cp, mkdtemp, mkdir, readdir, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { devInstallation } from '../dev-installation.mjs'
import { freshCopy, command, startDev, stopDev, redact } from './runtime.mjs'

const workspace = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const sourceHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: workspace, encoding: 'utf8' }).trim()
const evidence = resolve(process.env.GLOVE_BROWSER_OUTPUT || join(tmpdir(), 'glove-browser-evidence'))
const screenshots = resolve(process.env.GLOVE_SCREENSHOTS || join(evidence, 'screenshots'))
if ([evidence, screenshots].some(path => path === workspace || path.startsWith(workspace + '/'))) throw new Error('Browser evidence must be outside the product checkout.')
await mkdir(evidence, { recursive: true })
await mkdir(screenshots, { recursive: true })
async function runInstallation(selection, name) {
  const parent = await mkdtemp(join(process.env.GLOVE_WORK_DIR || tmpdir(), 'glove-browser-'))
  const root = join(parent, 'installation')
  let runtime, failure, prepared = false, stopped = true
  try {
    await freshCopy(workspace, root)
    prepared = true
    // Build public docs before the test installation has private owner settings.
    // Keep this output outside dist, which application setup rebuilds.
    await command(join(root, 'node_modules/.bin/rer'), ['build', '--site'], root)
    await cp(join(root, 'dist/site'), join(parent, 'site'), { recursive: true })
    runtime = await devInstallation(
      port => command(join(root, 'node_modules/.bin/rer'), ['setup', '--owner-email', ['owner', 'glove-browser.test'].join('@'), '--non-interactive', '--port', String(port)], root),
      port => startDev(root, port),
    )
    const output = await command(join(workspace, 'node_modules/.bin/playwright'), ['test', '--config', join(workspace, 'tests/browser/playwright.config.ts'), '--workers=1', ...selection], workspace, { GLOVE_BASE_URL: runtime.origin, GLOVE_OPEN: runtime.entry, GLOVE_SITE_ROOT: join(parent, 'site'), GLOVE_SCREENSHOTS: screenshots, GLOVE_PRODUCT_HEAD: sourceHead, GLOVE_BROWSER_OUTPUT: join(evidence, 'results', name) })
    console.log(redact(output))
    console.log(`Real install, setup and dev journeys passed. Evidence: ${join(evidence, 'results', name)}`)
  } catch (error) {
    failure = error
    // The dev runtime's own output names a reload, restart or server error behind a stalled journey.
    if (runtime) console.error(`Dev runtime output (last 6000 characters):\n${redact(runtime.output()).slice(-6000)}`)
  } finally {
    try { if (prepared) await stopDev(root, runtime) } catch (error) { stopped = false; failure ||= error }
    if (stopped) await rm(parent, { recursive: true, force: true })
    else console.error(`Owned installation retained for stop recovery: ${root}`)
  }
  if (failure) throw failure
}

// These journeys each require a fresh owner and an unset business currency.
const isolated = [
  { file: 'fresh-install.spec.ts', name: 'fresh-install' },
  { file: 'harbour-and-vine.spec.ts', name: 'harbour-and-vine' },
]
const selection = process.argv.slice(2)
const requested = selection.filter(arg => arg.endsWith('.spec.ts'))
const files = requested.length ? requested : (await readdir(join(workspace, 'tests/browser')))
  .filter(file => file.endsWith('.spec.ts')).sort().map(file => `tests/browser/${file}`)
const isFile = (arg, file) => arg === file || arg.endsWith('/' + file)
const isIsolated = arg => isolated.some(({ file }) => isFile(arg, file))
try {
  const options = selection.filter(arg => !arg.endsWith('.spec.ts'))
  for (const { file, name } of isolated) {
    if (files.some(arg => isFile(arg, file))) await runInstallation([...options, `tests/browser/${file}`], name)
  }
  const journeys = files.filter(arg => !isIsolated(arg))
  if (journeys.length) await runInstallation([...options, ...journeys], 'journeys')
} catch (error) { console.error(redact(error.message)); process.exitCode = 1 }
