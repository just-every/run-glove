import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'
import { installation } from './harness.mjs'

const folder = new URL('../fixtures/jobber-report-export/', import.meta.url)
const files = await Promise.all((await readdir(folder)).filter(n => /\.(csv|json)$/.test(n)).map(async name => ({ name, text: await readFile(new URL(name, folder), 'utf8') })))
const stage = (h, selected = files) => h.command('import.stage', { format: 'jobber-clients', files: selected, balanceAsOf: '2026-12-02' })
async function journal(h, type, payload) {
  const commandId = randomUUID()
  for (let attempt = 0; attempt < 10; attempt++) {
    const response = await h.request('/api/glove/commands', { method: 'POST', body: { commandId, type, payload } })
    const body = await response.json()
    if (response.status === 409 && body.error.code === 'IMPORT_INCOMPLETE') continue
    assert.equal(response.status, 200, JSON.stringify(body))
    assert.equal(body.ok, true)
    return body.result
  }
  assert.fail(`${type} did not finish within the retry limit`)
}
const commit = (h, batch) => journal(h, 'import.commit', { batchId: batch.id, version: batch.version, fingerprint: batch.preview.fingerprint })
const collections = ['customers', 'sites', 'jobs', 'visits', 'captures', 'quotes', 'invoices', 'technicians', 'services', 'enquiries']
const snapshot = state => Object.fromEntries(collections.map(kind => [kind, state[kind]]))

