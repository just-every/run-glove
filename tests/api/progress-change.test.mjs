import test from 'node:test'
import assert from 'node:assert/strict'
import { acceptedQuote, assertTrail, business, id, installation, signedFieldChange } from './harness.mjs'
import { scenario } from '../fixtures/scenario.mjs'

test('PAY-014 the owner reviews a signed scope change once and preserves staged invoices', async t => {
  await scenario(t, 'PAY-014 signed scope stays separate from staged invoice approval and the final balance', async t => {
    const h = await installation()
    t.after(() => h.close())
    const b = await business(h)
    const quote = await acceptedQuote(h, b)
    const job = await h.command('job.create', { quoteId: quote.id })
    const visit = await b.dispatcher.run('visit.book', { jobId: job.id, technicianId: b.priya.id, date: '2026-10-20', start: '09:00', end: '10:00' })
    const line = unitPrice => ({ description: 'Explicit stage work', quantity: '1', unitPrice, tax: 'GST' })
    const stage = (name, amount, final = false) => ({ jobId: job.id, progress: { name, final }, lines: [line(amount)] })
    const approve = i => b.office.run('invoice.approve', { invoiceId: i.id, version: i.version, revision: i.revisions.at(-1).n })
    const first = await b.office.run('invoice.prepare', stage('Rough in', '60.00'))
    await approve(first)
    await h.command('invoice.export', {})
    const second = await b.office.run('invoice.prepare', stage('Installation', '20.00'))

    const before = await h.state()
    const change = await signedFieldChange(h, b, visit)
    assert.equal(change.acceptance.totals.total, '207.90')
    const signed = await h.state()
    assert.deepEqual(signed.jobs, before.jobs)
    assert.deepEqual(signed.invoices, before.invoices)
    assert.ok(!signed.events.some(e => e.kind === 'fieldQuote.applied'))

    const apply = { quoteId: change.id, version: change.version, jobVersion: job.version }
    const review = { sourceTotal: '207.90', reserved: '88.00', revisedTotal: '415.80', remaining: '327.80' }
    await h.command('fieldQuote.apply', apply, { error: 'PROGRESS_REVIEW' })
    await b.office.run('fieldQuote.apply', { ...apply, progressReview: review }, { error: 'FORBIDDEN' })
    const scopedOwner = await h.person('Scoped Owner', 'owner')
    await h.command('branch.limit', { operatorId: scopedOwner.id, branchId: 'main' })
    await scopedOwner.run('fieldQuote.apply', { ...apply, progressReview: review }, { error: 'FORBIDDEN' })

    const corrected = await b.office.run('invoice.revise', { invoiceId: second.id, version: second.version, lines: [line('25.00')], reason: 'Price the installed part' })
    await approve(corrected)
    await h.command('fieldQuote.apply', { ...apply, progressReview: review }, { error: 'PROGRESS_REVIEW' })
    await b.office.run('invoice.prepare', stage('Commissioning', '10.00'), { error: 'PROGRESS_REVIEW' })

    async function finish(visit, work, date) {
      const deviceTime = `${date}T00:00:00Z`
      await b.priyaPerson.run('visit.arrive', { visitId: visit.id, deviceTime })
      for (const item of work.checklist.filter(i => i.required)) await b.priyaPerson.run('visit.capture', { visitId: visit.id, deviceTime, kind: 'checklist', itemId: item.id, result: 'done' })
      await b.priyaPerson.run('visit.complete', { visitId: visit.id, deviceTime, summary: 'Work complete', signoff: { absentReason: 'Customer away' } })
    }
    await finish(visit, job, '2026-10-20')
    const completed = await h.state(), completedJob = completed.jobs.find(j => j.id === job.id)
    const progressReview = { ...review, reserved: '93.50', remaining: '322.30' }
    const payload = { ...apply, jobVersion: completedJob.version, progressReview }
    const commandId = id()
    const [receipt, retry] = await Promise.all([
      h.command('fieldQuote.apply', payload, { commandId }), h.command('fieldQuote.apply', payload, { commandId }),
    ])
    assert.deepEqual(retry, receipt)
    assert.deepEqual(receipt.progressReview, progressReview)
    const after = await h.state(), amended = after.jobs.find(j => j.id === job.id)
    assert.equal(amended.status, 'open')
    assert.equal(amended.totals.total, '415.80')
    assert.equal(amended.changeOrders.length, 1)
    assert.deepEqual(after.invoices, completed.invoices, 'the approved and exported stages are byte-for-byte unchanged')
    assert.deepEqual(after.exports, completed.exports)
    const phone = await b.priyaPerson.state()
    const phoneJob = phone.jobs.find(j => j.id === job.id)
    assert.equal(phoneJob.status, 'open')
    assert.deepEqual(phoneJob.changeOrders.map(order => Object.keys(order).sort()), [['at', 'by', 'quoteId', 'revision', 'signatureHash']])
    assert.ok(phoneJob.lines.every(line => line.unitPrice === undefined && line.total === undefined))
    const { exported } = await assertTrail(h, ['fieldQuote.applied'])
    assert.deepEqual(exported.jobs.find(j => j.id === job.id).changeOrders, amended.changeOrders)
    const events = exported.timeline.filter(e => e.kind === 'fieldQuote.applied')
    assert.deepEqual(events.map(e => JSON.parse(e.data).progressReview), [{ ...progressReview, jobVersion: amended.version }])
    await h.command('fieldQuote.apply', { ...payload, version: after.quotes.find(q => q.id === change.id).version, jobVersion: amended.version }, { error: 'DUPLICATE' })
    await b.office.run('invoice.prepare', stage('Final', '293.00', true), { error: 'JOB_STATE' })

    const addedVisit = await b.dispatcher.run('visit.book', { jobId: job.id, technicianId: b.priya.id, date: '2026-10-21', start: '09:00', end: '10:00' })
    await finish(addedVisit, { checklist: amended.checklist.slice(job.checklist.length) }, '2026-10-21')
    await b.office.run('invoice.prepare', stage('Final', '292.99', true), { error: 'PROGRESS_REMAINDER' })
    const final = await approve(await b.office.run('invoice.prepare', stage('Final', '293.00', true)))
    assert.equal(final.progress.sourceTotal, '415.80')
    assert.equal(final.revisions[0].totals.total, '322.30')
  })
})

