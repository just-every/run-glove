// Real setup and dev in a fresh owned copy of this checkout, then the
// desk and technician journeys at 1440 and 390 px in headless Chromium.
import { cp, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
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
async function runInstallation(selection, name, answers) {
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
    let owner = ['--owner-email', ['owner', 'example.test'].join('@')]
    if (answers) {
      const path = '.seed/atlas-answers.json'
      await mkdir(join(root, '.seed'), { recursive: true })
      await writeFile(join(root, path), await readFile(join(root, answers)), { mode: 0o600 })
      owner = ['--answers', path]
    }
    runtime = await devInstallation(
      port => command(join(root, 'node_modules/.bin/rer'), ['setup', ...owner, '--non-interactive', '--port', String(port)], root),
      port => startDev(root, port),
    )
    const output = await command(join(workspace, 'node_modules/.bin/playwright'), ['test', '--config', join(workspace, 'tests/browser/playwright.config.ts'), '--workers=1', ...selection], workspace, { GLOVE_BASE_URL: runtime.origin, GLOVE_OPEN: runtime.entry, GLOVE_SITE_ROOT: join(parent, 'site'), GLOVE_SCREENSHOTS: screenshots, GLOVE_PRODUCT_HEAD: sourceHead, GLOVE_BROWSER_OUTPUT: join(evidence, 'results', name) })
    console.log(redact(output))
    console.log(`Real install, setup and dev journeys passed at 1440 and 390. Screenshots: ${screenshots}`)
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

// The fresh owner, Atlas and equipment history each need their own installation. Keep the
// remaining journey files in their existing shared installation and order.
const selection = process.argv.slice(2)
const files = selection.filter(arg => arg.endsWith('.spec.ts'))
const options = selection.filter(arg => !arg.endsWith('.spec.ts'))
const fresh = /(?:^|\/)fresh-install\.spec\.ts$/
const atlas = /(?:^|\/)atlas-robotics\.spec\.ts$/
const equipment = /(?:^|\/)equipment-history\.spec\.ts$/
try {
  if (!files.length || files.some(file => fresh.test(file))) {
    await runInstallation([...options, 'tests/browser/fresh-install.spec.ts'], 'fresh-install')
  }
  if (!files.length || files.some(file => atlas.test(file))) {
    await runInstallation([...options, 'tests/browser/atlas-robotics.spec.ts'], 'atlas-robotics', 'examples/atlas-robotics/setup.answers.json')
  }
  if (!files.length || files.some(file => equipment.test(file))) {
    await runInstallation([...options, 'tests/browser/equipment-history.spec.ts'], 'equipment-history')
  }
  const selectedFiles = files.length ? files :
    (await readdir(join(workspace, 'tests/browser'))).filter(file => file.endsWith('.spec.ts')).sort().map(file => `tests/browser/${file}`)
  const journeys = selectedFiles.filter(file => !fresh.test(file) && !atlas.test(file) && !equipment.test(file))
  if (journeys.length) await runInstallation([...options, ...journeys], 'journeys')
} catch (error) { console.error(redact(error.message)); process.exitCode = 1 }