test('Jobber dashboard CSVs reconcile source rows, preserve state and repeat without business effects', async t => {
  const h = await installation()
  t.after(() => h.close())
  await h.command('business.save', { name: 'Ember Mechanical', timezone: 'America/Chicago' })
  const before = await h.state(), sent = h.outbound.attempts
  const batch = await stage(h)
  const p = batch.preview
  assert.deepEqual(snapshot(await h.state()), snapshot(before))
  const counts = Object.fromEntries(Object.entries(p.byKind).map(([kind, n]) => [kind, [n.input, n.mapped, n.rejected, n.unused ?? 0]]))
  assert.deepEqual(counts, {
    client: [48, 48, 0, 0], property: [52, 52, 0, 0], row: [2, 0, 1, 1],
    'job-report': [38, 36, 2, 0], quotes: [22, 21, 1, 0], visits: [46, 44, 2, 0],
    invoices: [25, 23, 2, 0], requests: [8, 0, 8, 0], 'products-services': [15, 15, 0, 0], users: [7, 7, 0, 0],
  })
  assert.ok(p.records.find(r => r.sourceId === '63100001').reasons.some(reason => reason.includes('CFT[Attachment link]')))
  assert.match(p.rejections.find(r => r.sourceId === '5299').reason, /more than one/)
  assert.match(p.rejections.find(r => r.sourceId === '4999').reason, /No exported client/)
  assert.match(p.rejections.find(r => r.sourceId === '6199').reason, /belong to the same/)
  assert.ok(p.rejections.every(r => r.location.artifact && r.location.row && r.reason))

  const applied = await commit(h, batch)
  const state = await h.state()
  const expected = { customers: 48, sites: 52, jobs: 36, visits: 0, captures: 44, quotes: 21, invoices: 23, technicians: 7, services: 15, enquiries: 0 }
  for (const [kind, count] of Object.entries(expected)) assert.equal(state[kind].length, count, kind)
  for (const row of p.records) for (const dest of row.destinations) {
    assert.ok(state[dest.kind].some(x => x.id === dest.id), `${row.sourceKind} ${row.sourceId} → ${dest.kind}`)
  }
  const client = state.customers.find(c => c.source.id === '63100001')
  assert.deepEqual([client.name, client.contact, client.email, client.phone, client.billingAddress, client.archived], [
    'Café «Écluse», LLC', 'Zoë Márquez', 'client-01@ember-mechanical.example.com', '608-555-0101', 'PO Box 450, Madison, WI, 53701, United States', false,
  ])
  assert.deepEqual(client.contacts.map(c => [c.email, c.phone]), [['office@ember-mechanical.example.com', ''], ['', '608-555-0198']])
  const properties = state.sites.filter(s => s.customerId === client.id)
  assert.deepEqual(properties.map(s => [s.source.childId, s.address]).sort(), [
    ['72100010', '19 Rue Érable, Madison, WI, 53703, United States'], ['72100011', '201 Flue Lane, Madison, WI, 53703, United States'],
  ])
  assert.equal(state.customers.find(c => c.source.id === '63100003').archived, true)
  const job = state.jobs.find(j => j.number === 'JB-4101')
  assert.deepEqual([job.title, job.status, job.customerId, job.siteId, job.sourcePriceUnavailable], ['Rénovation du brûleur — «Est»', 'archived', client.id, properties.find(p => p.source.childId === '72100010').id, true])
  assert.equal(state.jobs.find(j => j.number === 'JB-4132').importedRecurrence.active, false)
  const visits = state.captures.filter(v => v.jobId === job.id)
  assert.equal(visits.length, 2)
  for (const v of visits) assert.deepEqual([v.title, v.sourceDate, v.sourceDuration, v.sourceAssigneeNames, v.sourceComplete, v.visitId], ['Vérification sur place', '2026-11-01', '1.5', 'Ana Vázquez, Jae Park', true, null])
  const quote = state.quotes.find(q => q.number === 'JB-Q-5201')
  assert.deepEqual([quote.title, quote.importedStatus, quote.importedReadOnly, quote.sourceCreatedAt, quote.revisions[0].totals, quote.acceptance, quote.sent], [
    'Remplacement – étage 2', 'Awaiting response', true, '2026-10-19', { subtotal: '1250.00', gst: null, total: '1340.63', currency: 'USD' }, null, [],
  ])
  const invoice = state.invoices.find(i => i.number === 'JB-I-6101')
  assert.deepEqual([invoice.importedSubject, invoice.importedStatus, invoice.jobId, invoice.revisions[0].totals, invoice.dates.issuedOn, invoice.dates.dueOn, invoice.openingBalance.amount, invoice.openingBalance.asOf],
    ['Entretien – acompte reçu', 'Awaiting payment', job.id, { subtotal: '200.00', gst: '16.50', total: '216.50', currency: 'USD' }, '2026-10-21', '2026-11-20', '76.50', '2026-12-02'])
  const products = state.services
  const part = products.find(s => s.name === 'Échangeur de chaleur')
  assert.deepEqual([part.unitPrice, part.unitCost, part.tax, part.kind, part.archived], ['1250.00', '470.50', 'TAXABLE', 'material', false])
  assert.ok(part.description.length > 1200 && part.description.includes('\n'))
  assert.equal(products.find(s => s.name === 'Ember SKU 15').archived, true)
  assert.equal(state.technicians.filter(t => t.active).length, 6)
  const tech = state.technicians.find(t => t.source.id === 'fixture-jobber-user-1')
  assert.deepEqual([tech.name, tech.email, tech.phone, tech.importedStatus], ['Ana Vázquez', 'tech-1@ember-mechanical.example.com', '608-555-0151', 'ACTIVE'])
  assert.ok(state.technicians.every(t => t.operatorId === null))
  assert.deepEqual(state.operators, before.operators)
  assert.equal(h.outbound.attempts, sent)
  const clientFile = batch.fileSummary.find(f => f.name === 'Client Export.csv')
  const original = `/api/glove/imports/${applied.id}/files/${clientFile.sha256}`
  assert.equal(await (await h.request(original)).text(), files.find(f => f.name === clientFile.name).text)
  assert.notEqual((await h.request(original, { as: '' })).status, 200)
  assert.notEqual((await h.request('/api/glove/state', { as: '' })).status, 200)

  const again = await stage(h)
  assert.ok(again.preview.records.filter(r => r.destinations.length).every(r => r.status === 'already-moved-in'))
  assert.equal(again.id, applied.id)
  assert.equal(again.replayed, true)
  assert.equal((await commit(h, again)).replayed, true)
  assert.deepEqual((await h.state()).imports, state.imports)
  assert.deepEqual(snapshot(await h.state()), snapshot(state))
  assert.equal(h.outbound.attempts, sent)
  await journal(h, 'import.undo', { batchId: applied.id, version: applied.version, reason: 'Reverse the rehearsal' })
  assert.deepEqual(snapshot(await h.state()), snapshot(before))
  assert.equal(h.outbound.attempts, sent)
})

test('Jobber refuses a report row when the available job number has conflicting definitions', async t => {
  const h = await installation()
  t.after(() => h.close())
  await h.command('business.save', { name: 'Report conflict', timezone: 'America/Chicago' })
  const selected = files.filter(f => ['Client Export.csv', 'one-off-jobs.csv', 'visits.csv'].includes(f.name))
    .map(f => f.name === 'one-off-jobs.csv' ? { ...f, text: f.text.replace('Service call 3,', 'Different source job,') } : f)
  const batch = await stage(h, selected)
  const collisions = batch.preview.rejections.filter(r => r.kind === 'job-report' && /conflicting report rows/.test(r.reason))
  assert.equal(collisions.length, 2)
  assert.ok(batch.preview.rejections.some(r => r.kind === 'visits' && /job could not be carried/.test(r.reason)))
  await commit(h, batch)
  assert.ok(!(await h.state()).jobs.some(j => j.number === 'JB-4103'))
})
