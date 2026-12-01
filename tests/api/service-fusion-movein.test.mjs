import { scenario } from '../fixtures/scenario.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { writeTable } from 'xlvane'
import { business, installation } from './harness.mjs'

const name = 'Customer List.xlsx'
const bytes = await readFile(new URL('../fixtures/service-fusion-movein/Customer%20List.xlsx', import.meta.url))
const file = { name, base64: bytes.toString('base64') }
const input = { format: 'servicefusion', files: [file] }
const stage = h => h.command('import.stage', input)
const commit = (h, batch) => h.command('import.commit', { batchId: batch.id, version: batch.version, fingerprint: batch.preview.fingerprint })
const undo = (h, batch) => h.command('import.undo', { batchId: batch.id, version: batch.version, reason: 'Reviewed workbook again' })
const imported = state => state.customers.filter(customer => customer.source?.system === 'Service Fusion')
const workbook = rows => ({ format: 'servicefusion', files: [{ name, base64: Buffer.from(writeTable(rows)).toString('base64') }] })

test('Service Fusion Customer List workbook previews, commits, reuses source identities and undoes', async t => {
  await scenario(t, 'Service Fusion Customer List workbook previews, commits, reuses source identities and undoes', reviewAndUndoWorkbook)
  await scenario(t, 'Service Fusion previews source changes and native edits while new rows can still commit', reviewChangedCustomers)
  await scenario(t, 'Service Fusion erasure withdraws shared bytes and affected staged previews while peer records remain', eraseSharedWorkbook)
})

async function reviewAndUndoWorkbook(t) {
  const h = await installation()
  t.after(() => h.close())
  const b = await business(h)
  const before = await h.state()
  await b.office.run('import.stage', input, { error: 'FORBIDDEN' })
  await h.command('import.stage', { ...input, files: [{ ...file, base64: 'YWJj' }] }, { error: 'IMPORT_PARSE' })
  await h.command('import.stage', { ...input, files: [{ name, text: 'Customer Name,Email' }] }, { error: 'IMPORT_FILES' })

  const staged = await stage(h)
  assert.equal(staged.system, 'Service Fusion')
  assert.equal(staged.preview.counts.input, 17)
  const destinations = staged.preview.records.flatMap(record => record.destinations)
  assert.equal(destinations.filter(destination => destination.kind === 'customers').length, 12)
  assert.equal(destinations.filter(destination => destination.kind === 'sites').length, 7)
  assert.deepEqual(staged.preview.rejections.map(({ location }) => location.row), [14, 16, 17, 18, 19])
  for (const [index, reason] of [/Repeats row 2/, /Customer Name/, /conflicting details/i, /conflicting details/i, /Is Active/].entries()) {
    assert.match(staged.preview.rejections[index].reason, reason)
  }
  assert.ok(staged.preview.unmappedFields.customers.includes('Date Created'))
  assert.ok(staged.preview.unmappedFields.customers.includes('Access Notes'))
  assert.deepEqual((await h.state()).customers, before.customers)
  assert.deepEqual((await h.state()).sites, before.sites)

  const batch = await commit(h, staged)
  const state = await h.state()
  const customers = imported(state)
  const atelier = customers.find(c => c.name === 'Atelier "Nord", LLC')
  const peer = customers.find(c => c.name === 'Belltower Storage')
  assert.notEqual(atelier.source.id, peer.source.id, 'a shared account number does not merge customers')
  assert.deepEqual([atelier.contact, atelier.email, atelier.phone, atelier.billingAddress], ['Zoë Muñoz', 'zoe@example.test', '+1 (617) 555-0114', ''])
  assert.deepEqual(state.sites.filter(s => s.customerId === atelier.id).map(s => [s.address, s.zip]), [['19 Tremont St, Suite 2, Rear, Boston, MA 02108', '02108']])
  assert.deepEqual(state.sites.filter(s => s.customerId === peer.id).map(s => [s.address, s.zip]), [['8 Reserve Rd, Boston, MA 02110-3204', '02110']])
  const canadian = state.sites.find(s => s.customerId === customers.find(c => c.name === 'École du Canal').id)
  assert.deepEqual([canadian.address, canadian.zip], ['300 rue du Canal, Montréal, QC H3J 1N4', ''])
  assert.equal(customers.find(c => c.name === 'Domingo Álvarez').archived, true)
  assert.equal(customers.find(c => c.name === 'Grace Ito').archived, false)
  assert.ok(!state.sites.some(s => s.customerId === customers.find(c => c.name === 'Grace Ito').id))
  assert.ok(customers.some(c => c.name === '伊藤工房'))
  assert.deepEqual(state.jobs, before.jobs)

  const digest = createHash('sha256').update(bytes).digest('hex')
  assert.deepEqual(batch.fileSummary, [{ name, sha256: digest, size: bytes.length }])
  const original = `/api/glove/imports/${batch.id}/files/${digest}`
  const download = await h.request(original)
  assert.equal(download.status, 200)
  assert.match(download.headers.get('content-disposition'), /\.xlsx"/)
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes)
  assert.equal((await h.request(original, { as: b.office.cookie })).status, 403)

  const customerExport = JSON.parse((await h.command('privacy.export', { customerId: atelier.id, version: atelier.version })).download)
  const projection = customerExport.importOriginals.find(f => f.sourceSha256 === digest)
  assert.equal(projection.projection, true)
  assert.equal(projection.name, 'Customer List.json')
  const projected = JSON.parse(Buffer.from(projection.bytes, 'base64').toString())
  assert.ok(projected.length > 0 && projected.every(row => row['Customer Name'] === atelier.name))
  assert.equal(projected[0]['Account Number'], '00027')
  assert.equal(projected[0]['Date Created'], '2024-04-08T09:15:00.000Z')
  assert.equal(projected[0]['Access Notes'], 'Ring "atelier"\nSide door')
  assert.doesNotMatch(JSON.stringify(customerExport.importCustody), /Belltower|belltower@example/)

  const repeat = await stage(h)
  assert.ok(repeat.preview.records.filter(r => r.destinations.length).every(r => r.alreadyMovedIn))
  await commit(h, repeat)
  assert.deepEqual((await h.state()).customers, state.customers)
  assert.deepEqual((await h.state()).sites, state.sites)

  const other = await installation()
  t.after(() => other.close())
  await business(other)
  assert.deepEqual(imported(await other.state()), [], 'another company sees no imported customers')
  assert.equal((await other.request(original)).status, 404)
  const otherPreview = await stage(other)
  assert.equal(otherPreview.preview.alreadyMovedIn, 0, 'source replay is isolated by installation')
  await commit(other, otherPreview)

  await undo(h, batch)
  assert.deepEqual((await h.state()).customers, before.customers)
  assert.deepEqual((await h.state()).sites, before.sites)
  assert.deepEqual(imported(await other.state()), customers)
}

