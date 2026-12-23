import { scenario } from '../fixtures/scenario.mjs'
// Move-in undo is destructive, so it gets its own proof: it never removes a
// record that later Glove work depends on, and never overwrites a later edit.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { installation, business, assertTrail } from './harness.mjs'
import { serviceM8Balances } from '../fixtures/servicem8-balances.mjs'
import { paidInvoice } from '../fixtures/payment-journey.mjs'
import { installerKey, officeAgent } from '../fixtures/agent-office.mjs'

const fixture = 'tests/fixtures/servicem8-small-hvac/'
const files = async () => [
  ...await Promise.all(['company', 'companycontact', 'staff', 'job', 'jobactivity', 'jobmaterial', 'attachment'].map(async kind => ({ name: `${kind}.json`, text: await readFile(`${fixture}${kind}.json`, 'utf8') }))),
  { name: 'attachments/8b9c0d1e-0001-4f2a-9b3c-4d5e6f7a8b01', base64: (await readFile(`${fixture}attachment-8b9c0d1e-0001-4f2a-9b3c-4d5e6f7a8b01.jpg`)).toString('base64') },
]

// Independent expected destinations: the source UUIDs and shared sites are
// enumerated from this authored export, never from Glove's mapping function.
const company1 = '6b1f3a52-1c2e-4d8a-9a5e-0d3c2b7f0a11', company2 = '9d0e4c71-5b2a-4f39-8e61-7a4b3c2d1e22'
const completed = '3e4f5a6b-aaaa-4c7d-8e9f-0a1b2c3d4e01', openJob = '3e4f5a6b-bbbb-4c7d-8e9f-0a1b2c3d4e02', sourceQuote = '3e4f5a6b-cccc-4c7d-8e9f-0a1b2c3d4e03'
const target = (kind, id) => ({ kind, id: `sm8-${id}` })
const destination = (kind, row, sourceId, destinations, mergeTargets = [], unusedReason = null, rejection = null, missingAttachments = []) => ({ sourceKind: kind, sourceId, location: { artifact: `${kind}.json`, row }, status: rejection ? 'rejected' : destinations.length ? 'mapped' : mergeTargets.length ? 'merged' : 'unused', alreadyMovedIn: false, destinations, mergeTargets, unusedReason, rejection, missingAttachments })
const expectedRecords = [
  destination('company', 1, company1, [target('customers', company1)]),
  destination('company', 2, company2, [target('customers', company2)]),
  destination('company', 3, '2c7a9e13-8f4d-4b6e-a1c0-5e9f8d7c6b33', [target('customers', '2c7a9e13-8f4d-4b6e-a1c0-5e9f8d7c6b33')]),
  destination('companycontact', 1, 'a1b2c3d4-0001-4e5f-8a9b-c0d1e2f3a401', [], [target('customers', company1)]),
  destination('companycontact', 2, 'a1b2c3d4-0002-4e5f-8a9b-c0d1e2f3a402', [], [target('customers', company1)]),
  destination('companycontact', 3, 'a1b2c3d4-0003-4e5f-8a9b-c0d1e2f3a403', [], [target('customers', company2)]),
  destination('staff', 1, 'f0e1d2c3-1111-4a5b-9c8d-7e6f5a4b3c01', [target('technicians', 'f0e1d2c3-1111-4a5b-9c8d-7e6f5a4b3c01')]),
  destination('staff', 2, 'f0e1d2c3-2222-4a5b-9c8d-7e6f5a4b3c02', [target('technicians', 'f0e1d2c3-2222-4a5b-9c8d-7e6f5a4b3c02')]),
  destination('job', 1, completed, [{kind: 'sites', id: 'sm8-site-40348167947ffe64470806c2'}, target('jobs', completed)]),
  destination('job', 2, openJob, [target('jobs', openJob)]),
  destination('job', 3, sourceQuote, [{kind: 'sites', id: 'sm8-site-509de9a75b649d441a872db0'}, target('quotes', sourceQuote)]),
  destination('job', 4, '3e4f5a6b-dddd-4c7d-8e9f-0a1b2c3d4e04', [], [], null, "Job's client 0b0b0b0b-dead-4bee-8f00-000000000000 is not in company.json."),
  destination('jobactivity', 1, '5a6b7c8d-0001-4e9f-8a0b-1c2d3e4f5a01', [target('visits', '5a6b7c8d-0001-4e9f-8a0b-1c2d3e4f5a01')]),
  destination('jobactivity', 2, '5a6b7c8d-0002-4e9f-8a0b-1c2d3e4f5a02', [target('visits', '5a6b7c8d-0002-4e9f-8a0b-1c2d3e4f5a02')]),
  destination('jobactivity', 3, '5a6b7c8d-0003-4e9f-8a0b-1c2d3e4f5a03', [], [], 'activity on a quote; quotes have no visits in Glove'),
  destination('jobmaterial', 1, '7c8d9e0f-0001-4a1b-8c2d-3e4f5a6b7c01', [], [target('jobs', completed)]),
  destination('jobmaterial', 2, '7c8d9e0f-0002-4a1b-8c2d-3e4f5a6b7c02', [], [target('jobs', completed)]),
  destination('jobmaterial', 3, '7c8d9e0f-0003-4a1b-8c2d-3e4f5a6b7c03', [], [target('jobs', openJob)]),
  destination('jobmaterial', 4, '7c8d9e0f-0004-4a1b-8c2d-3e4f5a6b7c04', [], [target('quotes', sourceQuote)]),
  destination('attachment', 1, '8b9c0d1e-0001-4f2a-9b3c-4d5e6f7a8b01', [target('captures', '8b9c0d1e-0001-4f2a-9b3c-4d5e6f7a8b01')]),
  destination('attachment', 2, '8b9c0d1e-0002-4f2a-9b3c-4d5e6f7a8b02', [target('captures', '8b9c0d1e-0002-4f2a-9b3c-4d5e6f7a8b02')], [], null, null, [{ name: 'Customer signoff.pdf', reason: 'The file was not included with this move-in.' }]),
  destination('attachment', 3, '8b9c0d1e-0003-4f2a-9b3c-4d5e6f7a8b03', [], [], `attached to company ${company1}, not an imported job`, null, [{ name: 'Client terms.pdf', reason: 'The file was not included with this move-in.' }]),
]
const recordProjection = records => records.map(({ reasons, ...r }) => r)
const businessRecords = ({ version, actor, events, imports, ...state }) => state