test('PAY-013 existing progress stages still count recurring invoices against their cap', async t => {
  const h = await installation()
  t.after(() => h.close())
  const b = await business(h, { currency: 'USD', timezone: 'UTC' })
  await h.setTime('2026-10-20T00:00:00Z')
  const quote = await acceptedQuote(h, b)
  const job = await h.command('job.create', { quoteId: quote.id })
  const line = unitPrice => ({ description: 'Reviewed work', quantity: '1', unitPrice, tax: 'FREE' })
  const draft = await b.office.run('invoice.prepare', { jobId: job.id, progress: { name: 'First stage', final: false }, lines: [line('60.00')] })
  await h.command('series.create', {
    jobId: job.id, version: job.version, date: '2026-10-20', until: '2026-10-20',
    technicianId: b.priya.id, start: '09:00', end: '10:00', rule: { unit: 'month' },
    billing: { mode: 'fixed-monthly', lines: [line('140.00')] },
  })
  await h.setTime('2026-10-31T12:00:00Z')
  assert.equal((await b.office.run('series.billingRun', {})).prepared, 1)
  const approval = { invoiceId: draft.id, version: draft.version, revision: 1 }
  await b.office.run('invoice.approve', approval, { error: 'PROGRESS_AMOUNT' })
  const revised = await b.office.run('invoice.revise', { invoiceId: draft.id, version: draft.version, lines: [line('49.00')], reason: 'Keep the existing invoices within the contract' })
  await b.office.run('invoice.approve', { ...approval, version: revised.version, revision: 2 })
})