async function reviewChangedCustomers(t) {
  const h = await installation()
  t.after(() => h.close())
  await business(h)
  const row = (name, account, email) => ({ 'Customer Name': name, 'Account Number': account, 'Primary Contact Email 1': email })
  const source = row('Original Source', '01', 'original@example.test')
  const native = row('Original Native', '02', 'native@example.test')
  const stale = await h.command('import.stage', workbook([{ ...source, 'Primary Contact Email 1': 'changed@example.test' }]))
  const first = await commit(h, await h.command('import.stage', workbook([source, native])))
  await h.command('import.commit', { batchId: stale.id, version: stale.version, fingerprint: stale.preview.fingerprint }, { error: 'IMPORT_STALE' })
  const saved = imported(await h.state()).find(c => c.name === 'Original Native')
  await h.command('customer.save', { ...saved, email: 'edited@example.test' })

  const next = await h.command('import.stage', workbook([
    { ...source, 'Primary Contact Email 1': 'changed@example.test' },
    native,
    row('New Customer', '03', 'new@example.test'),
  ]))
  assert.deepEqual(next.preview.records.map(r => [r.sourceName, r.status, r.location.row]), [
    ['Original Source', 'rejected', 2], ['Original Native', 'rejected', 3], ['New Customer', 'mapped', 4],
  ])
  assert.match(next.preview.rejections[0].reason, /earlier move-in/)
  assert.match(next.preview.rejections[1].reason, /changed in Glove/)
  const second = await commit(h, next)
  const emails = Object.fromEntries(imported(await h.state()).map(c => [c.name, c.email]))
  assert.deepEqual(emails, { 'Original Source': 'original@example.test', 'Original Native': 'edited@example.test', 'New Customer': 'new@example.test' })
  await undo(h, second)
  assert.ok(!imported(await h.state()).some(c => c.name === 'New Customer'))
  await h.command('import.undo', { batchId: first.id, version: first.version, reason: 'Preserve native edit' }, { error: 'NATIVE_EDIT_CONFLICT' })
}

async function eraseSharedWorkbook(t) {
  const h = await installation()
  t.after(() => h.close())
  await business(h)
  const batch = await commit(h, await stage(h))
  const commandId = 'staged-erasure-source'
  const pending = workbook([
    { 'Customer Name': 'Different spelling', 'Account Number': '00027', 'Primary Contact Email 1': 'zoe@example.test', 'Is Active': 'Undecided' },
  ])
  const staged = await h.command('import.stage', pending, { commandId })
  assert.equal(staged.preview.rejections.length, 1)
  assert.deepEqual(staged.preview.possibleDuplicates, [])
  const before = await h.state()
  const subject = imported(before).find(c => c.email === 'zoe@example.test')
  const peer = imported(before).find(c => c.name === 'Belltower Storage')
  const request = { customerId: subject.id, version: subject.version }
  const preview = await h.command('privacy.preview', request)
  assert.deepEqual(preview.stagedWorkbooks, [{ batchId: staged.id, name }])
  assert.ok(preview.sharedOriginals.some(original => original.sha256 === batch.fileSummary[0].sha256 && original.peerIds.includes(peer.id)))
  await h.command('privacy.erase', { ...request, fingerprint: preview.fingerprint, confirm: 'ERASE' })

  const after = await h.state()
  assert.equal(after.customers.find(c => c.id === subject.id).name, 'Erased customer')
  assert.deepEqual(after.customers.find(c => c.id === peer.id), peer)
  const stagedRecord = await h.db.prepare("SELECT data FROM glove_records WHERE kind='imports' AND id=?").bind(staged.id).first('data')
  assert.equal(JSON.parse(stagedRecord).status, 'privacy-withdrawn')
  assert.equal(JSON.parse(stagedRecord).files, undefined)
  await h.command('import.stage', pending, { commandId, error: 'ERASED' })
  assert.equal((await h.request(`/api/glove/imports/${batch.id}/files/${batch.fileSummary[0].sha256}`)).status, 404)
}
