import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { scenario } from '../fixtures/scenario.mjs'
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

async function reconcileReports(t) {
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
}

async function rejectConflictingJobs(t) {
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
}

const clientExport = { name: 'clients.csv', text: 'J_ID,Name,Email,Street\n1_11,Pat,pat@example.test,1 Pine\n1_12,Pat,pat@example.test,2 Oak\n2_21,Bo,bo@example.test,3 Ash\n' }
const jobExport = { name: 'jobs.csv', text: 'Job #,Client name,Title,Closed date,Service street\n10,Pat,Furnace,,1 Pine\n11,Pat,Ducts,,2 Oak\n20,Bo,Pipes,,3 Ash\n' }
const invoiceHeader = 'Invoice #,Client name,Job #s,Status,Total ($),Balance ($),Tax amount ($),Issued date,Due date,Subject'
async function reviewInstallation(t, currency = 'USD') {
  const h = await installation()
  t.after(() => h.close())
  await h.command('business.save', { name: 'Receipt review', timezone: 'America/Chicago', currency })
  return h
}

async function reviewOpeningBalances(t) {
  const h = await reviewInstallation(t)
  const rows = [
    ['1', 'Bad Debt', '99.00', 'USD'], ['2', 'Paid', '99.00', 'USD'], ['3', 'Draft', '99.00', 'USD'],
    ['4', 'Awaiting payment', '99.00', 'CAD'], ['5', 'Past due', '35.01', 'USD'],
  ]
  const batch = await stage(h, [clientExport, jobExport, { name: 'invoices.csv', text: [
    invoiceHeader + ',Currency', ...rows.map(([n, status, balance, currency]) => [n, 'Pat', '10', status, '100.00', balance, '0.01', '2026-10-01', '2026-11-01', 'Heat', currency].join(',')),
  ].join('\n') }])
  await commit(h, batch)
  const aging = await (await h.request('/api/glove/reports/receivables.json?asOf=2026-12-02')).json()
  assert.deepEqual(aging.customers.flatMap(c => c.invoices.map(i => [i.number, i.balance])), [['JB-I-5', '35.01']])
  assert.deepEqual(batch.preview.rejections.map(r => r.sourceId).sort(), ['1', '2', '3', '4'])
}

async function reviewPriceBookCurrency(t) {
  const h = await reviewInstallation(t, 'AUD')
  const batch = await stage(h, [files.find(f => f.name === 'products-services.csv')])
  await commit(h, batch)
  assert.equal((await h.state()).services.length, 0)
  assert.equal(batch.preview.rejections.length, 15)
}

async function verifyVisitParent(t) {
  const h = await reviewInstallation(t)
  const visits = { name: 'visits.csv', text: 'Job #,Date,Visit title,Visit completed,Client name,Client email,Service street\n10,2026-11-01,Wrong contact,No,,bo@example.test,\n10,2026-11-02,Other site,Yes,Pat,,2 Oak\n10,2026-11-03,Furnace check,Yes,,pat@example.test,1 Pine\n' }
  const batch = await stage(h, [clientExport, jobExport, visits])
  await commit(h, batch)
  assert.deepEqual((await h.state()).captures.map(c => c.title), ['Furnace check'])
  assert.deepEqual(batch.preview.rejections.map(r => r.location.row).sort(), [2, 3])
}

async function verifyInvoiceCustody(t) {
  const h = await reviewInstallation(t)
  const batch = await stage(h, [clientExport, jobExport, { name: 'invoices.csv', text: invoiceHeader + '\n123,Pat,20,Past due,90,90,0,2026-09-01,2026-10-01,Peer account detail\n' }])
  await commit(h, batch)
  assert.equal(batch.preview.rejections.length, 1)
  for (const customer of (await h.state()).customers) {
    const data = JSON.parse((await h.command('privacy.export', { customerId: customer.id, version: customer.version })).download)
    assert.ok(!data.importCustody.flatMap(x => x.records).some(r => r.source.kind === 'invoices'))
    assert.ok(!data.importOriginals.some(f => f.name === 'invoices.csv'))
  }
}

async function verifyRosterPages(t) {
  const h = await reviewInstallation(t)
  const lastPage = { ...files.find(f => f.name === 'users.json'), name: 'users-3.json' }
  await h.command('import.stage', { format: 'jobber-clients', files: [lastPage] }, { error: 'IMPORT_PARSE' })
  assert.equal((await h.state()).imports.length, 0)
}

async function verifyRosterConflicts(t) {
  const h = await reviewInstallation(t)
  const user = { id: '19', name: 'Pat', status: 'ACTIVE' }
  const batch = await stage(h, [{ name: 'users.json', text: JSON.stringify([user, { ...user, status: 'INACTIVE' }]) }])
  await commit(h, batch)
  assert.deepEqual((await h.state()).technicians, [])
  assert.equal(batch.preview.byKind.users.rejected, 2)
}

async function reviewRepeat(t) {
  const h = await reviewInstallation(t)
  const selected = [{ name: 'clients.csv', text: 'J_ID,Name,Street\n1,Pat,\n,Bo,3 Ash\n' }]
  const batch = await stage(h, selected)
  await commit(h, batch)
  const repeat = await stage(h, selected)
  assert.deepEqual(repeat.preview.records.filter(r => !r.destinations.length).map(r => r.status).sort(), ['rejected', 'unused'])
}

