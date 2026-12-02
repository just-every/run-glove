import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { adapter } from '../../scripts/installer/local.mjs'

test('setup applies the configured accent to the served theme with readable labels', async t => {
  const root = await mkdtemp(join(tmpdir(), 'glove-branding-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const directory of ['src', 'public']) await mkdir(join(root, directory))
  for (const file of ['src/branding.json', 'public/rer-theme.css']) await cp(file, join(root, file))
  const setup = input => adapter.hooks.prepare({ root, input, store: { step() {} } })
  const theme = () => readFile(join(root, 'public/rer-theme.css'), 'utf8')
  const original = await theme()
  const defaults = JSON.parse(await readFile(join(root, 'src/branding.json'), 'utf8'))

  await setup({ APP_NAME: 'Example Field Service', PRIMARY_COLOR: '#162E7A' })
  assert.match(await theme(), /--rer-accent: #162E7A;\s+--rer-accent-text: #ffffff;/)
  const branding = JSON.parse(await readFile(join(root, 'src/branding.json'), 'utf8'))
  assert.deepEqual(branding, { name: 'Example Field Service', primaryColor: '#162E7A' })
  await setup({ PRIMARY_COLOR: '#D8ECFF' })
  assert.match(await theme(), /--rer-accent: #D8ECFF;\s+--rer-accent-text: #000000;/)
  await setup({ APP_NAME: defaults.name, PRIMARY_COLOR: defaults.primaryColor })
  assert.equal(await theme(), original)

  const firstRun = JSON.parse(await readFile('src/first-run.json', 'utf8'))
  assert.match(firstRun.opens, /\/book/)
  assert.ok(firstRun.takes.offers.default.length >= 1)
  assert.ok(firstRun.takes.people.default.length >= 1)
  assert.ok(Object.keys(firstRun.takes.hours.default).length >= 1)
  const localScript = await readFile('scripts/installer/local.mjs', 'utf8')
  assert.match(localScript, /excludeTables:[^\]]*'rer_first_run'/)
})