test('Imported provider exports retain records and refuse unsafe undo for every supported source', async t => {
  await scenario(t, 'ServiceM8 every source record is reviewed, fingerprinted, retained through restart, repeated without effects and safely undone', async t => {
  const h = await installation(); t.after(() => h.close()); const b = await business(h)
  const input = await files(), before = await h.state()
  await b.office.run('import.stage', { files: input }, { error: 'FORBIDDEN' })
  const stage = () => h.command('import.stage', { files: input, balanceAsOf: '2026-10-22' })
  const staged = await stage()
  assert.equal(staged.status, 'previewed')
  assert.deepEqual(recordProjection(staged.preview.records), expectedRecords)
  assert.deepEqual(staged.preview.byKind.job, { input: 4, mapped: 3, merged: 0, rejected: 1 })
  assert.deepEqual(staged.preview.byKind.jobactivity, { input: 3, mapped: 2, merged: 0, rejected: 0, unused: 1 })
  assert.deepEqual(staged.preview.byKind.attachment, { input: 3, mapped: 2, merged: 0, rejected: 0, unused: 1 })
  assert.deepEqual(staged.preview.missingAttachments.map(attachment => attachment.name), ['Customer signoff.pdf', 'Client terms.pdf'])
  for (const field of ['website', 'is_individual']) assert.ok(staged.preview.unmappedFields.company.includes(field), `${field} stays in the original company export only`)
  for (const field of ['date', 'work_order_date']) assert.ok(staged.preview.unmappedFields.job.includes(field), `${field} stays in the original job export only`)
  for (const field of ['activity_was_scheduled', 'activity_was_automated']) assert.ok(staged.preview.unmappedFields.jobactivity.includes(field), `${field} stays in the original activity export only`)
  assert.deepEqual(businessRecords(await h.state()), businessRecords(before), 'preview changes no business record')
  const commit = (batch, fingerprint = batch.preview.fingerprint, opts = {}) => h.command('import.commit', { batchId: batch.id, version: batch.version, fingerprint }, opts)
  const stagedState = await h.state()
  await commit(staged, 'synthetic-glove-unreviewed', { error: 'IMPORT_REVIEW' })
  assert.deepEqual(await h.state(), stagedState, 'wrong fingerprint changes no record')
  await b.dispatcher.run('import.commit', { batchId: staged.id, version: staged.version, fingerprint: staged.preview.fingerprint }, { error: 'FORBIDDEN' })
  assert.deepEqual(await h.state(), stagedState, 'a dispatcher cannot apply the reviewed preview')
  const commitId = randomUUID(), batch = await commit(staged, staged.preview.fingerprint, { commandId: commitId })
  assert.equal(batch.status, 'committed')
  assert.deepEqual(batch.preview, staged.preview, 'the committed batch retains the exact reviewed projection')
  const committed = await h.state()
  assert.deepEqual(await commit(staged, staged.preview.fingerprint, { commandId: commitId }), batch)
  assert.deepEqual(await h.state(), committed, 'lost-answer replay is inert')
  // Every planned destination exists, and no other business record appeared.
  for (const kind of ['customers', 'sites', 'technicians', 'jobs', 'quotes', 'visits', 'captures']) {
    const destinations = expectedRecords.flatMap(r => r.destinations).filter(d => d.kind === kind)
    assert.deepEqual(committed[kind].filter(r => !before[kind].some(old => old.id === r.id)).map(r => r.id).sort(), destinations.map(d => d.id).sort(), kind)
    for (const d of destinations) {
      const source = expectedRecords.find(r => r.destinations.some(x => x.id === d.id))
      assert.equal(committed[kind].find(r => r.id === d.id).source.id, source.sourceId)
    }
  }
  for (const record of expectedRecords.filter(r => r.mergeTargets.length)) for (const d of record.mergeTargets) {
    const merged = committed[d.kind].find(r => r.id === d.id)
    assert.ok((d.kind === 'customers' ? merged.contacts : merged.lines ?? merged.revisions[0].lines).some(item => item.sourceId === record.sourceId), 'merged records retain their source identity')
  }
  // Check the business values independently as well as the retained identities.
  const importedJob = committed.jobs.find(j => j.id === `sm8-${completed}`)
  assert.deepEqual([importedJob.number, importedJob.customerId, importedJob.siteId, importedJob.title, importedJob.status, importedJob.workDone, importedJob.purchaseOrder],
    ['SM8-1012', `sm8-${company1}`, 'sm8-site-40348167947ffe64470806c2', 'Coolroom compressor not starting', 'invoiced', 'Replaced start capacitor, tested 30 min', 'BB-2219'])
  const priceLines = rows => rows.map(r => [r.sourceId, r.description, r.quantity, r.unitPrice, r.total, r.tax])
  assert.deepEqual(priceLines(importedJob.lines), [
    ['7c8d9e0f-0001-4a1b-8c2d-3e4f5a6b7c01', 'Call-out and diagnosis', '1', '145.00', '145.00', 'GST'],
    ['7c8d9e0f-0002-4a1b-8c2d-3e4f5a6b7c02', 'Start capacitor 45uF', '1', '38.50', '38.50', 'GST'],
  ])
  assert.deepEqual(importedJob.totals, { subtotal: '183.50', gst: '18.35', total: '201.85' })
  assert.equal(committed.jobs.find(j => j.id === `sm8-${openJob}`).siteId, importedJob.siteId, 'both jobs at the same address share a site')
  assert.equal(committed.customers.find(c => c.name === 'Former Tenant Pty Ltd').archived, true)
  assert.deepEqual(committed.captures.filter(c => c.kind === 'attachment').map(c => c.bytes.status).sort(), ['missing', 'retained'])
  const quote = committed.quotes.find(q => q.id === `sm8-${sourceQuote}`)
  assert.deepEqual([quote.number, quote.status, quote.revisions[0].approval, quote.customerId, quote.siteId],
    ['SM8-1034', 'draft', null, `sm8-${company2}`, 'sm8-site-509de9a75b649d441a872db0'])
  assert.deepEqual(priceLines(quote.revisions[0].lines), [['7c8d9e0f-0004-4a1b-8c2d-3e4f5a6b7c04', 'Zone controller supply and install', '1', '1240.00', '1240.00', 'GST']])
  assert.deepEqual(committed.visits.filter(v => v.source?.system === 'ServiceM8').map(v => [v.id, v.jobId, v.technicianId, v.startAt, v.endAt, v.status, v.arrival]), [
    ['sm8-5a6b7c8d-0001-4e9f-8a0b-1c2d3e4f5a01', `sm8-${completed}`, 'sm8-f0e1d2c3-1111-4a5b-9c8d-7e6f5a4b3c01', '2026-08-14T03:00:00.000Z', '2026-08-14T05:15:00.000Z', 'completed', null],
    ['sm8-5a6b7c8d-0002-4e9f-8a0b-1c2d3e4f5a02', `sm8-${openJob}`, 'sm8-f0e1d2c3-2222-4a5b-9c8d-7e6f5a4b3c02', '2026-10-19T22:00:00.000Z', '2026-10-20T00:00:00.000Z', 'booked', null],
  ])
  assert.equal(committed.visits.find(v => v.jobId === `sm8-${openJob}`).local.start, '09:00')
  const download = summary => `/api/glove/imports/${batch.id}/files/${summary.sha256}`
  assert.equal(batch.fileSummary.length, input.length, 'every received file appears in the download list')
  for (const file of input) {
    const summary = batch.fileSummary.find(s => s.name === file.name)
    const response = await h.request(download(summary))
    assert.equal(response.status, 200)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(file.text ?? file.base64, file.text === undefined ? 'base64' : 'utf8'), file.name)
    assert.equal((await h.request(download(summary), { as: b.office.cookie })).status, 403)
    assert.equal((await h.request(download(summary), { as: b.priyaPerson.cookie })).status, 403)
    assert.equal((await h.request(download(summary), { as: '' })).status, 401)
  }
  await h.restart()
  assert.deepEqual(businessRecords(await h.state()), businessRecords(committed), 'actual Worker restart retains all mapped values')
  const repeat = await stage()
  assert.deepEqual(recordProjection(repeat.preview.records), expectedRecords.map(r => ({ ...r, status: 'already-moved-in', alreadyMovedIn: true })))
  assert.equal(repeat.preview.alreadyMovedIn, 22)
  const beforeRepeat = businessRecords(await h.state())
  await commit(repeat)
  assert.deepEqual(businessRecords(await h.state()), beforeRepeat, 'a repeated commit changes no business record')
  {
    // Import through the real door using the pre-sourceId mapper, then upgrade
    // the Worker while retaining its D1 and sessions. Do not rewrite journals.
    const mainEraMapper = await readFile('tests/fixtures/servicem8-main-era-mapping.txt', 'utf8')
    let mainEra = true
    const upgraded = await installation({ workerPlugins: [{ name: 'main-era-servicem8', setup(build) {
      build.onLoad({ filter: /\/movein\/servicem8\.ts$/ }, args => mainEra ? { contents: mainEraMapper, loader: 'ts', resolveDir: dirname(args.path) } : undefined)
    } }] })
    t.after(() => upgraded.close())
    await business(upgraded)
    await moveIn(upgraded)
    mainEra = false
    await upgraded.restart({ rebuild: true })
    const repeat = await upgraded.command('import.stage', { files: input })
    const before = businessRecords(await upgraded.state())
    const originalJournal = async () => ({ sources: (await upgraded.db.prepare('SELECT * FROM ik_sources ORDER BY identity').all()).results, provenance: (await upgraded.db.prepare('SELECT * FROM ik_provenance ORDER BY id').all()).results })
    const journalBefore = await originalJournal()
    const response = await upgraded.request('/api/glove/commands', { method: 'POST', body: { commandId: randomUUID(), type: 'import.commit', payload: { batchId: repeat.id, version: repeat.version, fingerprint: repeat.preview.fingerprint } } })
    const result = await response.json()
    assert.deepEqual({ alreadyMovedIn: repeat.preview.alreadyMovedIn, status: response.status, resultStatus: result.result?.status ?? null, error: result.error ?? null, business: businessRecords(await upgraded.state()), journal: await originalJournal() },
      { alreadyMovedIn: expectedRecords.length, status: 200, resultStatus: 'committed', error: null, business: before, journal: journalBefore }, 'an unchanged 22-record main-era import repeats after upgrade without changing business records or original source claims')
  }
  const undone = await h.command('import.undo', { batchId: batch.id, version: batch.version, reason: 'Synthetic source review complete' })
  assert.equal(undone.status, 'undone')
  assert.deepEqual(businessRecords(await h.state()), businessRecords(before), 'undo restores the exact pre-move-in business snapshot')
  const { activity, exported } = await assertTrail(h, ['import.previewed', 'import.committed', 'import.undone'])
  for (const kind of ['import.previewed', 'import.committed', 'import.undone']) {
    const fact = activity.find(e => e.kind === kind && e.subjectId === batch.id)
    assert.deepEqual([fact.actorName, fact.actorRole], ['Olivia Owner', 'owner'])
    assert.equal(exported.imports.find(i => i.id === batch.id).preview.fingerprint, staged.preview.fingerprint)
    assert.ok(exported.timeline.some(e => e.id === fact.id))
  }
  {
  const h = await installation()
  t.after(() => h.close())
  const b = await business(h)
  const batch = await moveIn(h)
  const before = await h.state()
  const workOrder = before.jobs.find(j => j.number === 'SM8-1031')
  const visit = await b.dispatcher.run('visit.book', { jobId: workOrder.id, technicianId: b.priya.id, date: '2026-10-21', start: '08:00', end: '09:00' })
  const beforeRefusal = await h.state()
  const refused = await h.command('import.undo', { batchId: batch.id, version: batch.version, reason: 'Try to back out' }, { error: 'IMPORT_DEPENDENTS' })
  assert.deepEqual(refused.details.dependents, [{ kind: 'visits', id: visit.id, refersTo: workOrder.id }])
  const after = await h.state()
  assert.deepEqual(after, beforeRefusal, 'dependent-work refusal changes every record and event by zero')
  await assertTrail(h, ['import.previewed', 'import.committed', 'visit.booked'])
  const reader = await h.person('Synthetic file reviewer', 'owner')
  const originalUrl = `/api/glove/imports/${batch.id}/files/${batch.fileSummary[0].sha256}`
  assert.equal((await h.request(originalUrl, { as: reader.cookie })).status, 200)
  await h.command('role.set', { operatorId: reader.id, role: 'viewer' })
  assert.equal((await h.request(originalUrl, { as: reader.cookie })).status, 403, 'withdrawn Owner authority cannot read originals with an existing session')

  assert.equal((await h.db.prepare("SELECT state FROM ik_jobs").first()).state, 'completed', 'the journal was not touched')
  }
  {
    const edited = await installation(); t.after(() => edited.close()); await business(edited)
    const batch = await moveIn(edited)
    const customer = (await edited.state()).customers.find(c => c.id === `sm8-${company1}`)
    await edited.command('customer.save', { id: customer.id, version: customer.version, name: 'Balmain Bakehouse amended by owner' })
    const beforeRefusal = await edited.state()
    const refusal = await edited.command('import.undo', { batchId: batch.id, version: batch.version, reason: 'Refuse losing native work' }, { error: 'NATIVE_EDIT_CONFLICT' })
    assert.deepEqual(refusal.details, { kind: 'customers', id: customer.id })
    assert.deepEqual(await edited.state(), beforeRefusal, 'edited fixture customer blocks undo without changing any record or event')
    const { activity, exported } = await assertTrail(edited, ['import.committed', 'customer.saved'])
    const change = activity.find(e => e.kind === 'customer.saved' && e.subjectId === customer.id)
    assert.deepEqual([change.actorName, change.actorRole], ['Olivia Owner', 'owner'])
    assert.equal(exported.customers.find(c => c.id === customer.id).name, 'Balmain Bakehouse amended by owner')
  }
})
  await scenario(t, 'ServiceM8 opening balances retain payment custody, reject mismatches, and preserve native edits on undo', async t => {
  const h = await installation(); t.after(() => h.close()); await business(h)
  const files = await serviceM8Balances()
  const staged = await h.command('import.stage', { files, balanceAsOf: '2026-10-22' })
  assert.deepEqual(staged.preview.rejections, [])
  assert.equal((await h.state()).invoices.length, 0, 'preview creates no invoice')
  const batch = await h.command('import.commit', { batchId: staged.id, version: staged.version, fingerprint: staged.preview.fingerprint })
  const state = await h.state(), invoice = state.invoices.find(i => i.source?.system === 'ServiceM8')
  assert.deepEqual([invoice.openingBalance.amount, invoice.openingBalance.sourceTotal, invoice.openingBalance.asOf, invoice.openingBalance.notForPosting, invoice.revisions[0].approval], ['76.50', '201.85', '2026-10-22', true, null])
  assert.equal(state.payments.length, 0, 'historical payments are not new Glove receipts')
  await h.command('invoice.approve', { invoiceId: invoice.id, version: invoice.version, revision: 1 }, { error: 'IMPORTED_INVOICE' })
  const aging = await h.request('/api/glove/reports/receivables.json?asOf=2026-10-22').then(r => r.json())
  assert.equal(aging.customers.find(c => c.customerId === invoice.customerId).total, '76.50')
  const again = await h.command('import.stage', { files, balanceAsOf: '2026-10-22' })
  await h.command('import.commit', { batchId: again.id, version: again.version, fingerprint: again.preview.fingerprint })
  assert.equal((await h.state()).invoices.length, 1)
  const customer = state.customers.find(c => c.name === 'Rozelle Physio')
  await h.command('customer.save', { id: customer.id, version: customer.version, name: 'Rozelle Physio & Pilates', email: 'grace@rozellephysio.example' })
  const beforeRefusal = await h.state()
  const conflict = await h.command('import.undo', { batchId: batch.id, version: batch.version, reason: 'Back out' }, { error: 'NATIVE_EDIT_CONFLICT' })
  assert.match(conflict.message, /changed in Glove/)
  const afterRefusal = await h.state()
  assert.deepEqual(afterRefusal, beforeRefusal, 'edited-record refusal changes every record and event by zero')
  await assertTrail(h, ['import.previewed', 'import.committed', 'customer.saved'])
  assert.equal((await h.state()).customers.find(c => c.id === customer.id).name, 'Rozelle Physio & Pilates')
  assert.equal((await h.state()).imports.find(i => i.id === batch.id).status, 'committed')

  const rejected = await installation(); t.after(() => rejected.close()); await business(rejected)
  for (const [label, change, reason] of [
    ['missing payment list', files => files.filter(f => f.name !== 'jobpayment.json'), /complete jobpayment/],
    ['malformed payment', files => { const f = files.find(f => f.name === 'jobpayment.json'), rows = JSON.parse(f.text); rows[0].amount = 'invalid'; f.text = JSON.stringify(rows); return files }, /source payment amount/],
    ['overpayment', files => { const f = files.find(f => f.name === 'jobpayment.json'), rows = JSON.parse(f.text); rows[0].amount = '300.00'; f.text = JSON.stringify(rows); return files }, /payments exceed/],
    ['inconsistent full-payment flag', files => { const f = files.find(f => f.name === 'job.json'), rows = JSON.parse(f.text); rows[0].payment_received = 1; f.text = JSON.stringify(rows); return files }, /disagrees with payment_received/],
  ]) {
    const preview = await rejected.command('import.stage', { files: change(await serviceM8Balances()), balanceAsOf: '2026-10-22' })
    assert.ok(preview.preview.rejections.some(r => r.kind === 'job' && reason.test(r.reason)), label)
    assert.equal((await rejected.state()).invoices.length, 0)
  }
  const invalid = await serviceM8Balances(), jobFile = invalid.find(f => f.name === 'job.json'), jobs = JSON.parse(jobFile.text)
  jobs[0].total_invoice_amount = '999.00'; jobFile.text = JSON.stringify(jobs)
  const preview = await rejected.command('import.stage', { files: invalid, balanceAsOf: '2026-10-22' })
  assert.ok(preview.preview.rejections.some(r => r.kind === 'job' && /total does not match/.test(r.reason)))
  const rejectedBatch = await rejected.command('import.commit', { batchId: preview.id, version: preview.version, fingerprint: preview.preview.fingerprint })
  const after = await rejected.state(), owner = after.customers.find(c => c.source?.id === jobs[0].company_uuid)
  assert.ok(!after.jobs.some(j => j.source?.id === jobs[0].uuid))
  assert.equal(after.invoices.length, 0)
  const exported = JSON.parse((await rejected.command('privacy.export', { customerId: owner.id, version: owner.version })).download)
  const original = exported.importOriginals.find(f => f.name === 'jobpayment.json')
  assert.ok(original, 'privacy export must include retained source payment history for the customer of a rejected job')
  assert.deepEqual(JSON.parse(Buffer.from(original.bytes, 'base64').toString()).map(p => p.uuid).sort(), ['synthetic-glove-payment-1', 'synthetic-glove-payment-inactive'])
  assert.ok(exported.importOriginals.some(f => f.kind === 'attachment' && Buffer.from(f.bytes, 'base64').toString() === 'Synthetic retained payment attachment bytes'), 'rejected-job payment originals remain exportable')
  assert.ok(!JSON.stringify(exported).includes('Synthetic peer payment note'))
  const peer = after.customers.find(c => c.source?.id === jobs[2].company_uuid)
  const peerExport = JSON.parse((await rejected.command('privacy.export', { customerId: peer.id, version: peer.version })).download)
  const peerPayments = peerExport.importOriginals.find(f => f.name === 'jobpayment.json')
  assert.deepEqual(JSON.parse(Buffer.from(peerPayments.bytes, 'base64').toString()).map(p => p.uuid), ['synthetic-glove-payment-peer'])
  const erasure = await rejected.command('privacy.preview', { customerId: owner.id, version: owner.version })
  await rejected.command('privacy.erase', { customerId: owner.id, version: owner.version, confirm: 'ERASE', fingerprint: erasure.fingerprint })
  for (const original of rejectedBatch.fileSummary) assert.equal((await rejected.request(`/api/glove/imports/${rejectedBatch.id}/files/${original.sha256}`)).status, 404, 'erasure withdraws shared byte-exact originals from the download door')
  const journalRows = []
  for (const table of ['ik_jobs', 'ik_d1_plan_chunks', 'ik_sources', 'ik_provenance', 'ik_d1_history']) journalRows.push(...(await rejected.db.prepare(`SELECT * FROM ${table}`).all()).results)
  const originalRows = (await rejected.db.prepare('SELECT * FROM ik_originals').all()).results
  for (const original of originalRows) {
    const chunks = (await rejected.db.prepare('SELECT bytes FROM ik_d1_original_chunks WHERE job_id=? AND kind=? AND original_key=? ORDER BY ordinal').bind(original.job_id, original.kind, original.original_key).all()).results
    journalRows.push(chunks.length ? Buffer.from(chunks.map(c => c.bytes).join(''), 'base64').toString() : Buffer.from(original.bytes ?? '').toString())
  }
  const journal = JSON.stringify(journalRows)
  assert.ok(!journal.includes('Synthetic retained payment note'))
  assert.ok(!journal.includes('Synthetic inactive payment note'))
  assert.ok(!journal.includes('Synthetic retained payment attachment bytes'))
  assert.ok(!journal.includes(Buffer.from('Synthetic retained payment attachment bytes').toString('base64')))
  const remaining = JSON.parse((await rejected.command('privacy.export', { customerId: peer.id, version: peer.version })).download)
  assert.ok(JSON.stringify(remaining).includes('Synthetic peer payment note'))
})

  await scenario(t, 'MOVE-001, MOVE-007 Jobber saved responses and product CSV preview, retain recurring visits, repeat without duplicates and undo while keeping native work', async t => {
  const installer = installerKey(), h = await installation({ installerKeys: installer.keys }); t.after(() => h.close()); const b = await business(h)
  const files = await exportedFixture('jobber'), before = await h.state()
  await b.office.run('import.stage', { format: 'jobber', files }, { error: 'FORBIDDEN' })
  const stage = input => h.command('import.stage', { format: 'jobber', files: input, balanceAsOf: '2026-10-22' })
  const staged = await stage(files)
  assert.deepEqual(staged.preview.rejections, [])
  assert.ok(staged.preview.unmappedFields.clients.includes('contacts'))
  assert.ok(staged.preview.unmappedFields.jobs.includes('unsupportedSourceField'))
  assert.ok(staged.preview.unmappedFields.jobs.some(f => f.includes('recurrence:')))
  assert.deepEqual(staged.preview.missingAttachments.map(a => a.name).sort(), ['Balance confirmation.pdf', 'Warranty conditions.pdf'])
  assert.equal((await h.state()).jobs.length, before.jobs.length, 'preview is inert')
  for (const file of files) {
    const { createHash } = await import('node:crypto')
    const bytes = Buffer.from(file.text ?? file.base64, file.text === undefined ? 'base64' : 'utf8'), summary = staged.fileSummary.find(f => f.name === file.name)
    assert.equal(summary.size, bytes.length)
    assert.equal(summary.sha256, createHash('sha256').update(bytes).digest('hex'))
  }
  const committed = await h.command('import.commit', { batchId: staged.id, version: staged.version, fingerprint: staged.preview.fingerprint })
  const state = await h.state(), imported = kind => state[kind].filter(r => (r.importSource ?? r.source)?.system === 'Jobber')
  assert.equal(imported('customers')[0].source.id, 'synthetic-glove-client')
  assert.equal(imported('sites')[0].customerId, imported('customers')[0].id)
  assert.deepEqual(imported('customers')[0].contacts.map(c => [c.sourceId, c.email, c.phone, c.sourceContactId]), [['synthetic-glove-email', 'synthetic-glove-1@example.test', '', 'synthetic-glove-contact'], ['synthetic-glove-phone', '', '+15125550123', 'synthetic-glove-contact']])
  assert.equal(imported('jobs').find(j => j.source.id === 'synthetic-glove-job-2').status, 'archived')
  assert.equal(imported('enquiries')[0].customerId, imported('customers')[0].id)
  assert.deepEqual([imported('technicians')[0].name, imported('technicians')[0].operatorId], ['Synthetic Technician', null])
  assert.equal(imported('jobs')[0].importedRecurrence.active, false)
  assert.equal(imported('jobs')[0].series, undefined)
  assert.equal(imported('jobs')[0].importedRecurrence.source.calendarRule, 'synthetic-glove-source-rule')
  const pending = imported('captures').find(c => c.kind === 'source-visit')
  assert.equal(pending.importedVisitId, 'synthetic-glove-unscheduled')
  assert.equal(pending.title, 'Synthetic pending inspection')
  assert.equal(pending.instructions, 'Call before arranging a date')
  assert.equal(pending.sourceComplete, false)
  assert.equal(pending.deviceTime, null)
  assert.equal(pending.jobId, imported('jobs')[0].id)

  const sourceQuote = imported('quotes')[0]
  assert.equal(sourceQuote.source.id, 'synthetic-glove-quote')
  assert.equal(sourceQuote.customerId, imported('customers')[0].id)
  assert.equal(sourceQuote.siteId, imported('sites')[0].id)
  assert.equal(sourceQuote.importedStatus, 'approved')
  assert.equal(sourceQuote.status, 'imported')
  assert.equal(sourceQuote.acceptance, null)
  assert.equal(sourceQuote.revisions[0].approval, null)
  assert.equal(sourceQuote.revisions[0].totals.total, '205.68')
  assert.equal(sourceQuote.revisions[0].lines[0].sourceId, 'synthetic-glove-quote-line')
  assert.equal(sourceQuote.revisions[0].lines[1].total, '-10.00')
  assert.equal(sourceQuote.importedTerms, 'Synthetic source terms')
  assert.deepEqual(sourceQuote.importedTextRows, [{ sourceId: 'synthetic-glove-quote-text-1', position: 1, name: 'Before the visit', description: 'Please clear access to the outdoor unit.' }])
  for (const type of ['quote.approve','quote.revise','quote.markSent','quote.accept','quote.decline']) await h.command(type, { quoteId: sourceQuote.id, version: sourceQuote.version, revision: 1 }, { error: 'IMPORTED_QUOTE' })
  await h.command('document.photo', { kind: 'quote', id: sourceQuote.id, version: sourceQuote.version }, { error: 'IMPORTED_QUOTE' })
  await h.command('quote.link', { quoteId: sourceQuote.id, version: sourceQuote.version }, { error: 'NOT_APPROVED' })
  const note = imported('captures').find(c => c.kind === 'note')
  assert.equal(note.text, 'Synthetic Jobber job note')
  assert.equal(note.importedNoteId, 'synthetic-glove-note')
  assert.equal(note.jobId, imported('jobs')[0].id)
  assert.equal(note.deviceTime, '2026-10-01T08:00:00Z')
  assert.equal(note.receivedAt, null)
  const attachment = imported('captures').find(c => c.kind === 'attachment')
  assert.equal(attachment.name, 'Synthetic source attachment.txt')
  assert.equal(attachment.importedAttachmentId, 'synthetic-glove-attachment')
  assert.equal(attachment.importedNoteId, note.importedNoteId)
  assert.equal(attachment.bytes.status, 'retained')
  assert.ok(!JSON.stringify(attachment).includes('https:'), 'no remote URL becomes a native fetch target')
  const original = await h.db.prepare('SELECT * FROM ik_originals WHERE sha256=?').bind(attachment.bytes.sha256).first()
  assert.ok(original, 'exact attachment bytes are in journal custody')
  const chunks = (await h.db.prepare('SELECT bytes FROM ik_d1_original_chunks WHERE job_id=? AND kind=? AND original_key=? ORDER BY ordinal').bind(original.job_id, original.kind, original.original_key).all()).results
  const kept = chunks.length ? Buffer.from(chunks.map(c => c.bytes).join(''), 'base64') : Buffer.from(original.bytes)
  assert.equal(kept.toString(), 'synthetic-glove-attachment\n')
  assert.equal((await stage(files.filter(f => !f.base64))).preview.missingAttachments.length, 2, 'files Glove already keeps are not called missing when a later export comes without them')

  const sourceCustomer = imported('customers')[0], sourceRequest = imported('enquiries')[0]
  for (const [row, type, ownerKind, sourceId, time] of [
    [sourceCustomer, 'ClientNote', 'clients', 'synthetic-glove-client', '2026-09-29T09:15:00-05:00'],
    [sourceRequest, 'RequestNote', 'requests', 'synthetic-glove-request', '2026-09-30T10:00:00-05:00'],
    [sourceQuote, 'QuoteNote', 'quotes', 'synthetic-glove-quote', '2026-10-01T11:30:00-05:00'],
    [imported('invoices')[0], 'InvoiceNote', 'invoices', 'synthetic-glove-invoice', '2026-10-02T15:45:00-05:00'],
  ]) {
    assert.equal(row.importedNotes.length, 1, 'inherited notes stay only on their owning record')
    assert.equal(row.importedNotes[0].sourceType, type)
    assert.deepEqual(row.importedNotes[0].owner, { kind: ownerKind, sourceId })
    assert.equal(row.importedNotes[0].sourceTime, time)
    assert.equal(row.importedAttachments.length, ownerKind === 'requests' ? 0 : 1)
    assert.ok(!JSON.stringify(row.importedAttachments).includes('https:'), 'no source URL becomes a native fetch target')
  }
  // The office's agent reads the same history: a wish that stands only in an old note must not be missed.
  const { call } = await officeAgent(h, installer, new Date().toISOString())
  const [read] = (await call('glove.customers.read', { id: sourceCustomer.id })).customers
  assert.deepEqual(read.movedInFrom, { system: 'Jobber', notes: [{ text: sourceCustomer.importedNotes[0].text, at: '2026-09-29T09:15:00-05:00' }] })
  assert.deepEqual((await call('glove.quotes.read', { customerId: sourceCustomer.id })).quotes.map(q => [q.status, q.movedInFrom.status]), [['imported', 'approved']])
  const [round] = (await call('glove.jobs.read', { id: imported('jobs').find(j => j.source.id === 'synthetic-glove-job').id })).jobs
  assert.deepEqual([round.movedInFrom.status, round.movedInFrom.price, /recurrence definition is not mapped/.test(round.movedInFrom.repeatNotSetUp)], ['ACTIVE', 'Not moved in: enter the price lines on its invoice.', true])
  const { enquiries: stillOpen } = await call('glove.work.read')
  assert.deepEqual([stillOpen.total, stillOpen.movedIn.total, stillOpen.movedIn.requests.map(r => [r.id, r.description, r.customer])], [0, 1, [[sourceRequest.id, sourceRequest.description, sourceCustomer.name]]], 'a request still open in the old tool is named for the agent')
  const pastVisits = (await call('glove.visits.read', { from: '2026-10-01', to: '2026-12-31' })).visits
  assert.ok(pastVisits.some(v => v.status === 'completed' && v.completedAt === undefined && /^Completed in Jobber/.test(v.completion)), 'a visit finished in the old tool reads without an invented time')
  assert.equal(sourceCustomer.importedAttachments[0].bytes.status, 'retained')
  assert.equal(sourceQuote.importedAttachments[0].bytes.status, 'missing')
  assert.deepEqual(imported('captures').filter(c => c.kind === 'note').map(c => c.importedNoteId), ['synthetic-glove-note'])
  const clientOriginal = await h.db.prepare('SELECT * FROM ik_originals WHERE sha256=?').bind(sourceCustomer.importedAttachments[0].bytes.sha256).first()
  assert.ok(clientOriginal, 'private source attachment bytes are in journal custody')
  const clientChunks = (await h.db.prepare('SELECT bytes FROM ik_d1_original_chunks WHERE job_id=? AND kind=? AND original_key=? ORDER BY ordinal').bind(clientOriginal.job_id, clientOriginal.kind, clientOriginal.original_key).all()).results
  assert.deepEqual(clientChunks.length ? Buffer.from(clientChunks.map(c => c.bytes).join(''), 'base64') : Buffer.from(clientOriginal.bytes), await readFile('tests/fixtures/jobber-movein/client-attachment.txt'))
  const sourceExport = await (await h.request('/api/glove/export')).json()
  assert.deepEqual(sourceExport.customers.find(c => c.id === sourceCustomer.id).importedNotes, sourceCustomer.importedNotes)
  assert.deepEqual(sourceExport.invoices.find(i => i.source?.system === 'Jobber').importedAttachments, imported('invoices')[0].importedAttachments)

  const changedNotes = (kind, change) => files.map(f => {
    if (f.name !== `${kind}.json`) return f
    const value = JSON.parse(f.text); change(value.data[kind].nodes[0])
    return { ...f, text: JSON.stringify(value) }
  })
  for (const [kind, change] of [
    ['clients', c => { c.notes.nodes[0].createdAt = '2026-09-29T09:15:00' }],
    ['clients', c => { c.noteAttachments.nodes[0].fileSize++ }],
    ['quotes', q => { q.notes.pageInfo.hasNextPage = true }],
    ['invoices', i => { i.noteAttachments.nodes[0].note.id = 'not-exported' }],
    ['jobs', j => { j.notes.nodes.find(n => n.__typename === 'ClientNote').message = 'Inconsistent inherited note' }],
  ]) assert.ok((await stage(changedNotes(kind, change))).preview.rejections.some(r => r.kind === kind), 'invalid source ownership, time or attachment evidence is refused')
  const absentOwner = changedNotes('clients', c => { c.notes.nodes = []; c.noteAttachments.nodes = [] })
  const absentReview = await stage(absentOwner)
  assert.ok(absentReview.preview.rejections.some(r => r.kind === 'jobs' && /exported clients owner/.test(r.reason)), 'an inherited note cannot be reassigned to a job when its source owner is missing')

  assert.deepEqual(imported('visits').map(v => [v.startAt, v.status]).sort(), [['2026-10-23T14:00:00.000Z','booked'],['2026-11-23T14:00:00.000Z','completed']])
  for (const visit of imported('visits')) { assert.equal(visit.jobId, imported('jobs')[0].id); assert.equal(visit.technicianId, imported('technicians')[0].id) }
  const invoice = imported('invoices')[0]
  assert.equal(invoice.source.id, 'synthetic-glove-invoice')
  assert.equal(invoice.jobId, imported('jobs')[0].id)
  assert.deepEqual(invoice.importedJobIds, imported('jobs').map(j => j.id))
  assert.equal(invoice.openingBalance.amount, '76.50')
  assert.equal(invoice.openingBalance.notForPosting, true)
  assert.equal(invoice.revisions[0].totals.total, '216.50')
  assert.equal(invoice.revisions[0].approval, null)
  assert.deepEqual(invoice.revisions[0].lines.map(l => [l.sourceId, l.description, l.quantity, l.unitPrice, l.total, l.tax]), [['synthetic-glove-line-1', 'Synthetic inspection, Source inspection detail', '2', '100.00', '200.00', 'TAXABLE']])
  assert.equal(invoice.sourceLinesUnavailable, undefined)
  const changedInvoice = change => files.map(f => {
    if (f.name !== 'invoices.json') return f
    const value = JSON.parse(f.text); change(value.data.invoices.nodes[0])
    return { ...f, text: JSON.stringify(value) }
  })
  for (const change of [
    i => { i.lineItems.nodes[0].totalPrice = 199.99 },
    i => { i.lineItems.nodes[0].quantity = 0 },
    i => { i.lineItems.nodes[0].taxable = null },
    i => { i.lineItems.nodes.push({ ...i.lineItems.nodes[0] }) },
    i => { i.lineItems.pageInfo.hasNextPage = true },
    i => { i.amounts.invoiceBalance = 76.49 },
    i => { i.amounts.total = 216.49 },
    i => { i.amounts.discountAmount = 1 },
    i => { i.jobs.nodes[1].id = 'synthetic-glove-absent' },
    i => { i.jobs.nodes.push(i.jobs.nodes[0]) },
  ]) assert.ok((await stage(changedInvoice(change))).preview.rejections.some(r => r.kind === 'invoices'), 'inconsistent or incomplete source money is rejected')
  const discounted = changedInvoice(i => {
    i.lineItems.nodes[0].quantity = 2.1; i.lineItems.nodes[0].totalPrice = 210
    i.amounts.subtotal = 210; i.amounts.discountAmount = 10
  })
  const discountedPreview = await stage(discounted)
  assert.deepEqual(discountedPreview.preview.rejections, [])
  const archivedFiles = files.map(f => f.name === 'jobs.json' ? { ...f, text: f.text.replace('ACTIVE', 'archived') } : f)
  const archivedPreview = await stage(archivedFiles)
  assert.deepEqual(archivedPreview.preview.rejections, [])

  const aging = await (await h.request('/api/glove/reports/receivables.json?asOf=2026-10-22')).json()
  assert.equal(aging.customers.find(c => c.customerId === invoice.customerId).total, '76.50')
  await h.command('invoice.approve', { invoiceId: invoice.id, version: invoice.version, revision: 1 }, { error: 'IMPORTED_INVOICE' })
  const products = imported('services')
  assert.equal(products.length, 2)
  assert.deepEqual(products.map(p => [p.name, p.kind, p.unitPrice, p.unitCost, p.tax]).sort(), [['Synthetic inspection','service','100.00','25.00','TAXABLE'],['Synthetic replacement filter','material','10.00','3.00','FREE']])
  const again = await stage(files)
  assert.ok(again.preview.alreadyMovedIn > 0)
  await h.command('import.commit', { batchId: again.id, version: again.version, fingerprint: again.preview.fingerprint })
  const twice = await h.state()
  for (const kind of ['customers','sites','services','jobs','visits','enquiries','technicians','invoices','quotes','captures']) assert.equal(twice[kind].length, state[kind].length)
  const bad = files.map(f => f.name === 'visits.json' ? { ...f, text: f.text.replaceAll('synthetic-glove-job', 'synthetic-glove-absent') } : f)
  assert.equal((await stage(bad)).preview.rejections.filter(r => r.kind === 'visits').length, 3)
  const invalid = files.map(f => f.name === 'products-services.csv' ? { ...f, text: f.text.replace('100.00', 'not-money') } : f)
  assert.ok((await stage(invalid)).preview.rejections.some(r => r.kind === 'products-services'))
  const incomplete = files.map(f => f.name === 'visits.json' ? { ...f, text: f.text.replace(new RegExp('"hasNextPage"\\s*:\\s*false', 'g'), '"hasNextPage":true') } : f)
  assert.ok((await stage(incomplete)).preview.rejections.some(r => r.kind === 'visits'))
  const missingBalance = files.filter(f => f.name !== 'invoice-balances.csv')
  assert.ok((await stage(missingBalance)).preview.rejections.some(r => r.kind === 'invoices'))
  const archivedOnly = archivedFiles.filter(f => ['clients.json','properties.json','jobs.json','requests.json','quotes.json'].includes(f.name)).map(f => ({ ...f, text: f.text.replaceAll('synthetic-glove-', 'synthetic-glove-archived-') }))
  const closedStage = await stage(archivedOnly)
  assert.deepEqual(closedStage.preview.rejections, [])
  const closedBatch = await h.command('import.commit', { batchId: closedStage.id, version: closedStage.version, fingerprint: closedStage.preview.fingerprint })
  const closedJob = (await h.state()).jobs.find(j => j.source?.id === 'synthetic-glove-archived-job')
  assert.equal(closedJob.status, 'archived')
  await h.command('invoice.prepare', { jobId: closedJob.id }, { error: 'JOB_STATE' })
  await h.command('visit.book', { jobId: closedJob.id, technicianId: b.priya.id, date: '2026-10-26', start: '08:00', end: '09:00' }, { error: 'JOB_STATE' })
  await h.command('import.undo', { batchId: closedBatch.id, version: closedBatch.version, reason: 'Wrong closed snapshot' })
  for (const change of [
    q => { q.amounts.total = 205.67 },
    q => { q.lineItems.nodes[0].optional = true },
    q => { q.lineItems.nodes[0].totalPrice = 199.99 },
    q => { q.property.id = 'synthetic-glove-absent' },
    q => { q.lineItems.pageInfo.hasNextPage = true },
  ]) {
    const input = files.map(f => { if (f.name !== 'quotes.json') return f; const value = JSON.parse(f.text); change(value.data.quotes.nodes[0]); return { ...f, text: JSON.stringify(value) } })
    assert.ok((await stage(input)).preview.rejections.some(r => r.kind === 'quotes'))
  }
  for (const change of [n => { n.__typename = 'ClientNote' }, n => { n.createdAt = 'invalid' }]) {
    const input = files.map(f => { if (f.name !== 'jobs.json') return f; const value = JSON.parse(f.text); change(value.data.jobs.nodes[0].notes.nodes[0]); return { ...f, text: JSON.stringify(value) } })
    assert.ok((await stage(input)).preview.rejections.some(r => r.kind === 'jobs'))
  }
  const wrongAttachment = files.map(f => f.name === 'jobs.json' ? { ...f, text: JSON.stringify((() => { const v = JSON.parse(f.text); v.data.jobs.nodes[0].noteAttachments.nodes[0].fileSize = 999; return v })()) } : f)
  assert.ok((await stage(wrongAttachment)).preview.rejections.some(r => r.kind === 'jobs'))
  const native = await h.command('customer.save', { name: 'Synthetic native customer' })
  await h.command('import.undo', { batchId: committed.id, version: committed.version, reason: 'Wrong Jobber snapshot' })
  const undone = await h.state()
  for (const kind of ['sites','services','jobs','visits','enquiries','technicians','invoices','quotes','captures']) assert.equal(undone[kind].length, before[kind].length)
  assert.ok(undone.customers.some(c => c.id === native.id))
  assert.ok(!undone.customers.some(c => c.id === sourceCustomer.id), 'undo removes the owning private notes and attachment metadata with their imported customer')

  // Exercise assigned-field visibility through the real state door after proving undo.
  const privacyStage = await stage(files)
  await h.command('import.commit', { batchId: privacyStage.id, version: privacyStage.version, fingerprint: privacyStage.preview.fingerprint })
  const privacyJob = (await h.state()).jobs.find(j => j.source?.id === 'synthetic-glove-job')
  await b.dispatcher.run('visit.book', { jobId: privacyJob.id, technicianId: b.priya.id, date: '2026-10-27', start: '10:00', end: '11:00' })
  const field = await b.priyaPerson.state()
  assert.ok(field.jobs.some(j => j.id === privacyJob.id), 'the technician really is assigned to the imported job')
  assert.ok(field.captures.some(c => c.importedNoteId === 'synthetic-glove-note'))
  for (const row of [sourceCustomer, sourceRequest, sourceQuote, imported('invoices')[0]]) assert.ok(!JSON.stringify(field).includes(row.importedNotes[0].text), 'private upstream notes never leak into assigned field work')
  assert.ok(!JSON.stringify(field).includes('Billing instructions.txt'))
  assert.equal(field.customers.find(c => c.id === sourceCustomer.id).importedNotes, undefined)
  assert.deepEqual(field.quotes, [])
  assert.deepEqual(field.invoices, [])
  assert.deepEqual(field.enquiries, [])

  // The old tool runs on for some days: a later export brings its new visit, says what changed, and leaves Glove's own work alone.
  const [person] = imported('technicians'), day = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10)
  const linked = await h.command('technician.save', { id: person.id, version: person.version, name: person.name, phone: '512-555-0144' })
  const visitsFile = change => files.map(f => { if (f.name !== 'visits.json') return f; const value = JSON.parse(f.text); change(value.data.visits.nodes); return { ...f, text: JSON.stringify(value) } })
  const later = await h.command('import.stage', { format: 'jobber', balanceAsOf: '2026-10-25', files: visitsFile(nodes => { nodes.push({ ...nodes[0], id: 'synthetic-glove-visit-3', startAt: `${day}T15:00:00Z`, endAt: `${day}T16:00:00Z` }); nodes[0].startAt = '2026-10-23T18:00:00Z'; nodes[0].endAt = '2026-10-23T19:00:00Z' }) })
  assert.deepEqual([later.preview.rejections, later.preview.gone, later.preview.changed.map(c => c.sourceId)], [[], undefined, ['synthetic-glove-visit-1']])
  assert.match(later.preview.changed[0].reason, /^Changed in Jobber since it moved in\. Visit JB-\S+ .* for .*: Glove has time \w{3} Oct 2\d \d\d:00–\d\d:00; this export has time \w{3} Oct 2\d \d\d:00–\d\d:00\. Glove keeps its own/)
  const reassigned = visitsFile(nodes => { nodes[0].assignedUsers.nodes[0].id = 'synthetic-glove-user-2' }).map(f => { if (f.name !== 'users.json') return f; const value = JSON.parse(f.text); value.data.users.nodes.push({ ...value.data.users.nodes[0], id: 'synthetic-glove-user-2', name: { first: 'Second', last: 'Technician', full: 'Second Technician' } }); return { ...f, text: JSON.stringify(value) } })
  assert.match((await stage(reassigned)).preview.changed.map(c => c.reason).join('\n'), /^Changed in Jobber since it moved in\. Visit JB-\S+ .*: Glove has technician Synthetic Technician; this export has technician another technician\. Glove keeps its own.*$/, 'a visit the old tool gave to somebody else is named')
  const laterBatch = await h.command('import.commit', { batchId: later.id, version: later.version, fingerprint: later.preview.fingerprint })
  const caughtUp = await h.state()
  assert.deepEqual(caughtUp.visits.filter(v => v.source?.system === 'Jobber').map(v => v.startAt).sort(), ['2026-10-23T14:00:00.000Z', '2026-11-23T14:00:00.000Z', `${day}T15:00:00.000Z`])
  assert.deepEqual([caughtUp.technicians.find(p => p.id === person.id).phone, caughtUp.invoices.length], [linked.phone, state.invoices.length])
  assert.deepEqual((await stage(files)).preview.gone.map(v => [v.visit.startsWith('JB-'), v.technician]), [[true, person.name]], 'a visit still ahead that left the old tool is named')
  await h.command('import.undo', { batchId: laterBatch.id, version: laterBatch.version, reason: 'Wrong later snapshot' })
  assert.equal((await h.state()).visits.filter(v => v.source?.system === 'Jobber').length, 2, 'undoing the later move-in leaves the first one')

  // Finished in Jobber and never billed there: it arrives completed, so the bill can be made in Glove.
  const unbilled = await h.command('import.stage', { format: 'jobber', files: files.filter(f => ['clients.json','properties.json','jobs.json','requests.json','quotes.json'].includes(f.name)).map(f => ({ ...f, text: f.text.replace('"archived"', '"REQUIRES_INVOICING"').replaceAll('synthetic-glove-', 'synthetic-glove-finished-') })) })
  await h.command('import.commit', { batchId: unbilled.id, version: unbilled.version, fingerprint: unbilled.preview.fingerprint })
  const finished = (await h.state()).jobs.find(j => j.source?.id === 'synthetic-glove-finished-job-2')
  assert.deepEqual([finished.status, finished.importedStatus], ['completed', 'REQUIRES_INVOICING'])
  const bill = await h.command('invoice.prepare', { jobId: finished.id, lines: [{ description: 'Work finished in Jobber', quantity: '1', unitPrice: '185.00', tax: 'FREE' }] })
  assert.equal(bill.revisions[0].totals.total, '185.00')
})
  await scenario(t, 'an undo that takes several passes holds its records until it finishes', async (t) => {
  const h = await installation()
  t.after(() => h.close())
  const b = await business(h)
  const companies = Array.from({ length: 600 }, (_, i) => ({ uuid: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, active: 1, name: `Client ${i}`, address: `${i} George St, Sydney NSW 2000`, edit_date: '2026-09-01 10:00:00' }))
  const staged = await h.command('import.stage', { files: [{ name: 'company.json', text: JSON.stringify(companies) }] })
  const send = async (type, payload, as = h.owner()) => (await h.request('/api/glove/commands', { method: 'POST', as, body: { commandId: crypto.randomUUID(), type, payload } })).json()
  let committed
  do committed = await send('import.commit', { batchId: staged.id, version: staged.version, fingerprint: staged.preview.fingerprint })
  while (!committed.ok && committed.error.code === 'IMPORT_INCOMPLETE')
  assert.equal(committed.ok, true, JSON.stringify(committed))
  const movedIn = async () => (await h.state()).customers.filter(c => c.id.startsWith('sm8-'))
  assert.equal((await movedIn()).length, 600)

  const first = await send('import.undo', { batchId: staged.id, version: committed.result.version, reason: 'Wrong export' })
  assert.equal(first.ok, false, 'this undo needs more than one pass')
  assert.equal(first.error.code, 'IMPORT_INCOMPLETE')
  const midway = await h.state()
  assert.equal(midway.imports.find(i => i.id === staged.id).status, 'undoing', 'the screen shows the undo is part-way')
  const remaining = (await movedIn())[0]
  const enquiry = await send('enquiry.create', { customerId: remaining.id, description: 'Customer rang about a leak' }, b.dispatcher.cookie)
  assert.equal(enquiry.error?.code, 'IMPORT_UNDOING', 'no new work may refer to a record that is being undone')
  const edit = await send('customer.save', { id: remaining.id, version: remaining.version, name: 'Renamed mid-undo' }, b.dispatcher.cookie)
  assert.equal(edit.error?.code, 'IMPORT_UNDOING', 'nor may it be edited')
  await b.dispatcher.run('customer.save', { name: 'Walk-in customer' })

  let undone = first
  while (!undone.ok && undone.error.code === 'IMPORT_INCOMPLETE') undone = await send('import.undo', { batchId: staged.id, version: committed.result.version, reason: 'Wrong export' })
  assert.equal(undone.ok, true, JSON.stringify(undone))
  const s = await h.state()
  assert.equal(s.customers.filter(c => c.id.startsWith('sm8-')).length, 0, 'every moved-in record is gone')
  assert.ok(s.customers.some(c => c.name === 'Walk-in customer'), 'unrelated desk work carried on')
  assert.equal(s.imports.find(i => i.id === staged.id).status, 'undone')
})

  await scenario(t, 'Imported provider exports retain records and refuse unsafe undo for every supported source', async t => {
  for (const system of ['fieldpulse', 'workiz', 'servicetitan']) {
    await scenario(t, `${system === 'servicetitan' ? 'MOVE-003, MOVE-009' : 'MOVE-004, MOVE-010'} ${system}: saved exports preview, preserve source records, prices, balances, visits, notes and attachment bytes, repeat once, and undo without touching native work`, async t => {
  const h = await installation(); t.after(() => h.close())
  const b = await business(h), files = await exportedFixture(system), snapshot = '2026-10-22'
  if (system !== 'fieldpulse') await openingInvoiceLinks(t, system, '901', '216.50')
  const before = await h.state(), beforeMail = h.email.sent.length
  await b.office.run('import.stage', { format: system, files, balanceAsOf: snapshot }, { error: 'FORBIDDEN' })
  const staged = await h.command('import.stage', { format: system, files, balanceAsOf: snapshot })
  assert.equal(staged.system.toLowerCase(), system)
  assert.deepEqual(staged.preview.rejections, [], 'every documented fixture row maps')
  assert.equal(staged.status, 'previewed')
  assert.equal((await h.state()).jobs.length, before.jobs.length, 'dry run writes no work')
  assert.equal(staged.fileSummary.length, files.length)
  for (const original of files) {
    const expected = Buffer.from(original.text ?? original.base64, original.text === undefined ? 'base64' : 'utf8')
    const { createHash } = await import('node:crypto')
    const f = staged.fileSummary.find(x => x.name === original.name)
    assert.equal(f.size, expected.length); assert.equal(f.sha256, createHash('sha256').update(expected).digest('hex'))
  }
  if (system === 'workiz') assert.ok(staged.preview.unmappedFields.jobs.includes('unsupportedSourceField'))
  await h.command('import.commit', { batchId: staged.id, version: staged.version, fingerprint: 'unreviewed' }, { error: 'IMPORT_REVIEW' })
  const committed = await h.command('import.commit', { batchId: staged.id, version: staged.version, fingerprint: staged.preview.fingerprint })
  const once = await h.state(), imported = kind => once[kind].filter(r => r.source?.system?.toLowerCase() === system || r.importSource?.system?.toLowerCase() === system)
  assert.equal(imported('customers').length, 1)
  const expectedSourceIds = system === 'workiz' ? ['synthetic-glove-1','synthetic-glove-3','synthetic-glove-4','synthetic-glove-8','synthetic-glove-9'] : system === 'fieldpulse' ? ['1','4','5','6','7'] : ['1','6','7','12','14']
  assert.deepEqual(['customers','services','jobs','quotes','invoices'].map(kind => imported(kind).find(r => kind === 'jobs' ? r.id === imported('invoices')[0].jobId : kind === 'services' ? r.kind === 'service' : true)?.source.id), expectedSourceIds, 'each primary source ID is kept exactly')
  assert.ok(imported('sites').length >= 1)
  assert.equal(imported('services').length, 2)
  const product = imported('services').find(s => s.kind === 'material')
  assert.equal(product.name, 'Synthetic replacement filter'); assert.equal(product.unitPrice, '10.00'); assert.equal(product.unitCost, '3.00'); assert.equal(product.tax, 'FREE')
  assert.equal(imported('jobs').length, system === 'fieldpulse' ? 3 : 2)
  assert.equal(imported('visits').length, system === 'servicetitan' ? 1 : 2)
  assert.equal(imported('quotes').length, 1)
  assert.equal(imported('invoices').length, 1)
  const invoice = imported('invoices')[0]
  assert.equal(invoice.status, 'imported')
  assert.equal(invoice.openingBalance.amount, '76.50'); assert.equal(invoice.openingBalance.asOf, snapshot)
  assert.equal(invoice.openingBalance.notForPosting, true)
  assert.equal(invoice.dates.termsDays, 14, 'the source issue/due interval is preserved rather than invented as zero')
  assert.equal(invoice.revisions[0].totals.total, '216.50')
  assert.equal(invoice.revisions[0].approval, null)
  assert.equal(imported('quotes')[0].revisions[0].approval, null)
  const pricedService = imported('services').find(s => s.unitPrice === '100.00')
  assert.ok(pricedService)
  assert.equal(pricedService.unitCost, system === 'workiz' ? '40.00' : system === 'servicetitan' ? '30.00' : '25.00')
  assert.equal(imported('technicians')[0].operatorId, null, 'no imported person receives a sign-in or source role')
  const visit = imported('visits').find(v => v.jobId === invoice.jobId), job = imported('jobs').find(j => j.id === visit.jobId)
  assert.equal(visit.jobId, job.id); assert.equal(visit.technicianId, imported('technicians')[0].id)
  assert.ok(imported('captures').some(c => c.kind === 'note'))
  const attachment = imported('captures').find(c => c.kind === 'attachment')
  assert.equal(attachment.bytes.status, 'retained')
  const originals = (await h.db.prepare('SELECT * FROM ik_originals').all()).results
  const original = originals.find(o => o.sha256 === attachment.bytes.sha256)
  assert.ok(original, 'the exact attachment is in journal custody')
  const chunks = (await h.db.prepare('SELECT bytes FROM ik_d1_original_chunks WHERE job_id=? AND kind=? AND original_key=? ORDER BY ordinal').bind(original.job_id, original.kind, original.original_key).all()).results
  const kept = chunks.length ? Buffer.from(chunks.map(c => c.bytes).join(''), 'base64') : Buffer.from(original.bytes)
  assert.equal(kept.toString(), 'synthetic-glove-attachment\n', 'original bytes, not just a descriptor, survive commit')
  if (system !== 'servicetitan') assert.deepEqual(imported('visits').map(v => v.local.date).sort(), ['2026-10-23','2026-11-23'], 'both existing source occurrences arrive exactly once')
  if (system === 'fieldpulse') assert.ok(imported('jobs').every(j => j.importedRecurrence.parentId === '20'), 'the source recurring group is retained across its occurrences')
  if (system === 'servicetitan') {
    const equipment = imported('equipment')[0]
    assert.equal(equipment.siteId, job.siteId); assert.equal(equipment.serial, 'synthetic-glove-serial')
    assert.equal(equipment.manufacturerWarrantyUntil, '2028-01-01')
    const agreement = imported('agreements')[0]
    const response = await (await h.request('/api/glove/agreements')).json()
    const member = response.agreements.find(a => a.id === agreement.id)
    assert.deepEqual([member.entitlements.included, member.entitlements.used, member.entitlements.left, member.entitlements.next], [3, 1, 2, '2026-07-15'])
    assert.equal(agreement.siteId, job.siteId); assert.equal(agreement.plan.price, '240.00')
    assert.equal(agreement.sourceTerms.billingFrequency, 'Annually')
    assert.equal(agreement.plan.repairDiscountPercent, null, 'an unavailable source member discount is not reported as zero')
    assert.deepEqual(agreement.importedEntitlements.map(e => e.due), ['2026-01-15','2026-07-15','2026-11-15'])
    const recurrence = imported('jobs').find(j => j.importedRecurrence)
    assert.equal(recurrence.importedRecurrence.source.recurrenceInterval, 6)
    assert.equal(recurrence.importedRecurrence.active, false)
    assert.deepEqual(recurrence.importedRecurrence.proposal.rule, { unit: 'month', interval: 6, months: null, day: 15, nth: null, weekday: null })
    assert.equal(recurrence.importedRecurrence.proposal.coveredThrough, '2026-11-15')
    assert.equal(recurrence.series, undefined, 'the imported rule never generates bookings without a person')
    assert.ok(!JSON.stringify(recurrence).includes('estimatedPayrollCost'), 'raw payroll amounts never enter a technician-visible job')
    const sourceEventsResponse = await h.request('/api/glove/due-visits?through=2026-12-31')
    assert.equal(sourceEventsResponse.status, 200)
    const sourceEvents = await sourceEventsResponse.json()
    assert.deepEqual(sourceEvents.visits.filter(v => v.agreementId === agreement.id).map(v => v.due), ['2026-07-15','2026-11-15'], 'the source-completed event never becomes outstanding again')
  }
  const readAging = async date => (await (await h.request(`/api/glove/reports/receivables.json?asOf=${date}`)).json())
  const aging = await readAging(snapshot)
  assert.equal(aging.customers.find(c => c.customerId === invoice.customerId).total, '76.50')
  assert.equal((await readAging('2026-10-21')).customers.length, 0, 'a later balance snapshot does not rewrite history')
  const revenue = await (await h.request('/api/glove/reports/revenue.json?from=2026-10-01&to=2026-10-31')).json()
  assert.equal(revenue.total.revenue, '0.00', 'imported balances are not new sales')
  await h.command('invoice.approve', { invoiceId: invoice.id, version: invoice.version, revision: 1 }, { error: 'IMPORTED_INVOICE' })
  await h.command('invoice.revise', { invoiceId: invoice.id, version: invoice.version, lines: [], reason: 'Cannot repost history' }, { error: 'IMPORTED_INVOICE' })
  await h.command('invoice.export', {}, { error: 'NOTHING_TO_EXPORT' })
  assert.equal(h.email.sent.length, beforeMail, 'an import sends no customer message')
  const exported = await (await h.request('/api/glove/export')).json()
  assert.ok(exported.invoices.some(i => i.id === invoice.id && i.openingBalance.amount === '76.50'))
  const again = await h.command('import.stage', { format: system, files, balanceAsOf: snapshot })
  assert.ok(again.preview.alreadyMovedIn > 0)
  await h.command('import.commit', { batchId: again.id, version: again.version, fingerprint: again.preview.fingerprint })
  const twice = await h.state()
  for (const kind of ['customers','sites','services','technicians','enquiries','jobs','visits','quotes','invoices','captures','equipment','agreements']) assert.equal(twice[kind].length, once[kind].length, `${kind} unchanged on retry`)
  const native = await h.command('customer.save', { name: 'Synthetic native customer' })
  await h.command('import.undo', { batchId: committed.id, version: committed.version, reason: 'Reviewed the wrong source snapshot' })
  const undone = await h.state()
  for (const kind of ['sites','services','technicians','jobs','visits','quotes','invoices','captures','equipment','agreements']) assert.equal(undone[kind].length, before[kind].length, `${kind} reversed`)
  assert.ok(undone.customers.some(c => c.id === native.id), 'native work survives undo')
})
  }
  for (const system of ['fieldpulse', 'workiz', 'servicetitan']) {
    await scenario(t, `${system === 'servicetitan' ? 'MOVE-003, MOVE-009' : 'MOVE-004, MOVE-010'} ${system}: missing parents and invalid amounts are explained in preview; a native edit prevents destructive undo`, async t => {
  const h = await installation(); t.after(() => h.close()); await business(h)
  const files = await exportedFixture(system)
  const orphan = await h.command('import.stage', { format: system, files: files.filter(f => f.name !== (system === 'workiz' ? 'clients.json' : 'customers.json')) })
  assert.ok(orphan.preview.rejections.some(r => r.kind === 'jobs'), 'a missing customer refuses the job')
  assert.ok(orphan.preview.rejections.some(r => r.kind === 'invoices'), 'and its dependent invoice')
  const raw = structuredClone(files), item = raw.find(f => f.name === (system === 'servicetitan' ? 'services.json' : 'items.json')), body = JSON.parse(item.text), first = (body.data ?? body.response)[0]
  first[system === 'fieldpulse' ? 'default_unit_price' : 'price'] = 'not an amount'
  item.text = JSON.stringify(body)
  const invalid = await h.command('import.stage', { format: system, files: raw })
  assert.ok(invalid.preview.rejections.some(r => r.kind === (system === 'servicetitan' ? 'services' : 'items') && /amount/.test(r.reason)))
  assert.equal((await h.state()).imports.length, 2, 'invalid source rows remain reviewable, without product writes')
  if (system === 'workiz') {
    const unsupported = structuredClone(files), priceBook = unsupported.find(f => f.name === 'items.json'), sourceItems = JSON.parse(priceBook.text)
    sourceItems.data[0].type = 'warranty'; priceBook.text = JSON.stringify(sourceItems)
    const typeReview = await h.command('import.stage', { format: system, files: unsupported })
    assert.ok(typeReview.preview.rejections.some(r => r.kind === 'items' && /exact native mapping/.test(r.reason)), 'a documented Workiz warranty item is not silently changed into a stock product')
  }
  const cancelledFiles = structuredClone(files), jobFile = cancelledFiles.find(f => f.name === 'jobs.json'), sourceJobs = JSON.parse(jobFile.text), sourceJob = (sourceJobs.data ?? sourceJobs.response)[0]
  sourceJob[system === 'servicetitan' ? 'jobStatus' : 'status'] = system === 'servicetitan' ? 'Canceled' : system === 'fieldpulse' ? 5 : 'Canceled'
  if (system === 'servicetitan') { const appointment = cancelledFiles.find(f => f.name === 'appointments.json'), value = JSON.parse(appointment.text); value.data[0].status = 'Canceled'; appointment.text = JSON.stringify(value) }
  jobFile.text = JSON.stringify(sourceJobs)
  const staged = await h.command('import.stage', { format: system, files: cancelledFiles })
  const batch = await h.command('import.commit', { batchId: staged.id, version: staged.version, fingerprint: staged.preview.fingerprint })
  const cancelledVisit = (await h.state()).visits.find(v => v.source?.system?.toLowerCase() === system && v.status === 'cancelled')
  assert.ok(cancelledVisit); assert.match(cancelledVisit.cancelled.reason, /Canceled in/)
  const customer = (await h.state()).customers.find(c => c.source?.system?.toLowerCase() === system)
  await h.command('customer.save', { id: customer.id, version: customer.version, name: 'Synthetic corrected customer' })
  await h.command('import.undo', { batchId: batch.id, version: batch.version, reason: 'Keep the native correction' }, { error: 'NATIVE_EDIT_CONFLICT' })
  assert.equal((await h.state()).customers.find(c => c.id === customer.id).name, 'Synthetic corrected customer')
})
  }
})

  await scenario(t, 'MOVE-004, MOVE-010 FieldPulse recurring report retains one schedule, requires explicit activation after all exported work, and names unsupported definitions', async t => {
  const h = await installation(); t.after(() => h.close()); const b = await business(h)
  const files = await exportedFixture('fieldpulse')
  const stage = input => h.command('import.stage', { format: 'fieldpulse', files: input })
  const staged = await stage(files)
  assert.deepEqual(staged.preview.rejections, [])
  const committed = await h.command('import.commit', { batchId: staged.id, version: staged.version, fingerprint: staged.preview.fingerprint })
  const state = await h.state(), schedules = state.jobs.filter(j => j.source?.kind === 'recurring-jobs')
  assert.equal(schedules.length, 1, 'one generator proposal per source group, rather than one per occurrence')
  const job = schedules[0], proposal = job.importedRecurrence.proposal
  assert.equal(job.source.id, '20'); assert.equal(job.importedRecurrence.source['Recurring Time - Frequency'], 'Every week on Tuesday')
  assert.deepEqual([proposal.from, proposal.until, proposal.coveredThrough], ['2026-10-20', '2026-12-29', '2026-11-24'])
  assert.equal(job.series, undefined)
  assert.equal(state.visits.filter(v => v.source?.system === 'FieldPulse').length, 2, 'only exported visits exist until activation')
  const input = { jobId: job.id, version: job.version, importedRule: true, technicianId: b.priya.id, start: '09:00', end: '10:00', until: '2026-12-29' }
  await h.command('series.create', { ...input, date: '2026-11-24' }, { error: 'IMPORT_RECURRENCE' })
  await h.command('series.create', { ...input, date: '2026-11-25' }, { error: 'IMPORT_RECURRENCE' })
  await h.command('series.create', { ...input, date: '2026-12-01', until: null }, { error: 'IMPORT_RECURRENCE' })
  await h.command('series.create', { ...input, date: '2026-12-01' })
  assert.deepEqual((await h.state()).visits.filter(v => v.jobId === job.id).map(v => v.local.date).sort(), ['2026-12-01','2026-12-08','2026-12-15','2026-12-22','2026-12-29'])
  await h.command('import.undo', { batchId: committed.id, version: committed.version, reason: 'Preserve new native work' }, { error: 'IMPORT_DEPENDENTS' })
  const changeReport = value => files.map(f => f.name === 'recurring-jobs.csv' ? { ...f, text: value(f.text) } : f)
  const unsupported = await stage(changeReport(text => text.replace('Every week on Tuesday', 'Every month on the 31st')))
  assert.ok(unsupported.preview.unmappedFields['recurring-jobs'].some(f => f.includes('no exact native mapping')))
  const invalid = await stage(changeReport(text => text.replace('2026-12-29', '2026-02-30')))
  assert.ok(invalid.preview.unmappedFields['recurring-jobs'].some(f => /date/i.test(f)))
  const orphan = await stage(changeReport(text => text.replace('\n20,', '\n999,')))
  assert.ok(orphan.preview.rejections.some(r => r.kind === 'recurring-jobs' && /recurring_parent_id/.test(r.reason)))
  // A late manual exception is also exported work, even beyond the report watermark.
  const late = changeReport(text => text.replace('No,2026-12-29', 'Yes,')), jobs = late.find(f => f.name === 'jobs.json'), source = JSON.parse(jobs.text)
  source.response[1].start_time = '2027-01-04T09:00:00-06:00'; source.response[1].end_time = '2027-01-04T10:00:00-06:00'; jobs.text = JSON.stringify(source)
  const extended = await stage(late)
  assert.deepEqual(extended.preview.rejections, [])
  // Inspect the dry run through a fresh installation, without prior source-identity reuse.
  const fresh = await installation(); t.after(() => fresh.close()); await business(fresh)
  const next = await fresh.command('import.stage', { format: 'fieldpulse', files: late })
  await fresh.command('import.commit', { batchId: next.id, version: next.version, fingerprint: next.preview.fingerprint })
  const moved = (await fresh.state()).jobs.find(j => j.source?.kind === 'recurring-jobs')
  assert.equal(moved.importedRecurrence.proposal.until, null)
  assert.equal(moved.importedRecurrence.proposal.coveredThrough, '2027-01-05', 'the late source exception is January 5 in the business timezone')
})

  await scenario(t, 'MOVE-003, MOVE-009 an ongoing multi-location membership keeps one identity and offers each outstanding source event only at its own site', async t => {
  const h = await installation(); t.after(() => h.close()); const b = await business(h)
  const files = await exportedFixture('servicetitan')
  const change = (name, edit) => { const f = files.find(f => f.name === name), value = JSON.parse(f.text); edit(value.data); f.text = JSON.stringify(value) }
  change('recurring-services.json', rows => { rows[0].to = '2028-12-31T00:00:00Z' })
  change('memberships.json', rows => { rows[0].to = null; rows[0].duration = null })
  change('locations.json', rows => rows.push({ ...rows[0], id: 25, name: 'Second site', address: { street: '80 Synthetic St', city: 'Chicago', state: 'IL', zip: '60601' } }))
  change('services.json', rows => rows.push({ ...rows[0], id: 28, code: 'SYNTHETIC-ST-SECOND', displayName: 'Second-site coil cleaning' }))
  change('invoice-templates.json', rows => rows.push({ id: 29, name: 'Second-site included work', total: 0, items: [{ id: 30, skuId: 28, skuType: 'Service', quantity: 2, unitPrice: 0 }] }))
  change('recurring-services.json', rows => rows.push({ ...rows[0], id: 26, locationId: 25, invoiceTemplateId: 29, name: 'Second site recurring care', to: null }))
  change('recurring-service-events.json', rows => rows.push({ id: 27, locationRecurringServiceId: 26, membershipId: 18, date: '2026-12-22T00:00:00Z', status: 'NotAttempted', locationRecurringServiceName: 'Second site care' }))
  const staged = await h.command('import.stage', { format: 'servicetitan', files })
  assert.deepEqual(staged.preview.rejections, [])
  await h.command('import.commit', { batchId: staged.id, version: staged.version, fingerprint: staged.preview.fingerprint })
  const state = await h.state(), agreement = state.agreements.find(a => a.source?.system === 'ServiceTitan')
  assert.equal(state.agreements.filter(a => a.source?.id === '18').length, 1, 'a source membership is never split into several identities or charges')
  assert.equal(agreement.endDate, null)
  assert.equal(agreement.siteIds.length, 2)
  const members = await h.request('/api/glove/agreements').then(r => r.json())
  assert.equal(members.agreements.find(a => a.id === agreement.id).active, true, 'ongoing source term remains active')
  const due = await h.request('/api/glove/due-visits?through=2026-12-31').then(r => r.json())
  const second = due.visits.find(v => v.agreementId === agreement.id && v.address.includes('80 Synthetic St'))
  assert.ok(second)
  for (const firstSite of due.visits.filter(v => v.agreementId === agreement.id && v.siteId === agreement.siteId)) await b.office.run('job.create', { customerId: agreement.customerId, siteId: firstSite.siteId, agreementId: agreement.id, agreementVisitIndex: firstSite.index, title: 'Reserve first-site source work' })
  const reserving = await h.request('/api/glove/agreements').then(r => r.json())
  assert.equal(reserving.agreements.find(a => a.id === agreement.id).entitlements.nextSiteId, second.siteId, 'the next booking chooses an unreserved entitlement at its actual site')
  await b.office.run('job.create', { customerId: agreement.customerId, siteId: agreement.siteId, agreementId: agreement.id, agreementVisitIndex: second.index, title: 'Wrong source location' }, { error: 'ENTITLEMENT' })
  const job = await b.office.run('job.create', { customerId: agreement.customerId, siteId: second.siteId, agreementId: agreement.id, agreementVisitIndex: second.index, title: 'Imported second-site included service' })
  assert.equal(job.totals.total, '0.00')
  assert.notEqual(job.lines[0].serviceId, agreement.plan.visitServiceId, 'different source recurring services do not inherit the first template SKU')
  assert.equal(job.lines[0].description, 'Second-site coil cleaning')
  assert.equal(job.lines[0].quantity, '2')
  assert.equal(state.services.find(s => s.id === job.lines[0].serviceId).source.id, '28')
  await b.office.run('visit.book', { jobId: job.id, technicianId: b.priya.id, date: '2026-12-22', start: '09:00', end: '10:00' })
  const updated = await h.request('/api/glove/due-visits?through=2026-12-31').then(r => r.json())
  const booked = updated.visits.find(v => v.agreementId === agreement.id && v.index === second.index)
  assert.equal(booked.booked, true); assert.equal(booked.siteId, second.siteId)
  const customer = state.customers.find(c => c.id === agreement.customerId)
  const plan = await h.command('plan.save', { name: 'Annual maintenance', price: '120.00', termMonths: 12, includedVisits: 2, visitServiceId: b.service.id })
  for (const [siteId, date] of [[agreement.siteId, '2026-10-20'], [second.siteId, '2026-10-21']]) {
    const site = state.sites.find(s => s.id === siteId)
    const invoice = await paidInvoice(h, { ...b, customer, site }, date)
    await b.office.run('agreement.enrollCheckout', { invoiceId: invoice.id, invoiceVersion: invoice.version, planId: plan.id, planVersion: plan.version, accepted: true }, { error: 'AGREEMENT' })
  }
  assert.deepEqual((await h.state()).agreements, state.agreements, 'checkout cannot create a duplicate term at either site of an ongoing membership')
})
  await scenario(t, 'MOVE-003, MOVE-009 source recurrence activates only after explicit review, never replays exported events, and unsupported rules are named', async t => {
  const h = await installation(); t.after(() => h.close()); const b = await business(h)
  const files = await exportedFixture('servicetitan'), source = files.find(f => f.name === 'recurring-services.json'), rows = JSON.parse(source.text)
  rows.data[0].to = '2028-12-31T00:00:00Z'; source.text = JSON.stringify(rows)
  const staged = await h.command('import.stage', { format: 'servicetitan', files })
  assert.deepEqual(staged.preview.rejections, [])
  const batch = await h.command('import.commit', { batchId: staged.id, version: staged.version, fingerprint: staged.preview.fingerprint })
  const state = await h.state(), job = state.jobs.find(j => j.importedRecurrence)
  assert.equal(state.visits.filter(v => v.jobId === job.id).length, 0)
  const input = { jobId: job.id, version: job.version, importedRule: true, technicianId: b.priya.id, start: '09:00', end: '10:00', until: '2028-12-31' }
  await h.command('series.create', { ...input, date: '2026-07-15' }, { error: 'IMPORT_RECURRENCE' })
  await h.command('series.create', { ...input, date: '2027-02-15' }, { error: 'IMPORT_RECURRENCE' })
  await h.command('series.create', { ...input, date: '2027-01-15', until: null }, { error: 'IMPORT_RECURRENCE' })
  const active = await h.command('series.create', { ...input, date: '2027-01-15' })
  assert.deepEqual(active.series.revisions[0].rule, job.importedRecurrence.proposal.rule)
  const visits = (await h.state()).visits.filter(v => v.jobId === job.id)
  assert.deepEqual(visits.map(v => v.local.date).sort(), ['2027-01-15','2027-07-15'])
  assert.ok(visits.every(v => v.technicianId === b.priya.id))
  await h.command('import.undo', { batchId: batch.id, version: batch.version, reason: 'Must preserve the newly activated native visits' }, { error: 'IMPORT_DEPENDENTS' })
  assert.equal((await h.state()).visits.filter(v => v.jobId === job.id).length, 2)
  const unknown = await exportedFixture('servicetitan'), unsupported = unknown.find(f => f.name === 'recurring-services.json'), raw = JSON.parse(unsupported.text)
  raw.data[0].recurrenceDaysOfMonth = [1,15]; unsupported.text = JSON.stringify(raw)
  const preview = await h.command('import.stage', { format: 'servicetitan', files: unknown })
  assert.ok(preview.preview.unmappedFields['recurring-services'].some(f => f.includes('no exact native rule')))
})

  await scenario(t, 'MOVE-002, MOVE-008 Housecall Pro saved responses preview prices, balances and recurring visits, repeat unchanged and undo without removing native work', async t => {
  const h = await installation(); t.after(() => h.close()); const b = await business(h)
  const files = await exportedFixture('housecallpro'), before = await h.state(), beforeMail = h.email.sent.length
  await openingInvoiceLinks(t, 'housecallpro', '1001', '206.50')
  const stage = input => h.command('import.stage', { format: 'housecallpro', files: input, balanceAsOf: '2026-10-22' })
  await b.office.run('import.stage', { format: 'housecallpro', files }, { error: 'FORBIDDEN' })
  const staged = await stage(files)
  assert.deepEqual(staged.preview.rejections, [])
  assert.equal((await h.state()).jobs.length, before.jobs.length)
  assert.ok(staged.preview.unmappedFields.customers.includes('unsupportedSourceField'))
  assert.ok(staged.preview.unmappedFields.employees.includes('role'))
  assert.ok(staged.preview.unmappedFields.jobs.includes('recurrence_rule'))
  const { createHash } = await import('node:crypto')
  for (const f of files) assert.equal(staged.fileSummary.find(x => x.name === f.name).sha256, createHash('sha256').update(Buffer.from(f.text ?? f.base64, f.text === undefined ? 'base64' : 'utf8')).digest('hex'))
  await h.command('import.commit', { batchId: staged.id, version: staged.version, fingerprint: 'unreviewed' }, { error: 'IMPORT_REVIEW' })
  const committed = await h.command('import.commit', { batchId: staged.id, version: staged.version, fingerprint: staged.preview.fingerprint })
  const state = await h.state(), rows = kind => state[kind].filter(r => (r.importSource ?? r.source)?.system === 'HousecallPro')
  assert.equal(rows('customers')[0].source.id, 'synthetic-glove-customer')
  assert.equal(rows('customers')[0].importedDoNotService, true)
  assert.equal(rows('sites')[0].customerId, rows('customers')[0].id)
  assert.equal(rows('technicians')[0].operatorId, null)
  assert.deepEqual(rows('services').map(s => [s.source.id,s.kind,s.unitPrice,s.unitCost,s.tax]).sort(), [['synthetic-glove-material','material','10.00','3.00','FREE'],['synthetic-glove-service','service','100.00','25.00','TAXABLE']])
  assert.deepEqual(rows('visits').map(v => [v.local.date,v.status]).sort(), [['2026-10-23','booked'],['2026-11-23','completed']])
  for (const visit of rows('visits')) { assert.ok(rows('jobs').some(j => j.id === visit.jobId)); assert.equal(visit.technicianId, rows('technicians')[0].id) }
  assert.ok(rows('jobs').every(j => j.importedRecurrence.active === false && !j.series))
  const invoice = rows('invoices')[0]
  assert.equal(invoice.jobId, rows('jobs').find(j => j.source.id === 'synthetic-glove-job_1').id)
  assert.deepEqual([invoice.openingBalance.amount,invoice.openingBalance.asOf,invoice.openingBalance.notForPosting,invoice.revisions[0].totals.total,invoice.revisions[0].approval], ['76.50','2026-10-22',true,'206.50',null])
  assert.deepEqual(invoice.revisions[0].lines.map(l => [l.description, l.total]), [['Synthetic inspection','200.00'],['Synthetic source discount','-10.00']])
  const lead = rows('enquiries')[0]
  assert.equal(lead.importSource.id, 'synthetic-glove-lead')
  assert.equal(lead.customerId, rows('customers')[0].id)
  assert.equal(lead.siteId, rows('sites')[0].id)
  assert.equal(lead.status, 'new')
  assert.equal(lead.importedLeadSource, 'Synthetic referral')
  assert.equal(lead.description, 'Housecall Pro lead 101: Needs inspection')
  assert.equal(lead.acknowledgment, undefined, 'historical leads queue no new reply')
  const sourceReport = await (await h.request('/api/glove/reports/sources')).json()
  assert.equal(sourceReport.sources.find(s => s.source === 'housecallpro').requests, 2)
  assert.equal(sourceReport.pipeline.find(s => s.stage === 'new').requests.find(r => r.id === lead.id).ageDays, null)
  assert.equal(rows('enquiries').find(e => e.importSource.id === 'synthetic-glove-lost-lead').status, 'lost')
  const conversation = await h.request(`/api/glove/conversation?customerId=${lead.customerId}`)
  assert.equal(conversation.status, 200)
  assert.equal((await conversation.json()).entries.filter(e => e.kind === 'request').length, 2)
  const history = await h.request(`/api/glove/sites/${lead.siteId}/history`)
  assert.equal(history.status, 200)
  assert.equal((await history.json()).entries.filter(e => e.kind === 'request').length, 2)
  assert.equal(rows('captures').find(c => c.kind === 'note').text, 'Synthetic source job note')
  const attachment = rows('captures').find(c => c.kind === 'attachment')
  assert.equal(attachment.bytes.status, 'retained')
  assert.equal(attachment.bytes.sha256, createHash('sha256').update('synthetic-glove-attachment\n').digest('hex'))
  const aging = await (await h.request('/api/glove/reports/receivables.json?asOf=2026-10-22')).json()
  assert.equal(aging.customers.find(c => c.customerId === invoice.customerId).total, '76.50')
  await h.command('invoice.approve', { invoiceId: invoice.id, version: invoice.version, revision: 1 }, { error: 'IMPORTED_INVOICE' })
  const exported = await (await h.request('/api/glove/export')).json()
  assert.ok(exported.invoices.some(i => i.id === invoice.id && i.openingBalance.amount === '76.50'))
  assert.equal(h.email.sent.length, beforeMail, 'importing sends no customer message')
  const again = await stage(files)
  assert.ok(again.preview.alreadyMovedIn > 0)
  await h.command('import.commit', { batchId: again.id, version: again.version, fingerprint: again.preview.fingerprint })
  const twice = await h.state()
  for (const kind of ['customers','sites','technicians','services','jobs','visits','invoices','captures','enquiries']) assert.equal(twice[kind].length, state[kind].length)
  const native = await h.command('customer.save', { name: 'Synthetic native customer' })
  await h.command('import.undo', { batchId: committed.id, version: committed.version, reason: 'Wrong Housecall snapshot' })
  const undone = await h.state()
  for (const kind of ['sites','technicians','services','jobs','visits','invoices','captures','enquiries']) assert.equal(undone[kind].length, before[kind].length)
  assert.ok(undone.customers.some(c => c.id === native.id))

  const orphan = await stage(files.filter(f => f.name !== 'customers.json'))
  assert.ok(orphan.preview.rejections.some(r => r.kind === 'jobs'))
  const invalid = files.map(f => f.name === 'services.json' ? { ...f, text: f.text.replace('10000', '10.5') } : f)
  assert.ok((await stage(invalid)).preview.rejections.some(r => r.kind === 'services' && /cents/.test(r.reason)))
  const mutateInvoice = change => files.map(f => { if (!f.name.startsWith('job-invoices-')) return f; const value = JSON.parse(f.text); change(value.invoices[0]); return { ...f, text: JSON.stringify(value) } })
  for (const change of [i => { i.discounts[0].amount = -1 }, i => { i.discounts[0].amount = 1001 }, i => { i.items[0].amount = 19999 }]) {
    const rejected = await stage(mutateInvoice(change))
    assert.ok(rejected.preview.rejections.some(r => r.kind === 'job-invoices'), 'inconsistent invoice amounts are refused')
  }
  const orphanLead = await stage(files.filter(f => !['customers.json', 'jobs.json'].includes(f.name)))
  assert.ok(orphanLead.preview.rejections.some(r => r.kind === 'leads'))
  const missing = await stage(files.filter(f => !f.base64))
  assert.equal(missing.preview.missingAttachments.length, 1)
  const fresh = await stage(files), applied = await h.command('import.commit', { batchId: fresh.id, version: fresh.version, fingerprint: fresh.preview.fingerprint })
  const customer = (await h.state()).customers.find(c => c.source?.system === 'HousecallPro')
  await h.command('customer.save', { id: customer.id, version: customer.version, name: 'Synthetic edited customer' })
  await h.command('import.undo', { batchId: applied.id, version: applied.version, reason: 'Keep native edit' }, { error: 'NATIVE_EDIT_CONFLICT' })
  assert.equal((await h.state()).customers.find(c => c.id === customer.id).name, 'Synthetic edited customer')
})
})