async function preventDuplicateBilling(t) {
  const h = await reviewInstallation(t)
  const batch = await stage(h, [clientExport, jobExport, { name: 'invoices.csv', text: invoiceHeader + '\n123,Pat,"10,11",Paid,90,0,0,2026-09-01,2026-10-01,Two properties\n' }])
  await commit(h, batch)
  const job = (await h.state()).jobs.find(j => j.number === 'JB-11')
  const person = await h.person('Field worker', 'technician')
  const tech = await h.command('technician.save', { name: 'Field worker', operatorId: person.id })
  const visit = await h.command('visit.book', { jobId: job.id, technicianId: tech.id, date: '2026-11-30', start: '08:00', end: '09:00' })
  await person.run('visit.arrive', { visitId: visit.id, deviceTime: visit.startAt })
  await person.run('visit.complete', { visitId: visit.id, deviceTime: visit.endAt, summary: 'Completed job', signoff: { absentReason: 'Customer away' } })
  await h.command('invoice.prepare', { jobId: job.id, lines: [{ description: 'Job', quantity: '1', unitPrice: '90.00', tax: 'FREE' }] }, { error: 'DUPLICATE' })
  assert.equal((await h.state()).invoices.length, 1)
}

async function reportSourceFields(t) {
  const h = await reviewInstallation(t)
  const batch = await stage(h, [clientExport, jobExport, { name: 'visits.csv', text: 'Job #,Date,Visit title,Visit completed,Time tracked,Line items\n10,2026-12-01,Filter repair,Yes,01:15,Filter\n' }])
  assert.deepEqual(batch.preview.unmappedFields.visits, ['line items', 'time tracked'])
  await commit(h, batch)
  assert.equal((await h.state()).captures.length, 1)
}

async function reviewOverlappingChunks(t) {
  const h = await reviewInstallation(t)
  const visits = { name: 'visits.csv', text: 'Job #,Date,Visit title,Visit completed\n10,2026-12-01,Filter repair,Yes\n' }
  const first = await stage(h, [clientExport, jobExport, visits])
  await commit(h, first)
  await h.command('import.stage', { format: 'jobber-clients', files: [clientExport, jobExport, { ...visits, name: 'visits-2.csv' }] }, { error: 'IMPORT_SOURCE_CONFLICT' })
  assert.equal((await h.state()).captures.length, 1)
}

async function verifyRosterState(t) {
  const h = await reviewInstallation(t)
  const batch = await stage(h, [{ name: 'users.json', text: JSON.stringify([{ id: '17', name: 'Pat', status: 'INVITED' }]) }])
  await commit(h, batch)
  assert.equal((await h.state()).technicians.length, 0)
  assert.equal(batch.preview.byKind.users.rejected, 1)
}

async function verifyRosterCustody(t) {
  const h = await reviewInstallation(t)
  const staff = { id: '17', name: 'Staff profile', clientId: '1' }
  const batch = await stage(h, [clientExport, { name: 'users.json', text: JSON.stringify([staff]) }])
  await commit(h, batch)
  const customer = (await h.state()).customers.find(c => c.source.id === '1')
  const data = JSON.parse((await h.command('privacy.export', { customerId: customer.id, version: customer.version })).download)
  assert.ok(!data.importCustody.flatMap(x => x.records).some(r => r.source.kind === 'users'))
  assert.ok(!data.importOriginals.some(f => f.name === 'users.json'))
}

async function reviewChangedSnapshot(t) {
  const h = await reviewInstallation(t)
  const visits = { name: 'visits.csv', text: 'Job #,Date,Visit title,Visit completed\n10,2026-12-01,Filter repair,No\n' }
  const batch = await stage(h, [clientExport, jobExport, visits])
  await commit(h, batch)
  const updated = { ...visits, text: visits.text.replace('repair,No', 'repair,Yes') }
  await h.command('import.stage', { format: 'jobber-clients', files: [clientExport, jobExport, updated] }, { error: 'IMPORT_SOURCE_CONFLICT' })
  assert.deepEqual((await h.state()).captures.map(c => c.sourceComplete), [false])
}

export async function reviewJobberReports(t) {
  await scenario(t, 'Jobber dashboard CSVs reconcile source rows, preserve state and repeat without business effects', reconcileReports)
  await scenario(t, 'Jobber refuses a report row when the available job number has conflicting definitions', rejectConflictingJobs)
  await scenario(t, 'only collectible Jobber balances enter aging and contradictory currencies are reported', reviewOpeningBalances)
  await scenario(t, 'an AUD price book cannot reinterpret Jobber US dollar prices', reviewPriceBookCurrency)
  await scenario(t, 'Jobber visits must agree with the job customer and property even without a client name', verifyVisitParent)
  await scenario(t, 'a mixed-customer invoice stays out of both customer privacy exports', verifyInvoiceCustody)
  await scenario(t, 'partial staff pagination cannot silently omit earlier roster pages', verifyRosterPages)
  await scenario(t, 'conflicting roster states require review before a technician is made active', verifyRosterConflicts)
  await scenario(t, 'replayed previews still distinguish rejected and source-only rows', reviewRepeat)
  await scenario(t, 'a second job on the same imported invoice cannot be billed again', preventDuplicateBilling)
  await scenario(t, 'report previews identify populated visit columns retained only in the original', reportSourceFields)
  await scenario(t, 'an identical anonymous visit in a different chunk needs reconciliation before reuse', reviewOverlappingChunks)
  await scenario(t, 'unknown membership states are reported without inactivating staff', verifyRosterState)
  await scenario(t, 'retained staff roster fields do not establish customer ownership', verifyRosterCustody)
  await scenario(t, 'a changed anonymous visit snapshot cannot duplicate the same file position', reviewChangedSnapshot)
}
