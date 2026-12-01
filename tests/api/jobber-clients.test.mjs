import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { business, installation } from './harness.mjs'

const name = 'Client Export.csv'
const text = '\uFEFF' + (await readFile(`tests/fixtures/jobber-client-export/${name}`, 'utf8')).replaceAll('\n', '\r\n')
const stage = (h, files = [{ name, text }], opts) => h.command('import.stage', { format: 'jobber-clients', files }, opts)
const commit = (h, preview, opts) => h.command('import.commit', { batchId: preview.id, version: preview.version, fingerprint: preview.preview.fingerprint }, opts)

test('Jobber Export Clients previews customers and properties, journals exact bytes, repeats safely and supports undo', async t => {
  const h = await installation(); t.after(() => h.close())
  const { office } = await business(h)
  const before = await h.state()
  await stage(h, undefined, { as: office.cookie, error: 'FORBIDDEN' })
  await stage(h, [{ name, text: 'First Name,Last Name\nAna,Diaz' }], { error: 'IMPORT_PARSE' })
  await stage(h, [{ name, text: 'J_ID,Name\n1,"Unclosed' }], { error: 'IMPORT_PARSE' })

  const p = await stage(h)
  assert.equal(p.preview.byKind.client.mapped, 12)
  assert.equal(p.preview.byKind.property.mapped, 12)
  assert.deepEqual(p.preview.rejections.map(r => r.location.row), [15, 16, 17, 18, 19])
  assert.deepEqual(p.preview.rejections.map(r => r.location.artifact), Array(5).fill(name))
  for (const [index, pattern] of [/already appear/, /details differ/, /J_ID/, /name/i, /Expected 22 cells/].entries()) {
    assert.match(p.preview.rejections[index].reason, pattern)
  }
  assert.ok(p.preview.diagnostics.some(d => d.code === 'UNMAPPED_COLUMNS' && d.message.includes('Last service date')))
  assert.deepEqual((await h.state()).customers, before.customers, 'preview does not create customers')
  assert.deepEqual((await h.state()).sites, before.sites, 'preview does not create properties')
  await commit(h, { ...p, preview: { fingerprint: 'different-plan' } }, { error: 'IMPORT_REVIEW' })
  const batch = await commit(h, p)
  const after = await h.state()
  const client = after.customers.find(c => c.source?.id === '8401001')
  assert.deepEqual([client.name, client.kind, client.contact, client.email, client.phone, client.billingAddress], [
    'Café "Pilot", LLC', 'business', 'Zoë Márquez', 'zoe@example.test', '608-555-0101', 'PO Box 650, Madison, WI, 53701, United States',
  ])
  assert.deepEqual(client.contacts.map(c => [c.email, c.phone]), [['books@example.test', ''], ['', '608-555-0102']])
  const properties = after.sites.filter(s => s.customerId === client.id)
  assert.deepEqual(properties.map(s => s.address).sort(), [
    '19 Market St, Suite "B", rear, Madison, WI, 53703, United States', '42 River Rd, Warehouse, Madison, WI, 53703, United States',
  ])
  assert.ok(properties.every(s => s.zip === '53703'))
  const peer = after.customers.find(c => c.source?.id === '8401012')
  assert.notEqual(peer.id, client.id, 'matching names and contacts never join distinct J_IDs')
  assert.deepEqual(after.sites.filter(s => s.customerId === peer.id).map(s => s.address), ['98 Private Way, Madison, WI, 53703, United States'])
  assert.equal(after.customers.find(c => c.source?.id === '8401004').archived, true)
  assert.equal(after.sites.some(s => s.source?.id === '8401003'), false)

  const original = `/api/glove/imports/${batch.id}/files/${p.fileSummary[0].sha256}`
  assert.equal((await h.request(original, { as: office.cookie })).status, 403)
  assert.deepEqual(Buffer.from(await (await h.request(original)).arrayBuffer()), Buffer.from(text))
  const data = JSON.parse((await h.command('privacy.export', { customerId: client.id, version: client.version })).download)
  assert.equal(data.importOriginals.length, 1)
  assert.equal(data.importOriginals[0].projection, true)
  const personalCsv = Buffer.from(data.importOriginals[0].bytes, 'base64').toString()
  assert.match(personalCsv, /10\/23\/2026/)
  assert.doesNotMatch(personalCsv, /8401012|Peer-only marker|98 Private Way|renee@example\.test/)
  assert.doesNotMatch(JSON.stringify(data.importCustody), /8401012|Peer-only marker/)

  const repeat = await stage(h)
  assert.equal(repeat.preview.alreadyMovedIn, p.preview.counts.input)
  assert.equal(repeat.preview.rejections.length, 5)
  await commit(h, repeat)
  const repeated = await h.state()
  assert.deepEqual(repeated.customers, after.customers)
  assert.deepEqual(repeated.sites, after.sites)
  await h.command('import.undo', { batchId: batch.id, version: batch.version, reason: 'Undo customer migration test' })
  assert.deepEqual((await h.state()).customers, before.customers)
  assert.deepEqual((await h.state()).sites, before.sites)
})

test('Jobber client claims and original files are isolated to each Glove company', async t => {
  const [first, second] = await Promise.all([installation(), installation()])
  t.after(() => Promise.all([first.close(), second.close()]))
  await first.command('business.save', { name: 'First Heating', timezone: 'America/Chicago' })
  await second.command('business.save', { name: 'Second Mechanical', timezone: 'America/Chicago' })
  const firstFile = { name, text: 'J_ID,Name,Street\n8401001,First Customer,10 First St\n' }
  const secondFile = { name, text: 'J_ID,Name,Street\n8401001,Second Customer,20 Second St\n' }
  const a = await stage(first, [firstFile])
  await commit(first, a)
  await commit(second, a, { error: 'NOT_FOUND' })
  assert.deepEqual((await second.state()).customers, [])
  const b = await stage(second, [secondFile])
  assert.equal(b.preview.alreadyMovedIn, 0)
  await commit(second, b)
  assert.deepEqual((await first.state()).customers.map(c => c.name), ['First Customer'])
  assert.deepEqual((await second.state()).customers.map(c => c.name), ['Second Customer'])
  assert.deepEqual((await first.state()).sites.map(s => s.address), ['10 First St'])
  assert.deepEqual((await second.state()).sites.map(s => s.address), ['20 Second St'])
  assert.equal((await second.request(`/api/glove/imports/${a.id}/files/${a.fileSummary[0].sha256}`)).status, 404)

  const later = await stage(first, [{ name: 'Client Export 2.csv', text: 'J_ID,Name,Street\n8401001,First Customer,11500 Side St\n' }])
  assert.equal(later.preview.alreadyMovedIn, 1, 'the existing client is reused when another file brings a new property')
  await commit(first, later)
  const updated = await first.state()
  assert.equal(updated.customers.length, 1)
  assert.ok(updated.sites.every(s => s.customerId === updated.customers[0].id))
  assert.equal(updated.sites.find(s => s.address === '11500 Side St').zip, '')
  assert.deepEqual((await second.state()).sites.map(s => s.address), ['20 Second St'])
})