async function moveIn(h) {
  const staged = await h.command('import.stage', { files: await files() })
  return h.command('import.commit', { batchId: staged.id, version: staged.version, fingerprint: staged.preview.fingerprint })
}

// MOVE-004: the adapter is exercised through the same production command and
// read doors as an owner, including the destructive journal path.
import { exportedFixture } from '../fixtures/movein.mjs'

// Exercise the existing accounting review after moving in a complete saved export.
// Original document numbers identify history; display prefixes must not break linking.
async function openingInvoiceLinks(t, system, expectedNumber, expectedTotal) {
  const h = await installation({ at: '2026-10-22T12:00:00Z' }); t.after(() => h.close())
  await h.command('business.save', { name: 'Synthetic Glove', currency: 'USD', timezone: 'UTC' })
  const staged = await h.command('import.stage', { format: system, files: await exportedFixture(system), balanceAsOf: '2026-10-22' })
  assert.deepEqual(staged.preview.rejections, [])
  await h.command('import.commit', { batchId: staged.id, version: staged.version, fingerprint: staged.preview.fingerprint })
  const state = await h.state(), invoice = state.invoices[0], customer = state.customers[0]
  assert.equal(state.invoices.length, 1)
  assert.equal(invoice.importedInvoiceNumber, expectedNumber)
  assert.equal(invoice.openingBalance.amount, '76.50')
  assert.equal(invoice.openingBalance.sourceTotal, expectedTotal)
  assert.notEqual(invoice.number, expectedNumber, 'Glove keeps its readable source prefix separately')
  h.quickbooks.record('customer', { Id: '1', SyncToken: '0', Active: true, DisplayName: customer.name, PrimaryEmailAddr: { Address: customer.email }, PrimaryPhone: { FreeFormNumber: customer.phone } })
  for (const [i, item] of state.services.entries()) h.quickbooks.record('item', { Id: String(20 + i), SyncToken: '0', Active: true, Name: item.name, Sku: item.code, Type: 'Service', IncomeAccountRef: { value: '30' } })
  const original = { Id: '501', SyncToken: '0', DocNumber: expectedNumber, CustomerRef: { value: '1' }, TotalAmt: Number(expectedTotal), Balance: 76.50, CurrencyRef: { value: 'USD' } }
  h.quickbooks.record('invoice', original)
  // Same number with the wrong total must not be treated as the opening invoice.
  h.quickbooks.record('invoice', { ...original, Id: '502', TotalAmt: 76.50 })
  await h.command('qbo.connect', { realmId: '123', key: 'synthetic-glove-905', mode: 'sandbox' })
  const review = JSON.parse((await h.command('qbo.discover', {})).review)
  const proposal = review.proposals.filter(p => p.kind === 'invoice')
  assert.deepEqual(proposal.map(p => [p.id, p.group, p.rule, p.candidates]), [[invoice.id, 'matched', 'number-customer-total', ['501']]])
  assert.deepEqual(proposal[0].nameClashes, ['502'])
  await h.command('qbo.confirmLinks', { confirm: true }, { error: 'QBO_REVIEW' })
  await h.command('qbo.map', { kind: 'customer', id: customer.id, remoteId: '1' })
  for (const [i, item] of state.services.entries()) await h.command('qbo.map', { kind: 'service', id: item.id, remoteId: String(20 + i) })
  await h.command('qbo.map', { kind: 'invoice', id: invoice.id, remoteId: '502' }, { error: 'QBO_MAPPING' })
  await h.command('qbo.map', { kind: 'invoice', id: invoice.id, remoteId: '501' })
  await h.command('qbo.confirmLinks', { confirm: true })
  for (let attempt = 0; attempt < 2; attempt++) await h.command('qbo.sync', { kind: 'invoice', id: invoice.id }, { error: 'NOT_APPROVED' })
  assert.equal(h.quickbooks.calls.filter(c => c.body).length, 0, 'discovery, confirmed linkage and replay never post opening history')
  assert.deepEqual([...h.quickbooks.records.values()].filter(r => r.DocNumber).map(r => [r.Id, r.DocNumber, r.TotalAmt, r.Balance]), [['501', expectedNumber, Number(expectedTotal), 76.50], ['502', expectedNumber, 76.50, 76.50]])
  const linked = (await h.state()).invoices[0]
  assert.equal(linked.qboSync.remoteId, '501')
  assert.equal(linked.openingBalance.amount, '76.50')
  const exported = await (await h.request('/api/glove/export')).json()
  assert.equal(exported.invoices.find(r => r.id === invoice.id).importedInvoiceNumber, expectedNumber)
}
