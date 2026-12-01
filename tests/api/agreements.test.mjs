import { scenario } from '../fixtures/scenario.mjs'
import { calendarDate } from '../fixtures/calendar.mjs'
import { connectMail, receipt, textOf, deliveryIdOf } from '../fixtures/mail-providers.mjs'
// PLAN-002 maintenance agreements through the command, agreements, dashboard,
// reports, segment, QuickBooks payload, invoice CSV, Activity and export
// doors: a Comfort Club plan with two included tune-ups and 15% off repairs is
// sold, one tune-up is booked and completed with the plan's inspection form, a
// repair quote takes the member discount as a QUOTE-007 document discount
// carried to the job, invoice, CSV, QuickBooks payload and revenue report.
import { exportedFixture } from '../fixtures/movein.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { installation, assertTrail, business, mailEvents, postEvents } from './harness.mjs'
import { paidInvoice } from '../fixtures/payment-journey.mjs'
import { parseCsv } from '../../src/glove/csv-format.ts'

const monthsBefore = (date, n) => { const [y, m, d] = date.split('-').map(Number), t = y * 12 + m - 1 - n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}-${String(Math.min(d, 28)).padStart(2, '0')}` }

test('PLAN-002 a plan with two included tune-ups and 15% off repairs is sold, used, discounted, counted due, reported and segmented', async t => {
  await scenario(t, 'Checkout requires explicit acceptance, current plan terms and access to the invoice', async t => {
    const h = await installation({ at: '2026-11-09T20:00:00Z' })
    t.after(() => h.close())
    const b = await business(h, { currency: 'USD' })
    const invoice = await paidInvoice(h, b, '2026-10-20')
    const terms = { name: 'Comfort Club', price: '228.00', termMonths: 12, includedVisits: 2, visitServiceId: b.service.id }
    const plan = await h.command('plan.save', terms)
    const payload = { invoiceId: invoice.id, invoiceVersion: invoice.version, planId: plan.id, planVersion: plan.version, accepted: true }
    await b.dispatcher.run('agreement.enrollCheckout', payload, { error: 'FORBIDDEN' })
    const branch = await h.command('branch.save', { name: 'Other branch', prefix: 'OTHER', timezone: 'UTC', zips: [] })
    const limited = await h.person('Branch Office', 'office')
    await h.command('branch.limit', { operatorId: limited.id, branchId: branch.id })
    await limited.run('agreement.enrollCheckout', payload, { error: 'NOT_FOUND' })
    await b.office.run('agreement.enrollCheckout', { ...payload, accepted: false }, { error: 'INPUT' })
    const revised = await h.command('plan.save', { ...terms, id: plan.id, version: plan.version, price: '240.00' })
    await b.office.run('agreement.enrollCheckout', payload, { error: 'STALE' })
    assert.deepEqual((await b.office.state()).agreements, [])
    const acceptance = { ...payload, planVersion: revised.version }
    const enrollment = await b.office.run('agreement.enrollCheckout', acceptance)
    assert.equal(enrollment.plan.price, '240.00')
    assert.equal(enrollment.planVersion, revised.version)
    assert.equal(enrollment.invoiceId, invoice.id)
    assert.equal(enrollment.siteId, b.site.id)
    assert.equal(enrollment.startDate, '2026-11-10', 'checkout uses the business date across UTC midnight')
    const next = await h.command('plan.save', { ...terms, id: plan.id, version: revised.version, price: '252.00' })
    await b.office.run('agreement.enrollCheckout', { ...acceptance, planVersion: next.version }, { error: 'AGREEMENT' })
    await limited.run('agreement.enrollCheckout', acceptance, { error: 'NOT_FOUND' })
    assert.deepEqual(await b.office.run('agreement.enrollCheckout', acceptance), enrollment, 'retry returns the originally accepted terms after a plan edit')
    assert.deepEqual((await b.office.state()).agreements, [enrollment])
    assert.deepEqual((await b.office.state()).payments, [])
  })
  await scenario(t, 'PLAN-002 a plan with two included tune-ups and 15% off repairs is sold, used, discounted, counted due, reported and segmented', async (t) => {
  // UTC is November 6; the business is still on November 5.
  const at = '2026-11-06T00:30:00.000Z'
  const h = await installation({ at })
  t.after(() => h.close())
  await h.command('business.save', { name: 'Pacheco Plumbing & HVAC', currency: 'USD', timezone: 'America/Chicago', taxSettings: { jurisdictions: [{ id: 'austin', name: 'Austin combined', rate: '8.25', zips: ['78704'], taxLabor: false }] } })
  const tune = await h.command('service.save', { code: 'TUNE', name: 'AC tune-up', kind: 'service', unitPrice: '149.00', tax: 'TAXABLE' })
  const parts = await h.command('service.save', { code: 'PARTS', name: 'Condenser parts', kind: 'material', unitPrice: '400.00', tax: 'TAXABLE' })
  const labor = await h.command('service.save', { code: 'LABOR', name: 'Repair labor', kind: 'service', unitPrice: '300.00', tax: 'TAXABLE' })
  const form = await h.command('form.save', { name: 'Comfort Club inspection', questions: [{ id: 'filter', label: 'Filter replaced', type: 'yesno' }] })
  const dispatcher = await h.person('Dee Dispatcher', 'dispatcher'), office = await h.person('Front Office', 'office'), person = await h.person('Luis Ortega', 'technician')
  const tech = await h.command('technician.save', { name: 'Luis Ortega', operatorId: person.id })
  const ellen = await h.command('customer.save', { name: 'Ellen Brooks' }), lee = await h.command('customer.save', { name: 'Lee Park' })
  const site = await h.command('site.save', { customerId: ellen.id, address: '10 Service St, Austin TX 78704', zip: '78704' })
  const today = '2026-11-05', start = '2026-04-05'
  const read = async path => {
    const response = await h.request(path)
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }
  const records = () => read('/api/glove/export')
  const owner = (await h.state()).actor
  const excluded = [person, await h.person('Club Viewer', 'viewer'), await h.person('Club Agent', 'agent'), await h.person('Club Subcontractor', 'subcontractor')]
  const trail = []
  const attributed = async (who, type, payload, kind, commandId) => {
    const result = await (who ? who.run(type, payload, { commandId }) : h.command(type, payload, { commandId }))
    trail.push({ commandId, kind, subjectId: result.id, actorId: who?.id ?? owner.id, actorName: who?.name ?? owner.name, actorRole: who === office ? 'office' : who === person ? 'technician' : 'owner' })
    return result
  }
  const club = { name: 'Comfort Club', price: '228.00', termMonths: 12, includedVisits: 2, visitServiceId: tune.id, repairDiscountPercent: '15', priorityBooking: true, formIds: [form.id] }
  const repair = [labor, parts].map(x => ({ description: x.name, serviceId: x.id, quantity: '1', unitPrice: x.unitPrice }))
  let hour = 5
  const complete = async job => {
    hour += 1
    const visit = await dispatcher.run('visit.book', { jobId: job.id, technicianId: tech.id, date: today, start: `${String(hour).padStart(2, '0')}:00`, end: `${String(hour).padStart(2, '0')}:30` })
    const beforeArrival = await records()
    for (const who of [dispatcher, office]) await who.run('visit.arrive', { visitId: visit.id, deviceTime: visit.startAt }, { error: 'FORBIDDEN' })
    assert.deepEqual(await records(), beforeArrival, 'desk arrival refusals preserve the whole business and Activity')
    const arrival = await attributed(person, 'visit.arrive', { visitId: visit.id, deviceTime: visit.startAt }, 'capture.arrival', `synthetic-glove-arrival-${hour}`)
    const captures = []
    for (const copy of job.forms) {
      const payload = { visitId: visit.id, deviceTime: visit.startAt, kind: 'form', formId: copy.id, answers: { filter: true } }
      const before = await records()
      await office.run('visit.capture', payload, { error: 'FORBIDDEN' })
      assert.deepEqual(await records(), before, 'the desk cannot manufacture technician evidence')
      const capture = await attributed(person, 'visit.capture', payload, 'capture.form', `synthetic-glove-inspection-${hour}`)
      assert.deepEqual(await person.run('visit.capture', payload, { commandId: capture.id }), capture, 'capture replay keeps the same accepted evidence')
      captures.push(capture)
    }
    const completionPayload = { visitId: visit.id, deviceTime: visit.endAt, summary: 'Done', signoff: { absentReason: 'Customer at work' } }
    const beforeCompletion = await records()
    for (const who of [dispatcher, office]) await who.run('visit.complete', completionPayload, { error: 'FORBIDDEN' })
    assert.deepEqual(await records(), beforeCompletion, 'desk completion refusals preserve accepted evidence and all business records')
    const completed = await attributed(person, 'visit.complete', completionPayload, 'capture.completion', `synthetic-glove-completion-${hour}`)
    // The completion command returns the visit; its capture is keyed by command id.
    trail.at(-1).subjectId = `synthetic-glove-completion-${hour}`
    return { visit, arrival, captures, completed }
  }
  let agreement, ended, tuneJob, tuneEvidence, repairQuote, repairJob

  await scenario(t, 'PLAN-002 the owner defines the plan and the desk sells it by phone; one agreement per site and term', async () => {
    const before = await records()
    for (const who of [dispatcher, office, ...excluded]) await who.run('plan.save', club, { error: 'FORBIDDEN' })
    assert.deepEqual(await records(), before, 'excluded plan writers change no business record')
    const plan = await attributed(null, 'plan.save', club, 'plan.saved', 'synthetic-glove-plan-save')
    assert.deepEqual([plan.price, plan.termMonths, plan.includedVisits, plan.repairDiscountPercent, plan.priorityBooking, plan.formIds], ['228.00', 12, 2, '15', true, [form.id]])
    const unsold = await records()
    for (const who of excluded) await who.run('agreement.sell', { planId: plan.id, customerId: ellen.id, siteId: site.id, via: 'phone', startDate: start }, { error: 'FORBIDDEN' })
    assert.deepEqual(await records(), unsold, 'excluded sellers create no agreement or entitlement')
    await office.run('agreement.sell', { planId: plan.id, customerId: ellen.id, siteId: site.id, via: 'quote', startDate: start }, { error: 'NOT_FOUND' })
    agreement = await attributed(office, 'agreement.sell', { planId: plan.id, customerId: ellen.id, siteId: site.id, via: 'phone', startDate: start }, 'agreement.sold', 'synthetic-glove-agreement-sale')
    assert.deepEqual([agreement.startDate, agreement.plan.name, agreement.via, agreement.soldBy.name], [start, 'Comfort Club', 'phone', 'Front Office'])
    assert.equal(agreement.endDate, '2027-04-04', 'the day before the same date twelve months on')
    const [soldAgreement] = (await read(`/api/glove/agreements?customerId=${ellen.id}`)).agreements
    assert.deepEqual(soldAgreement.entitlements, { included: 2, used: 0, booked: 0, declined: 0, left: 2, next: '2026-04-05', due: ['2026-04-05', '2026-10-05'] }, 'selling grants two unused visits with independently fixed due dates')
    await office.run('agreement.sell', { planId: plan.id, customerId: ellen.id, siteId: site.id, via: 'phone', startDate: today }, { error: 'AGREEMENT' })
    // CUST-001: the sale is in the property's history, and a field role's history carries no agreement.
    const sold = (await read(`/api/glove/sites/${site.id}/history`)).entries.filter(e => e.kind === 'agreement')
    assert.deepEqual(sold.map(e => [e.id, e.status, e.label]), [[agreement.id, 'sold', `Comfort Club sold (phone): ${start} to ${agreement.endDate}, 2 included visits`]])
    assert.equal((await h.request(`/api/glove/sites/${site.id}/history`, { as: person.cookie })).status, 404, 'a technician with no visit there reads no history')
  })

  await scenario(t, 'PLAN-002 included visits consume entitlements; AGENT-007, AGENT-015 flags only missing accepted frozen forms on twenty completed visits', async () => {
    const job = await dispatcher.run('job.create', { customerId: ellen.id, siteId: site.id, agreementId: agreement.id, title: 'Spring tune-up' })
    assert.deepEqual([job.agreementId, job.lines.map(l => [l.description, l.total]), job.totals.total, job.forms.map(f => f.name)], [agreement.id, [['AC tune-up (included in Comfort Club)', '0.00']], '0.00', ['Comfort Club inspection']])
    tuneJob = job
    const [reservedAgreement] = (await read(`/api/glove/agreements?customerId=${ellen.id}`)).agreements
    assert.deepEqual(reservedAgreement.entitlements, { included: 2, used: 0, booked: 1, declined: 0, left: 2, next: '2026-04-05', due: ['2026-04-05', '2026-10-05'] }, 'creating an included job reserves its entitlement without consuming it')
    assert.deepEqual(job.forms.map(({ id, ...copy }) => copy), [{ formId: form.id, formVersion: 1, name: 'Comfort Club inspection', questions: [{ id: 'filter', label: 'Filter replaced', type: 'yesno', required: false }], equipmentId: null }])
    // The promised copy survives changes to the owner's live template.
    await h.command('form.save', { id: form.id, version: form.version, name: 'Future inspection', questions: [{ id: 'future', label: 'Future inspection question', type: 'yesno', required: true }] })
    tuneEvidence = await complete(job)
    const [row] = (await read(`/api/glove/agreements?customerId=${ellen.id}`)).agreements
    assert.deepEqual([row.active, row.entitlements.used, row.entitlements.left, row.entitlements.next], [true, 1, 1, '2026-10-05'], '1 visit left, next six months after the start')
    await maintenanceEvidence()
    await dispatcher.run('job.create', { customerId: ellen.id, siteId: site.id, agreementId: agreement.id, title: 'Fall tune-up' })
    const reserved = await records()
    await dispatcher.run('job.create', { customerId: ellen.id, siteId: site.id, agreementId: agreement.id, title: 'One too many' }, { error: 'ENTITLEMENT' })
    assert.deepEqual(await records(), reserved, 'an exhausted reservation cannot create another included job')
    const dash = await read('/api/glove/dashboard')
    assert.deepEqual([dash.agreementsDue.count, dash.agreementsDue.list.map(x => [x.customer, x.plan, x.left])], [1, [['Ellen Brooks', 'Comfort Club', 1]]], 'the agreement counts while its second tune-up is due')
  })

  await scenario(t, 'PLAN-002 / QUOTE-007, QUOTE-019 a repair quote takes the member discount, carried to the job, invoice, CSV, QuickBooks payload and revenue', async () => {
    const q = repairQuote = await dispatcher.run('quote.draft', { customerId: ellen.id, siteId: site.id, title: 'Condenser repair', lines: repair })
    const totals = q.revisions[0].totals
    assert.deepEqual([q.revisions[0].options[0].discount, totals.subtotal, totals.discount.amount, totals.discount.nonTaxable, totals.gst, totals.total], [{ kind: 'percent', value: '15', reason: 'Comfort Club member' }, '700.00', '105.00', '105.00', '33.00', '628.00'], 'the dispatcher holds no discount limit, and the member discount is not refused')
    const beforeDiscountRefusal = await records()
    await dispatcher.run('quote.draft', { customerId: ellen.id, siteId: site.id, title: 'Extra off', lines: repair, discount: { kind: 'percent', value: '20', reason: 'Goodwill' } }, { error: 'DISCOUNT_LIMIT' })
    assert.deepEqual(await records(), beforeDiscountRefusal, 'a refused extra discount changes no quote or money')
    const other = await dispatcher.run('quote.draft', { customerId: lee.id, siteId: (await h.command('site.save', { customerId: lee.id, address: '12 Service St, Austin TX 78704', zip: '78704' })).id, title: 'Same repair', lines: repair })
    assert.equal(other.revisions[0].totals.discount, undefined, 'no agreement, no member discount')
    const approved = await h.command('quote.approve', { quoteId: q.id, version: q.version, revision: 1 })
    await dispatcher.run('quote.accept', { quoteId: q.id, version: approved.version, revision: 1, method: 'phone', customerName: 'Ellen Brooks' })
    const job = repairJob = await dispatcher.run('job.create', { quoteId: q.id })
    assert.deepEqual(job.discount, { kind: 'percent', value: '15', reason: 'Comfort Club member' })
    // 70000 cents less 10500 (15%) = 59500; the discount fits in
    // 30000 non-taxable labor cents, leaving 40000 taxable parts cents.
    // 40000 × 825 basis points = 3300 tax; gross is 62800 cents.
    const money = value => Number(value.replace('.', ''))
    for (const priced of [q.revisions[0], job]) assert.deepEqual([money(priced.totals.subtotal), money(priced.totals.discount.amount), money(priced.totals.discount.nonTaxable), money(priced.totals.gst), money(priced.totals.total)], [70000, 10500, 10500, 3300, 62800])
    await complete(job)
    const inv = await office.run('invoice.prepare', { jobId: job.id })
    assert.equal(inv.revisions[0].totals.total, '628.00')
    const invoice = await h.command('invoice.approve', { invoiceId: inv.id, version: inv.version, revision: 1 })
    const qbo = await read(`/api/glove/invoices/${invoice.id}/quickbooks.json?customerRef=58&itemRef=41&taxCodeRef=7`)
    const line = qbo.Line.find(l => l.DetailType === 'DiscountLineDetail')
    assert.deepEqual([line.Amount, line.DiscountLineDetail, qbo.ApplyTaxAfterDiscount, qbo.TxnTaxDetail.TotalTax], [105, { PercentBased: true, DiscountPercent: 15 }, true, 33])
    const batch = await h.command('invoice.export', {})
    const csv = await h.request(`/api/glove/exports/${batch.id}.csv`).then(r => r.text())
    assert.match(csv, /Discount: Comfort Club member \(15%\) on non-taxable lines,1,-105\.00,/)
    assert.equal((await read(`/api/glove/reports/revenue.json?from=${start}&to=${today}`)).total.revenue, '595.00')
    const call = await office.run('job.create', { customerId: ellen.id, siteId: site.id, title: 'No cooling', lines: [{ description: 'Diagnostic', quantity: '1', unitPrice: '89.00', tax: 'TAXABLE' }] })
    assert.deepEqual([call.discount?.reason, call.totals.discount?.amount], ['Comfort Club member', '13.35'], 'a member\'s service call takes the discount too')
  })

  await scenario(t, 'PLAN-002 the agreement report counts the sold agreement and no churn, and a "no agreement" segment leaves the member out', async () => {
    const period = `from=${start}&to=${today}`
    const r = await read(`/api/glove/reports/agreements.json?${period}`)
    assert.deepEqual([r.sold, r.active, r.churn, r.soldValue, r.byPlan], [1, 1, 0, '228.00', [{ plan: 'Comfort Club', sold: 1 }]])
    const expectedCsv = [['plan', 'sold'], ['Comfort Club', '1'], ['total sold', '1'], ['active at period end', '1'], ['churn', '0'], ['sold value', '228.00']]
    assert.deepEqual(parseCsv(await h.request(`/api/glove/reports/agreements.csv?${period}`).then(x => x.text())), expectedCsv)
    const segment = await dispatcher.run('segment.save', { name: 'Not on a plan', filter: { noAgreement: true } })
    assert.deepEqual((await read(`/api/glove/segments/${segment.id}`)).members.map(m => m.name), ['Lee Park'])
    const proof = async () => {
      const before = await read('/api/glove/export')
      const [member] = (await read(`/api/glove/agreements?customerId=${ellen.id}`)).agreements
      assert.deepEqual(member.plan, { ...club, visitServiceName: 'AC tune-up' })
      assert.deepEqual([member.startDate, member.endDate, member.soldOn, member.soldBy], [start, '2027-04-04', today, { id: office.id, name: 'Front Office', role: 'office' }])
      assert.deepEqual([member.id, member.active, member.entitlements], [agreement.id, true, { included: 2, used: 1, booked: 1, declined: 0, left: 1, next: '2026-10-05', due: ['2026-04-05', '2026-10-05'] }])
      const state = await h.state(), keptJob = state.jobs.find(j => j.id === tuneJob.id), visit = state.visits.find(v => v.id === tuneEvidence.visit.id)
      assert.equal(keptJob.status, 'completed')
      assert.deepEqual(keptJob.forms, tuneJob.forms, 'the completed job retains its original frozen form, not the edited template')
      assert.deepEqual([visit.status, visit.arrival, visit.completion], ['completed', { technicianId: tech.id, deviceTime: tuneEvidence.visit.startAt, receivedAt: at, captureId: tuneEvidence.arrival.id }, tuneEvidence.completed.completion])
      assert.deepEqual(visit.completion, { technicianId: tech.id, deviceTime: tuneEvidence.visit.endAt, receivedAt: at, summary: 'Done', signoff: { customerPresent: false, absentReason: 'Customer at work' }, jobComplete: true, findings: '', recommendations: [] })
      assert.deepEqual(visit.lateEvidence, [], 'assigned technician evidence was accepted directly')
      const captures = state.captures.filter(c => c.formId === tuneJob.forms[0].id)
      assert.equal(captures.length, 1, 'the frozen inspection has exactly one accepted capture')
      const capture = captures[0]
      assert.equal(capture.id, tuneEvidence.captures[0].id)
      assert.deepEqual([capture.visitId, capture.jobId, capture.technicianId, capture.kind, capture.late, capture.formId, capture.formName, capture.answers, capture.flagged, capture.deviceTime, capture.receivedAt], [visit.id, keptJob.id, tech.id, 'form', false, tuneJob.forms[0].id, 'Comfort Club inspection', [{ questionId: 'filter', label: 'Filter replaced', type: 'yesno', value: true }], 0, tuneEvidence.visit.startAt, at])
      assert.deepEqual(state.captures.find(c => c.id === 'synthetic-glove-completion-6'), { ...tuneEvidence.completed.completion, id: 'synthetic-glove-completion-6', version: 1, createdAt: at, visitId: visit.id, jobId: keptJob.id, kind: 'completion', late: false })
      const keptQuote = state.quotes.find(q => q.id === repairQuote.id), keptRepair = state.jobs.find(j => j.id === repairJob.id)
      assert.deepEqual([keptQuote.status, keptQuote.acceptance.revision, keptQuote.acceptance.method, keptQuote.acceptance.customerName], ['accepted', 1, 'phone', 'Ellen Brooks'])
      assert.deepEqual([keptQuote.acceptance.recordedBy, keptQuote.acceptance.at], [{ id: dispatcher.id, name: 'Dee Dispatcher', role: 'dispatcher' }, at])
      assert.deepEqual(keptRepair.discount, { kind: 'percent', value: '15', reason: 'Comfort Club member' })
      for (const totals of [keptQuote.revisions[0].totals, keptRepair.totals]) assert.deepEqual([totals.subtotal, totals.discount.amount, totals.discount.nonTaxable, totals.gst, totals.total], ['700.00', '105.00', '105.00', '33.00', '628.00'])
      const dashboard = await read('/api/glove/dashboard')
      assert.deepEqual([dashboard.date, dashboard.timezone, dashboard.agreementsDue], [today, 'America/Chicago', { count: 1, list: [{ id: `${agreement.id}:1`, customer: 'Ellen Brooks', plan: 'Comfort Club', next: '2026-10-05', left: 1 }] }])
      const report = await read(`/api/glove/reports/agreements.json?${period}`)
      assert.deepEqual([report.kind, report.from, report.to, report.sold, report.active, report.churn, report.soldValue, report.byPlan], ['agreements', start, today, 1, 1, 0, '228.00', [{ plan: 'Comfort Club', sold: 1 }]])
      assert.deepEqual(parseCsv(await h.request(`/api/glove/reports/agreements.csv?${period}`).then(x => x.text())), expectedCsv)
      assert.deepEqual((await read(`/api/glove/segments/${segment.id}`)).members.map(m => [m.id, m.name]), [[lee.id, 'Lee Park']])
      assert.deepEqual(await read('/api/glove/export'), before, 'state, agreement, dashboard, report and segment reads change no exported record')
      const unchanged = await records()
      assert.equal((await h.request('/api/glove/agreements', { as: '' })).status, 401, 'agreement reads require a real session')
      for (const who of [person, excluded[3]]) for (const path of ['/api/glove/agreements', '/api/glove/dashboard', `/api/glove/reports/agreements.json?${period}`, `/api/glove/reports/agreements.csv?${period}`, `/api/glove/segments/${segment.id}`]) assert.equal((await h.request(path, { as: who.cookie })).status, 403, path)
      for (const who of excluded) await who.run('agreement.sell', { planId: agreement.planId, customerId: ellen.id, siteId: site.id, via: 'phone', startDate: start }, { error: 'FORBIDDEN' })
      assert.deepEqual(await records(), unchanged, 'refused reads and sales change no business records')
      const { activity, exported } = await assertTrail(h, ['plan.saved', 'agreement.sold', 'capture.form', 'capture.completion', 'job.completed'])
      for (const expected of trail) {
        const e = activity.find(e => e.commandId === expected.commandId && e.kind === expected.kind)
        assert.ok(e, `${expected.kind} has the actual command reference`)
        assert.deepEqual([e.subjectId, e.actorId, e.actorName, e.actorRole, e.at], [expected.subjectId, expected.actorId, expected.actorName, expected.actorRole, at])
        const saved = exported.timeline.find(x => x.id === e.id)
        assert.deepEqual([saved.command_id, saved.subject_id, saved.actor_id, saved.actor_name, saved.actor_role, saved.at], [expected.commandId, expected.subjectId, expected.actorId, expected.actorName, expected.actorRole, at])
      }
      const completed = activity.find(e => e.kind === 'job.completed' && e.jobId === keptJob.id)
      assert.deepEqual([completed.actorId, completed.actorName, completed.actorRole], [person.id, 'Luis Ortega', 'technician'])
    }
    await proof()
    await h.restart()
    await proof()
    const beforeReplay = await records()
    assert.deepEqual(await person.run('visit.capture', { visitId: tuneEvidence.visit.id, deviceTime: tuneEvidence.visit.startAt, kind: 'form', formId: tuneJob.forms[0].id, answers: { filter: true } }, { commandId: tuneEvidence.captures[0].id }), tuneEvidence.captures[0])
    assert.deepEqual(await person.run('visit.complete', { visitId: tuneEvidence.visit.id, deviceTime: tuneEvidence.visit.endAt, summary: 'Done', signoff: { absentReason: 'Customer at work' } }, { commandId: 'synthetic-glove-completion-6' }), tuneEvidence.completed)
    assert.deepEqual(await records(), beforeReplay, 'replaying accepted inspection and completion after restart changes no record, entitlement or audit event')
    const [row] = (await read(`/api/glove/agreements?customerId=${ellen.id}`)).agreements
    // Ending is a later event, with a distinct instant for history ordering.
    await h.setTime('2026-11-06T00:31:00.000Z')
    ended = await office.run('agreement.end', { agreementId: row.id, version: row.version, reason: 'Moved away' })
    assert.deepEqual((await read(`/api/glove/reports/agreements.json?${period}`)).churn, 1)
    assert.deepEqual((await read(`/api/glove/segments/${segment.id}`)).members.map(m => m.name).sort(), ['Ellen Brooks', 'Lee Park'])
    const after = await dispatcher.run('quote.draft', { customerId: ellen.id, siteId: site.id, title: 'After the plan', lines: repair })
    assert.equal(after.revisions[0].totals.discount, undefined, 'an ended agreement gives no discount')
    assert.equal((await read('/api/glove/dashboard')).agreementsDue.count, 1, 'PLAN-004 ending a term is not completion or a customer decline')
    const { exported } = await assertTrail(h, ['plan.saved', 'agreement.sold', 'agreement.ended'])
    assert.deepEqual(exported.agreements.map(a => [a.plan.name, a.endReason]), [['Comfort Club', 'Moved away']])
    assert.deepEqual((await read(`/api/glove/sites/${site.id}/history`)).entries.filter(e => e.kind === 'agreement').map(e => [e.id, e.status, e.label]), [[`${agreement.id}:ended`, 'ended', 'Comfort Club ended by Front Office: Moved away'], [agreement.id, 'ended', `Comfort Club sold (phone): ${start} to ${agreement.endDate}, 2 included visits`]], 'the end joins the history, newest first')
    assert.equal((await h.request('/api/glove/agreements', { as: person.cookie })).status, 403)
  })
  assert.ok(ended)
})

  await scenario(t, 'Forty due entitlements and exact owner projections survive bookings, cancellations, completion, declines, delivery and restart', async t => {
  const h = await installation(); t.after(() => h.close())
  await h.command('business.save', { name: 'Pacheco Plumbing & HVAC', timezone: 'America/Chicago' })
  const service = await h.command('service.save', { code: 'CLUB', name: 'Seasonal tune-up', unitPrice: '149.00', tax: 'TAXABLE' })
  const plan = await h.command('plan.save', { name: 'Comfort Club', price: '228.00', termMonths: 12, includedVisits: 2, visitServiceId: service.id, repairDiscountPercent: '15', priorityBooking: true, formIds: [] })
  const person = await h.person('Luis Ortega Due', 'technician'), dispatcher = await h.person('Dee Due', 'dispatcher')
  const tech = await h.command('technician.save', { name: 'Luis Ortega', operatorId: person.id })
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date()), start = monthsBefore(today, 7)
  const agreements = []
  for (let i = 0; i < 20; i++) {
    const customer = await h.command('customer.save', { name: `Club member ${i + 1}`, email: `member${i + 1}@example.test` })
    const site = await h.command('site.save', { customerId: customer.id, address: `${i + 1} Comfort St, Austin TX`, zip: i < 15 ? '78704' : '78701' })
    agreements.push(await h.command('agreement.sell', { planId: plan.id, customerId: customer.id, siteId: site.id, via: 'phone', startDate: start }))
  }
  const read = async path => (await h.request(path)).json()
  const all = (await read('/api/glove/due-visits')).visits
  assert.equal(all.length, 40)
  assert.equal(new Set(all.map(v => v.id)).size, 40)
  assert.equal((await read('/api/glove/dashboard')).agreementsDue.count, 40)
  const area = (await read('/api/glove/due-visits?area=78704')).visits
  assert.equal(area.length, 30)
  const visits = []
  for (let i = 0; i < area.length; i++) {
    const v = area[i], minute = 5 * 60 + i * 30
    const clock = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`
    const job = await dispatcher.run('job.create', { customerId: v.customerId, siteId: v.siteId, agreementId: v.agreementId, agreementVisitIndex: v.index, title: 'Club tune-up' })
    visits.push(await dispatcher.run('visit.book', { jobId: job.id, technicianId: tech.id, date: today, start: clock(minute), end: clock(minute + 30) }))
  }
  const booked = (await read('/api/glove/due-visits')).visits
  assert.deepEqual(booked.map(v => v.id), all.map(v => v.id), 'booking never silently removes due work')
  assert.equal(booked.filter(v => v.booked).length, 30)
  await dispatcher.run('job.create', { customerId: area[0].customerId, siteId: area[0].siteId, agreementId: area[0].agreementId, agreementVisitIndex: area[0].index, title: 'Duplicate' }, { error: 'ENTITLEMENT' })
  // Complete the second entitlement first: its older sibling must keep its identity and due date.
  const target = booked.find(v => v.index === 1 && v.booked), visit = visits.find(v => v.id === target.visitId)
  await person.run('visit.arrive', { visitId: visit.id, deviceTime: visit.startAt })
  await person.run('visit.complete', { visitId: visit.id, deviceTime: visit.endAt, summary: 'Fall tune-up done', signoff: { absentReason: 'Customer at work' } })
  const remaining = (await read('/api/glove/due-visits')).visits
  assert.deepEqual(remaining.map(v => v.id), all.filter(v => v.id !== target.id).map(v => v.id))
  const sibling = remaining.find(v => v.agreementId === target.agreementId)
  assert.equal(sibling.index, 0); assert.equal(sibling.due, start)
  const cancel = visits.find(v => v.id !== visit.id)
  await dispatcher.run('visit.cancel', { visitId: cancel.id, version: cancel.version, reason: 'Customer needs another day' })
  const cancelled = (await read('/api/glove/due-visits')).visits.find(v => v.visitId === cancel.id)
  assert.equal(cancelled, undefined)
  assert.equal((await read('/api/glove/due-visits')).visits.find(v => v.jobId === cancel.jobId).booked, false)
  const ended = agreements.find(a => a.id === target.agreementId)
  await h.command('agreement.end', { agreementId: ended.id, version: ended.version, reason: 'Term ended' })
  assert.equal((await read('/api/glove/dashboard')).agreementsDue.count, 39)
  const expired = (await read('/api/glove/due-visits?through=2099-12-31')).visits
  assert.equal(expired.length, 39, 'term expiry or ending does not erase outstanding visits')
  const seasonal = (await read(`/api/glove/due-visits?from=${start}&through=${start}&area=78704`)).visits
  assert.equal(seasonal.length, 15, 'inclusive season bounds and ZIP filter')
  // PLAN-004 declines: two customers explicitly decline one included visit each; only those two leave the due list.
  const office = await h.person('Front Office Due', 'office')
  const agreementOf = async id => (await read('/api/glove/agreements')).agreements.find(a => a.id === id)
  const open = (await read('/api/glove/due-visits?area=78701')).visits.filter(v => !v.booked)
  const first = open[0], second = open.find(v => v.agreementId !== first.agreementId)
  const live = (await read('/api/glove/due-visits')).visits.find(v => v.booked)
  const answer = { method: 'phone', customerName: first.customer, reason: 'Replacing the system this year' }
  let a1 = await agreementOf(first.agreementId)
  await person.run('agreement.decline', { agreementId: a1.id, version: a1.version, index: first.index, ...answer }, { error: 'FORBIDDEN' })
  await office.run('agreement.decline', { agreementId: a1.id, version: a1.version, index: first.index, ...answer, method: 'by carrier pigeon' }, { error: 'INPUT' })
  await office.run('agreement.decline', { agreementId: a1.id, version: a1.version, index: 2, ...answer }, { error: 'ENTITLEMENT' })
  const liveAgreement = await agreementOf(live.agreementId)
  await office.run('agreement.decline', { agreementId: liveAgreement.id, version: liveAgreement.version, index: live.index, ...answer, customerName: live.customer }, { error: 'BOOKED' })
  const declined1 = await office.run('agreement.decline', { agreementId: a1.id, version: a1.version, index: first.index, ...answer })
  assert.deepEqual(declined1.declines.map(d => [d.index, d.due, d.method, d.customerName, d.reason, d.recordedBy.name, d.recordedBy.role]), [[first.index, first.due, 'phone', first.customer, 'Replacing the system this year', 'Front Office Due', 'office']])
  await office.run('agreement.decline', { agreementId: a1.id, version: a1.version, index: first.index, ...answer }, { error: 'STALE' })
  await office.run('agreement.decline', { agreementId: a1.id, version: declined1.version, index: first.index, ...answer }, { error: 'ENTITLEMENT' })
  const a2 = await agreementOf(second.agreementId)
  await dispatcher.run('agreement.decline', { agreementId: a2.id, version: a2.version, index: second.index, method: 'email reply', customerName: second.customer, reason: 'Skipping the fall visit' })
  await dispatcher.run('job.create', { customerId: first.customerId, siteId: first.siteId, agreementId: first.agreementId, agreementVisitIndex: first.index, title: 'Declined' }, { error: 'ENTITLEMENT' })
  a1 = await agreementOf(first.agreementId)
  assert.deepEqual([a1.entitlements.included, a1.entitlements.used, a1.entitlements.declined, a1.entitlements.left], [2, 0, 1, 1], 'a declined visit is no longer left')
  const siteHistory = async id => (await read(`/api/glove/sites/${id}/history`)).entries
  const declines = (await siteHistory(first.siteId)).filter(e => e.kind === 'agreement decline')
  assert.deepEqual(declines.map(e => [e.status, e.label]), [['declined', `Comfort Club visit ${first.index + 1} (due ${first.due}) declined by ${first.customer} (phone), recorded by Front Office Due: Replacing the system this year`]], 'CUST-001: the decline is in the property history')
  const remainder = (await read('/api/glove/due-visits')).visits
  assert.deepEqual(remainder.map(v => v.id), remaining.filter(v => v.id !== first.id && v.id !== second.id).map(v => v.id), 'the due list shows exactly the remainder')
  assert.equal(remainder.length, 37)
  assert.equal((await read('/api/glove/dashboard')).agreementsDue.count, remainder.length, 'the REPORT-001 tile counts the same due visits')
  const before = (await h.state()).version
  const brief = await read('/api/glove/brief')
  assert.deepEqual(brief.sections.agreements.map(v => v.id), remainder.map(v => v.id))
  const customerOf = new Map(agreements.map(a => [a.id, a.customerId]))
  assert.deepEqual(brief.sections.agreements.map(v => [v.agreementHref, v.action.href]), remainder.map(v => [`#customers/${customerOf.get(v.agreementId)}`, '#dispatch']))
  assert.equal((await h.state()).version, before, 'due reads are read only')
  assert.equal((await h.request('/api/glove/due-visits', { as: person.cookie })).status, 403)
  assert.equal((await h.request('/api/glove/due-visits?through=2026-02-31')).status, 400)
  const { exported } = await assertTrail(h, ['agreement.sold', 'job.created', 'visit.booked', 'job.completed', 'agreement.visitDeclined'])
  assert.equal(exported.jobs.filter(j => j.agreementVisitIndex !== undefined).length, 30)
  assert.deepEqual(exported.agreements.flatMap(a => (a.declines ?? []).map(d => `${a.id}:${d.index}`)).sort(), [first.id, second.id].sort(), 'declines travel in the export')
  // PLAN-004 / COMM-001: the office emails booking links for the eight outstanding 78701 visits through the owner's
  // provider (SendGrid fake); the provider reports each delivered, and sending links removes nothing from the due list.
  for (const provider of ['sendgrid', 'postmark', 'ses']) {
  const sendgrid = mailEvents('sendgrid')
  const edge = provider === 'sendgrid' ? null : await connectMail(h, provider)
  if (!edge) await h.command('mail.connect', { provider: 'sendgrid', apiKey: 'synthetic-glove-1', eventKey: sendgrid.eventKey, fromEmail: 'office@pacheco.example', fromName: 'Pacheco Plumbing & HVAC' })
  const linkable = (await read('/api/glove/due-visits?area=78701')).visits.filter(v => !v.booked)
  assert.equal(linkable.length, 8)
  const day = calendarDate(3, 'America/Chicago'), hour = n => `${String(n).padStart(2, '0')}:00`
  const offers = []
  for (const [i, v] of linkable.entries()) offers.push(await office.run('agreement.offer', { agreementId: v.agreementId, index: v.index, email: true, slots: [{ technicianId: tech.id, date: day, start: hour(8 + i), end: hour(9 + i) }] }))
  const customers = (await h.state()).customers, emailOf = id => customers.find(c => c.id === id).email
  assert.deepEqual(offers.map(o => o.emailed.to), linkable.map(v => emailOf(v.customerId)), 'each link goes to its own customer')
  const links = h.email.sent.slice(-8)
  assert.deepEqual(links.map(m => [m.to, deliveryIdOf(m)]), offers.map(o => [o.emailed.to, o.emailed.messageId]))
  const token = /\/book#token=(glb_[A-Za-z0-9_-]{43})/.exec(textOf(links[0]))[1]
  assert.deepEqual(links.map(m => /#token=(glb_[A-Za-z0-9_-]{43})/.exec(textOf(m))[1]), offers.map(o => o.token), 'each emailed link is the one shown once')
  const opened = await h.request('/api/glove/public/booking', { as: '', headers: { authorization: `Bearer ${token}` } })
  assert.equal(opened.status, 200, 'the delivered link is the real booking link')
  assert.deepEqual((await opened.json()).offer.slots.map(x => x.start), ['08:00'])
  const at = Math.floor(Date.now() / 1000)
  const delivered = offers.map((o, n) => ({ email: o.emailed.to, timestamp: at, event: 'delivered', sg_event_id: `due-link-${n}`, sg_message_id: `sg-receipt-due-${n}.filter0001`, rer_delivery_id: o.emailed.messageId }))
  if (edge) {
    for (const [n, o] of offers.entries()) {
      const m = { id: o.emailed.messageId, to: o.emailed.to, receipt: `${provider === 'postmark' ? 'pm' : 'ses'}-receipt-${h.email.sent.length - 7 + n}` }
      assert.equal((await postEvents(h, edge.callback(m))).status, 200)
    }
  } else assert.equal((await postEvents(h, sendgrid.signed(delivered))).status, 200)
  const linkStates = (await h.state()).messageStates
  assert.deepEqual(offers.map(o => linkStates[o.emailed.messageId].status), Array(8).fill('delivered'), 'eight delivered booking links')
  const linked = await siteHistory(linkable[0].siteId), linkEmail = linked.find(e => e.kind === 'message')
  assert.ok(linked.some(e => e.kind === 'booking link' && e.status === 'offered' && e.label === `Comfort Club visit ${linkable[0].index + 1}: 1 slot offered by ${offers[0].offeredBy.name}`))
  assert.match(linkEmail.label, /^booking link emailed \(outbound, email, .+ to member\d+@example\.test\)/)
  assert.match(linkEmail.status, /^Delivered/, 'CUST-001 / COMM-007: the emailed booking link is in the property history with its provider-reported state')
  const afterLinks = (await read('/api/glove/due-visits')).visits
  assert.deepEqual(afterLinks.map(v => v.id), remainder.map(v => v.id), 'sending links removes nothing: the due list still shows exactly the remainder')
  assert.equal((await read('/api/glove/dashboard')).agreementsDue.count, remainder.length, 'and the REPORT-001 tile the same number')
  const trail = await assertTrail(h, ['agreement.offer.created', 'email.queued', 'email.accepted', 'email.delivered'])
  // 30 booked by area plus the 8 included jobs the emailed offers created.
  assert.equal(trail.exported.jobs.filter(j => j.agreementVisitIndex !== undefined).length, 38)
  assert.ok(!JSON.stringify(trail.exported).includes(token) && !JSON.stringify(trail.exported).includes('synthetic-glove-1'), 'no bearer or key in the export')
  }
  await ownerDueBrief()
  await interruptedBooking()
})

  await scenario(t, 'PLAN-004, PLAN-007, PLAN-008, PLAN-009, PLAN-010, PLAN-011 and BOOK-002, BOOK-011, BOOK-012, BOOK-013 booking links offer only real slots, act as the offering person, refuse stale choices and expire or revoke without losing due work', async t => {
  const h = await installation({ at: '2030-01-01T12:00:00Z' }); t.after(() => h.close())
  await h.command('business.save', { name: 'Pacheco Plumbing & HVAC', timezone: 'America/Chicago' })
  const service = await h.command('service.save', { code: 'LINK', name: 'Seasonal tune-up', unitPrice: '149.00', tax: 'TAXABLE' })
  const plan = await h.command('plan.save', { name: 'Comfort Club', price: '228.00', termMonths: 12, includedVisits: 2, visitServiceId: service.id })
  const office = await h.person('Booking Office', 'office'), dispatcher = await h.person('Booking Dispatcher', 'dispatcher'), field = await h.person('Booking Tech', 'technician')
  const tech = await h.command('technician.save', { name: 'Luis Ortega', operatorId: field.id })
  const today = '2030-01-01'
  const date = '2030-01-08'
  const members = []
  for (const name of ['Ellen Brooks', 'Rosa Diaz', 'Lee Park', 'Avery Jones']) {
    const customer = await h.command('customer.save', { name, email: `${name.split(' ')[0]}@example.test` })
    const site = await h.command('site.save', { customerId: customer.id, address: `${members.length + 10} Service St, Austin TX`, zip: '78704' })
    const agreement = await office.run('agreement.sell', { customerId: customer.id, siteId: site.id, planId: plan.id, via: 'phone', startDate: today })
    members.push({ customer, site, agreement })
  }
  const offered = { date, technicianId: tech.id, start: '09:00', end: '09:30' }
  const payload = { agreementId: members[0].agreement.id, index: 0, slots: [offered, { ...offered, start: '10:00', end: '10:30' }] }
  await field.run('agreement.offer', payload, { error: 'FORBIDDEN' })
  const commandId = crypto.randomUUID()
  const link = await office.run('agreement.offer', payload, { commandId })
  assert.match(link.token, /^glb_/)
  assert.equal(Date.parse(link.expiresAt) - Date.parse(link.createdAt), 14 * 86400000)
  assert.equal((await office.run('agreement.offer', payload, { commandId })).token, undefined, 'secret shown only once, never in replay')
  const secret = await h.db.prepare('SELECT hash FROM glove_booking_secrets WHERE link_id=?').bind(link.id).first()
  assert.ok(secret.hash && !secret.hash.includes(link.token))
  let bookingClock = Date.parse('2030-01-01T12:00:00Z')
  const publicRequest = async (token, slotId, extra = {}) => {
    await h.request('/__test/clock', { method: 'POST', body: { at: new Date(bookingClock += 1000).toISOString() } })
    return h.request('/api/glove/public/booking', { as: '', headers: { authorization: `Bearer ${token}`, ...extra }, ...(slotId !== undefined ? { method: 'POST', body: { slotId } } : {}) })
  }
  const view = await publicRequest(link.token).then(r => r.json())
  assert.equal(view.offer.service, service.name, 'native plan links retain the service label instead of the internal included-line description')
  assert.deepEqual(view.offer.slots.map(s => [s.date, s.start, s.timezone]), [[date, '09:00', 'America/Chicago'], [date, '10:00', 'America/Chicago']])
  assert.equal(JSON.stringify(view).includes('Rosa'), false)
  assert.equal((await h.request('/api/glove/state', { as: '', headers: { authorization: `Bearer ${link.token}` } })).status, 401, 'bearer grants no staff or customer-account access')
  assert.equal((await h.request(`/api/glove/public/booking?token=${link.token}`, { as: '' })).status, 404)
  assert.equal((await publicRequest(link.token, view.offer.slots[0].id, { origin: 'https://foreign.example' })).status, 403)
  assert.equal((await publicRequest(link.token, crypto.randomUUID())).status, 409, 'a caller cannot book a slot the office did not offer')
  assert.equal((await h.state()).visits.filter(v => v.jobId === link.jobId).length, 0, 'an unoffered choice books nothing')
  // A real booking takes the first offered slot after the customer loaded it.
  const other = members[1]
  const otherJob = await dispatcher.run('job.create', { customerId: other.customer.id, siteId: other.site.id, title: 'Urgent repair' })
  await dispatcher.run('visit.book', { ...offered, jobId: otherJob.id })
  const stale = await publicRequest(link.token, view.offer.slots[0].id)
  assert.equal(stale.status, 409)
  const refusal = await stale.json()
  assert.equal(refusal.error.code, 'SLOT_TAKEN')
  assert.deepEqual(refusal.error.details.offer.slots.map(s => s.start), ['10:00'])
  assert.equal(JSON.stringify(refusal).includes(otherJob.id), false, 'no other customer conflict details on the public door')
  const sent = await office.run('agreement.offerSent', { offerId: link.id, version: link.version, method: 'email' })
  assert.equal(sent.sentOutside.by.id, office.id)
  const picked = view.offer.slots[1].id
  const answers = await Promise.all([publicRequest(link.token, picked), publicRequest(link.token, picked)])
  assert.deepEqual(answers.map(r => r.status).sort(), [200, 404], 'one booking under a simultaneous choice, then revoked')
  assert.equal((await publicRequest(link.token)).status, 404)
  const booked = (await h.state()).visits.filter(v => v.jobId === link.jobId)
  assert.equal(booked.length, 1)
  assert.deepEqual([booked[0].local.start, booked[0].assignments[0].by.id, booked[0].assignments[0].by.role], ['10:00', office.id, 'office'])
  assert.equal((await h.request('/api/glove/due-visits').then(r => r.json())).visits.some(v => v.jobId === link.jobId && v.booked), true, 'customer booking keeps the entitlement due until completion')
  const payloadFor = (i, hour) => ({ agreementId: members[i].agreement.id, index: 0, slots: [{ ...offered, start: `${hour}:00`, end: `${hour}:30` }] })
  const revoked = await office.run('agreement.offer', payloadFor(2, '11'))
  await office.run('agreement.offerRevoke', { offerId: revoked.id, version: revoked.version })
  assert.equal((await publicRequest(revoked.token)).status, 404)
  const expired = await office.run('agreement.offer', payloadFor(2, '12'))
  const past = '2029-12-31T23:59:59.000Z'
  await h.db.prepare("UPDATE glove_records SET data=json_set(data,'$.expiresAt',?) WHERE kind='bookingOffers' AND id=?").bind(past, expired.id).run()
  assert.equal((await publicRequest(expired.token)).status, 404)
  const authority = await office.run('agreement.offer', payloadFor(3, '13'))
  await h.command('role.set', { operatorId: office.id, role: 'viewer' })
  assert.equal((await publicRequest(authority.token)).status, 404, 'offering person losing booking authority refuses the next choice')
  await h.command('role.set', { operatorId: office.id, role: 'office' })
  const branch = await h.command('branch.save', { name: 'Dallas', timezone: 'America/Chicago', prefix: 'DAL', zips: ['75201'] })
  await h.command('branch.limit', { operatorId: office.id, branchId: branch.id })
  assert.equal((await publicRequest(authority.token)).status, 404, 'current branch authority checked on the public link')
  const linkHistory = async i => (await h.request(`/api/glove/sites/${members[i].site.id}/history`).then(r => r.json())).entries.filter(e => e.kind === 'booking link')
  assert.deepEqual((await linkHistory(0)).map(e => [e.status, e.label]), [['used', 'Comfort Club visit 1: the customer chose a slot'], ['delivery not verified', 'Comfort Club visit 1: recorded by Booking Office as sent by email'], ['offered', 'Comfort Club visit 1: 2 slots offered by Booking Office']], 'CUST-001: offer, outside send and use are in the property history')
  assert.deepEqual((await linkHistory(2)).map(e => e.status).sort(), ['offered', 'offered', 'revoked'], 'a revoked and an expired offer are both on the property')
  const { exported, activity } = await assertTrail(h, ['agreement.offer.created', 'agreement.offer.sentOutside', 'agreement.offer.used', 'agreement.offer.revoked', 'visit.booked'])
  for (const value of [link.token, revoked.token, expired.token, authority.token]) {
    assert.equal(JSON.stringify(exported).includes(value), false)
    assert.equal(JSON.stringify(activity).includes(value), false)
    assert.equal(JSON.stringify(await h.state()).includes(value), false)
    assert.equal(JSON.stringify((await h.db.prepare('SELECT result FROM glove_commands').all()).results).includes(value), false)
  }
  assert.equal((await h.request('/api/glove/due-visits').then(r => r.json())).visits.length, 4, 'first due entitlement of every member remains present')
  // BOOK-002 uses the same revocable bearer, with capacity evaluated across
  // eligible technicians rather than delegating a fixed technician choice.
  assert.equal((await h.request('/__test/clock', { method: 'POST', body: { at: '2030-01-01T12:00:00Z' } })).status, 200)
  const serviceDate = '2030-01-02'
  const skilled = await h.command('technician.save', { id: tech.id, version: (await h.state()).technicians.find(x => x.id === tech.id).version, name: tech.name, skills: ['hvac'], zips: ['78704'] })
  await h.command('technician.save', { name: 'Unqualified alternative', skills: ['plumbing'] })
  await h.command('service.save', { id: service.id, version: service.version, code: 'LINK', name: service.name, unitPrice: '149.00', tax: 'TAXABLE', requiredSkills: ['hvac'] })
  const serviceJob = await h.command('job.create', { customerId: members[0].customer.id, siteId: members[0].site.id, title: 'Online seasonal tune-up', lines: [{ serviceId: service.id, description: service.name, quantity: '1', unitPrice: '149.00' }] })
  const servicePayload = { jobId: serviceJob.id, slots: [{ date: serviceDate, start: '15:00', end: '16:00', window: { start: '14:00', end: '16:00' } }] }
  await dispatcher.run('booking.offer', servicePayload, { error: 'FORBIDDEN' })
  await h.command('booking.offer', { ...servicePayload, deposit: '50.00' }, { error: 'PAYMENT_POLICY' })
  const serviceCommand = crypto.randomUUID()
  const serviceLink = await h.command('booking.offer', servicePayload, { commandId: serviceCommand })
  assert.equal((await h.command('booking.offer', servicePayload, { commandId: serviceCommand })).token, undefined)
  const occupiedJob = await h.command('job.create', { customerId: members[1].customer.id, siteId: members[1].site.id, title: 'Private competing work' })
  const occupied = await h.command('visit.book', { jobId: occupiedJob.id, technicianId: skilled.id, date: serviceDate, start: '00:00', end: '23:59' })
  const full = await publicRequest(serviceLink.token).then(r => r.json())
  assert.deepEqual(full.offer.slots, [], 'a full day offers no window, despite an unqualified free technician')
  assert.equal((await publicRequest(serviceLink.token, serviceLink.slots[0].id)).status, 409)
  assert.equal((await h.state()).visits.some(v => v.jobId === serviceJob.id), false)
  await h.command('visit.cancel', { visitId: occupied.id, version: occupied.version, reason: 'Capacity released' })
  const available = await publicRequest(serviceLink.token).then(r => r.json())
  assert.deepEqual(available.offer.slots.map(x => [x.start, x.window]), [['15:00', { start: '14:00', end: '16:00' }]])
  assert.equal(JSON.stringify(available).includes('Private competing work'), false)
  assert.equal(JSON.stringify(available).includes(skilled.id), false, 'no technician identifier is disclosed')
  assert.equal((await publicRequest(serviceLink.token, serviceLink.slots[0].id)).status, 200)
  assert.equal((await publicRequest(serviceLink.token, serviceLink.slots[0].id)).status, 404, 'single choice cannot book twice')
  const serviceVisit = (await h.state()).visits.filter(v => v.jobId === serviceJob.id)
  assert.equal(serviceVisit.length, 1)
  assert.deepEqual([serviceVisit[0].technicianId, serviceVisit[0].arrivalWindow, serviceVisit[0].local.start], [skilled.id, { start: '14:00', end: '16:00' }, '15:00'])
  assert.match(serviceVisit[0].assignments[0].reason, /^Assigned automatically/)
  assert.ok((await h.state()).notices.some(n => n.visitId === serviceVisit[0].id && n.message.includes('arrange the customer confirmation')))

  const nextJob = await h.command('job.create', { customerId: members[0].customer.id, siteId: members[0].site.id, title: 'Second online tune-up', lines: [{ serviceId: service.id, description: service.name, quantity: '1', unitPrice: '149.00' }] })
  const backupOwner = await h.person('Alternate Owner', 'owner')
  const revokedService = await backupOwner.run('booking.offer', { jobId: nextJob.id, slots: [{ date: serviceDate, start: '17:00', end: '18:00', window: { start: '16:00', end: '18:00' } }] })
  await dispatcher.run('agreement.offerRevoke', { offerId: revokedService.id, version: revokedService.version }, { error: 'FORBIDDEN' })
  assert.equal((await publicRequest(revokedService.token)).status, 200)
  await h.command('role.set', { operatorId: backupOwner.id, role: 'dispatcher' })
  assert.equal((await publicRequest(revokedService.token)).status, 404, 'retaining dispatch authority does not retain service-link ownership')
  await h.command('role.set', { operatorId: backupOwner.id, role: 'owner' })
  await backupOwner.run('agreement.offerRevoke', { offerId: revokedService.id, version: revokedService.version })
  assert.equal((await publicRequest(revokedService.token)).status, 404)
  // Generated windows exclude each independent capacity constraint while
  // unrelated free technicians cannot satisfy the service or area requirement.
  for (const member of members) h.maps.places.set(member.site.address, { lat: 30.26, lng: -97.74 })
  await h.command('maps.connect', { key: 'synthetic-glove-985' })
  const generationDate = '2030-01-09' // Wednesday, pinned independently of runtime time.
  let currentTech = (await h.state()).technicians.find(x => x.id === skilled.id)
  await h.command('technician.save', { id: skilled.id, version: currentTech.version, name: skilled.name, hours: [{ day: 'wed', start: '10:00', end: '16:00' }], timeOff: [{ from: '2030-01-16', to: '2030-01-16', reason: 'Unavailable' }] })
  await h.command('technician.save', { name: 'Qualified outside service area', skills: ['hvac'], zips: ['75201'] })
  await h.command('visit.book', { jobId: occupiedJob.id, technicianId: skilled.id, date: generationDate, start: '11:00', end: '12:00' })
  const calendarUrl = 'https://calendar.google.com/calendar/ical/synthetic-glove-1/basic.ics'
  h.calendars.set(calendarUrl, ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'DTSTART:20300109T180000Z', 'DTEND:20300109T190000Z', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'))
  await h.command('technician.calendar', { technicianId: skilled.id, url: calendarUrl })
  await h.command('technician.calendarRead', { technicianId: skilled.id })
  const generate = { date: generationDate, start: '09:00', end: '17:00', durationMinutes: 60, stepMinutes: 60 }
  await dispatcher.run('booking.offer', { jobId: nextJob.id, generate }, { error: 'FORBIDDEN' })
  await h.command('booking.offer', { jobId: nextJob.id, generate, slots: servicePayload.slots }, { error: 'INPUT' })
  for (const invalid of [{ stepMinutes: 0 }, { durationMinutes: 0 }, { date: '2030-02-30' }, { start: '24:00' }, { start: ['09:00'] }, { end: '08:00' }]) await h.command('booking.offer', { jobId: nextJob.id, generate: { ...generate, ...invalid } }, { error: invalid.date ? 'TIME' : 'INPUT' })
  await h.command('booking.offer', { jobId: nextJob.id, generate: { ...generate, date: '2030-01-16' } }, { error: 'NO_TECHNICIAN' })
  const many = await h.command('booking.offer', { jobId: nextJob.id, generate: { ...generate, durationMinutes: 15, stepMinutes: 15 } })
  assert.deepEqual(many.slots.map(x => x.start), ['10:00', '10:15', '10:30', '10:45', '13:00', '13:15', '13:30', '13:45', '14:00', '14:15'], 'generation returns only the first ten eligible windows, preserving gaps and chronological order')
  const generated = await h.command('booking.offer', { jobId: nextJob.id, generate })
  const expectedWindows = ['10:00', '13:00', '14:00', '15:00']
  assert.deepEqual(generated.slots.map(x => x.start), expectedWindows, 'generation excludes hours, visits, calendar busy time, missing skills and wrong service areas')
  const generatedView = await publicRequest(generated.token).then(r => r.json())
  assert.deepEqual(generatedView.offer.slots.map(x => [x.start, x.window]), [['10:00', { start: '10:00', end: '11:00' }], ['13:00', { start: '13:00', end: '14:00' }], ['14:00', { start: '14:00', end: '15:00' }], ['15:00', { start: '15:00', end: '16:00' }]], 'public door presents the independently expected generated arrival windows')
  const newlyOccupied = await h.command('visit.book', { jobId: occupiedJob.id, technicianId: skilled.id, date: generationDate, start: '10:00', end: '11:00' })
  assert.equal((await publicRequest(generated.token, generated.slots[0].id)).status, 409, 'generated capacity is rechecked at customer choice')
  await h.command('visit.cancel', { visitId: newlyOccupied.id, version: newlyOccupied.version, reason: 'Released' })
  assert.equal((await publicRequest(generated.token, generated.slots[0].id)).status, 200)
  const generatedVisit = (await h.state()).visits.find(v => v.jobId === nextJob.id)
  assert.deepEqual([generatedVisit.technicianId, generatedVisit.local.start, generatedVisit.arrivalWindow], [skilled.id, '10:00', { start: '10:00', end: '11:00' }])
  await travelBookingEvidence()
  const serviceTrail = await assertTrail(h, ['booking.offer.created', 'booking.offer.used'])
  const serviceHistory = (await h.request(`/api/glove/sites/${members[0].site.id}/history`).then(r => r.json())).entries.filter(e => e.kind === 'booking link' && e.label.startsWith(`${service.name} service visit:`))
  assert.deepEqual(serviceHistory.map(e => e.status).sort(), ['offered', 'offered', 'offered', 'offered', 'revoked', 'used', 'used'], 'CUST-001 includes the service booking offer, use and revocation alongside agreement links')
  for (const value of [serviceLink.token, revokedService.token]) {
    assert.equal(JSON.stringify(serviceTrail).includes(value), false)
    assert.equal(JSON.stringify(await h.state()).includes(value), false)
    assert.equal(JSON.stringify((await h.db.prepare('SELECT result FROM glove_commands').all()).results).includes(value), false)
  }

})
  await scenario(t, 'PLAN-003 office records renewal terms and cron creates one successor, preserving old visits', renewalEvidence)
})

// Extend the existing included-visit completion flow without another registration.
async function maintenanceEvidence() {
  const h = await installation({ at: '2030-01-01T12:00:00Z' })
  try {
    await h.command('business.save', { name: 'Synthetic Glove Maintenance', timezone: 'UTC' })
    const agent = await h.person('Maintenance Agent', 'agent'), techPerson = await h.person('Maintenance Tech', 'technician'), desk = await h.person('Maintenance Desk', 'dispatcher')
    const tech = await h.command('technician.save', { name: techPerson.name, operatorId: techPerson.id })
    const service = await h.command('service.save', { code: 'MAINT', name: 'Maintenance', unitPrice: '100.00', tax: 'FREE' })
    const form = await h.command('form.save', { name: 'Promised inspection', questions: [{ id: 'checked', label: 'Checked', type: 'yesno' }] })
    const other = await h.command('form.save', { name: 'Promised readings', questions: [{ id: 'checked', label: 'Checked', type: 'yesno' }] })
    const plan = await h.command('plan.save', { name: 'Twenty visits', price: '100.00', termMonths: 12, includedVisits: 20, visitServiceId: service.id, formIds: [form.id, other.id] })
    const customer = await h.command('customer.save', { name: 'Synthetic Maintenance Customer' })
    const site = await h.command('site.save', { customerId: customer.id, address: '1 Synthetic Street' })
    const agreement = await h.command('agreement.sell', { planId: plan.id, customerId: customer.id, siteId: site.id, via: 'phone', startDate: '2030-01-01' })
    const jobs = [], visits = [], captures = [], completionReferences = new Map()
    for (let i = 0; i < 20; i++) {
      const job = await h.command('job.create', { customerId: customer.id, siteId: site.id, agreementId: agreement.id, agreementVisitIndex: i, title: `Maintenance ${i + 1}` })
      const clock = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
      const visit = await h.command('visit.book', { jobId: job.id, technicianId: tech.id, date: '2030-01-01', start: clock(60 + i * 30), end: clock(90 + i * 30) })
      await techPerson.run('visit.arrive', { visitId: visit.id, deviceTime: visit.startAt })
      if (i < 9) for (const f of job.forms) captures.push(await techPerson.run('visit.capture', { visitId: visit.id, deviceTime: visit.startAt, kind: 'form', formId: f.id, answers: { checked: true } }))
      await techPerson.run('visit.complete', { visitId: visit.id, deviceTime: visit.endAt, summary: 'Maintenance complete', jobComplete: i !== 9, signoff: { absentReason: 'Customer away' } }, { commandId: `synthetic-glove-completed-${i}` })
      completionReferences.set(visit.id, `synthetic-glove-completed-${i}`)
      if (i === 9) {
        const returnVisit = await h.command('visit.book', { jobId: job.id, technicianId: tech.id, date: '2030-01-02', start: '08:00', end: '08:30' })
        await techPerson.run('visit.arrive', { visitId: returnVisit.id, deviceTime: returnVisit.startAt })
        for (const f of job.forms) captures.push(await techPerson.run('visit.capture', { visitId: returnVisit.id, deviceTime: returnVisit.startAt, kind: 'form', formId: f.id, answers: { checked: true } }))
        await techPerson.run('visit.complete', { visitId: returnVisit.id, deviceTime: returnVisit.endAt, summary: 'Promised forms on return visit', signoff: { absentReason: 'Customer away' } }, { commandId: 'synthetic-glove-completed-return' })
        completionReferences.set(returnVisit.id, 'synthetic-glove-completed-return')
      }
      jobs.push(job); visits.push(visit)
    }
    const payload = { agreementId: agreement.id }, commandId = 'synthetic-glove-maintenance-1'
    const before = await h.state()
    const checked = await agent.run('agreement.prepare', payload, { commandId })
    assert.equal(checked.checks.length, 20)
    assert.deepEqual(checked.checks.map(x => [x.index, x.status]), Array.from({ length: 20 }, (_, i) => [i, i < 10 ? 'recorded' : 'missing']))
    assert.deepEqual(checked.checks.map(x => x.forms.map(f => f.copyId)), jobs.map(j => j.forms.map(f => f.id)), 'each job keeps distinct frozen copies')
    assert.deepEqual(checked.checks[0].forms.map(f => f.captureIds), captures.slice(0, 2).map(c => [c.id]))
    assert.deepEqual(checked.checks[10].forms.map(f => [f.name, f.formVersion, f.captureIds]), [['Promised inspection', 1, []], ['Promised readings', 1, []]])
    assert.ok(checked.checks.every(x => x.jobId === jobs[x.index].id && completionReferences.has(x.visitId) && x.completionCaptureId === completionReferences.get(x.visitId)))
    assert.deepEqual(await agent.run('agreement.prepare', payload, { commandId }), checked, 'lost-response replay is stable')
    assert.equal((await agent.run('agreement.prepare', payload)).id, checked.id, 'fresh unchanged inspection creates no duplicate')
    const after = await h.state()
    assert.deepEqual([after.jobs, after.visits, after.messages, after.bookingOffers, after.payments], [before.jobs, before.visits, before.messages, before.bookingOffers, before.payments], 'preparation has no operational or outbound effect')
    await techPerson.run('visit.capture', { visitId: visits[10].id, deviceTime: visits[10].endAt, kind: 'form', formId: jobs[0].forms[0].id, answers: { checked: true } }, { error: 'NOT_FOUND' })
    await techPerson.run('visit.capture', { visitId: visits[10].id, deviceTime: visits[10].endAt, kind: 'form', formId: form.id, answers: { checked: true } }, { error: 'NOT_FOUND' })
    // A later template edit cannot replace the promises frozen onto these jobs.
    await h.command('form.save', { id: form.id, version: form.version, name: 'Changed future inspection', questions: [{ id: 'future', label: 'Future', type: 'yesno' }] })
    assert.deepEqual((await agent.run('agreement.prepare', payload)).checks, checked.checks)
    for (const f of jobs[10].forms) await techPerson.run('visit.capture', { visitId: visits[10].id, deviceTime: visits[10].endAt, kind: 'form', formId: f.id, answers: { checked: true } })
    assert.equal((await agent.run('agreement.prepare', payload)).checks[10].status, 'missing', 'unreviewed late evidence is not accepted')
    const late = (await h.state()).visits.find(v => v.id === visits[10].id)
    await desk.run('visit.reviewLateEvidence', { visitId: late.id, version: late.version, note: 'Reviewed genuine maintenance evidence' })
    const projection = await h.request('/api/glove/due-visits').then(r => r.json())
    assert.equal(projection.maintenance.find(v => v.index === 10).preparation.current, false, 'old preparation is visibly stale')
    const refreshed = await agent.run('agreement.prepare', payload)
    assert.equal(refreshed.id, checked.id)
    assert.equal(refreshed.version, checked.version + 1)
    assert.deepEqual(refreshed.checks.filter(x => x.status === 'missing').map(x => x.index), [11, 12, 13, 14, 15, 16, 17, 18, 19])
    assert.ok(refreshed.checks[10].forms.every(f => f.captureIds.length === 1))
    const { activity, exported } = await assertTrail(h, ['agreement.maintenancePrepared'])
    const event = activity.find(e => e.kind === 'agreement.maintenancePrepared' && e.actorId === agent.id)
    assert.equal(event.actorRole, 'agent'); assert.equal(event.subjectId, checked.id)
    assert.equal(exported.agreementChecks.find(r => r.id === checked.id).preparedBy.id, agent.id)
    const trail = exported.timeline.filter(e => e.kind === 'agreement.maintenancePrepared').map(e => JSON.parse(e.data))
    assert.ok(trail.some(e => e.agreementId === agreement.id && e.checks[10].status === 'recorded' && e.effect === refreshed.effect))
    await h.command('agents.pause', { paused: true })
    await agent.run('agreement.prepare', payload, { error: 'PAUSED' })
    await agent.run('agreement.prepare', payload, { commandId, error: 'PAUSED' })
    await h.command('agents.pause', { paused: false })
    await h.command('role.set', { operatorId: agent.id, role: 'viewer' })
    await agent.run('agreement.prepare', payload, { commandId, error: 'FORBIDDEN' })
    await h.command('role.set', { operatorId: agent.id, role: 'agent' })
    const branch = await h.command('branch.save', { name: 'Other branch', prefix: 'OTHER', timezone: 'UTC', zips: [] })
    await h.command('branch.limit', { operatorId: agent.id, branchId: branch.id })
    await agent.run('agreement.prepare', payload, { error: 'NOT_FOUND' })
    await agent.run('agreement.prepare', payload, { commandId, error: 'NOT_FOUND' })
    assert.deepEqual((await h.request('/api/glove/due-visits', { as: agent.cookie }).then(r => r.json())).maintenance, [])
    assert.equal((await agent.state()).agreementChecks.length, 0)
    const scopedCustomer = await h.command('customer.save', { name: 'Other branch customer', branchId: branch.id })
    const scopedSite = await h.command('site.save', { customerId: scopedCustomer.id, address: '2 Synthetic Street', branchId: branch.id })
    const scopedAgreement = await h.command('agreement.sell', { planId: plan.id, customerId: scopedCustomer.id, siteId: scopedSite.id, via: 'phone', startDate: '2030-01-01' })
    assert.deepEqual((await agent.run('agreement.prepare', { agreementId: scopedAgreement.id })).checks, [], 'in-branch preparation remains available')
    await techPerson.run('agreement.prepare', payload, { error: 'FORBIDDEN' })
    assert.equal((await h.request('/api/glove/due-visits', { as: techPerson.cookie })).status, 403)
    assert.equal((await techPerson.state()).agreementChecks.length, 0)
    assert.equal((await h.request('/api/glove/commands', { method: 'POST', as: '', body: { commandId: 'synthetic-glove-unsigned', type: 'agreement.prepare', payload } })).status, 401)
    const preview = await h.command('privacy.preview', { customerId: customer.id, version: customer.version })
    await h.command('privacy.erase', { customerId: customer.id, version: customer.version, confirm: 'ERASE', fingerprint: preview.fingerprint })
    const erased = await h.request('/api/glove/export').then(r => r.json())
    assert.equal(erased.agreementChecks.some(r => r.id === checked.id), false)
    assert.equal((await h.request('/api/glove/due-visits').then(r => r.json())).maintenance.some(v => v.customerId === customer.id), false)
    const replay = await desk.run('agreement.prepare', { agreementId: scopedAgreement.id })
    assert.ok(replay.id)
    await agent.run('agreement.prepare', payload, { commandId, error: 'ERASED' })
    const erasedEvents = erased.timeline.filter(e => e.subject_id === checked.id)
    assert.ok(erasedEvents.length > 0)
    assert.ok(erasedEvents.every(e => e.summary === 'Customer personal data erased' && e.data === '{}'), 'timeline keeps anonymous references without personal preparation copies')
    // A documented source completion supplies no invented native form proof.
    const files = await exportedFixture('servicetitan')
    const stage = await h.command('import.stage', { format: 'servicetitan', files })
    await h.command('import.commit', { batchId: stage.id, version: stage.version, fingerprint: stage.preview.fingerprint })
    const imported = (await h.state()).agreements.find(a => a.importedEntitlements?.some(v => v.completed))
    assert.ok(imported, 'source fixture includes an explicitly completed entitlement')
    const unknown = await h.command('agreement.prepare', { agreementId: imported.id })
    assert.ok(unknown.checks.length > 0)
    assert.deepEqual(unknown.checks.map(c => [c.index, c.status, c.completionCaptureId, c.forms]), [[0, 'unavailable', null, []]])
  } finally { await h.close() }
}

// Travel extends the existing public booking flow without another registration.
async function travelBookingEvidence() {
  const h = await installation({ at: '2030-01-01T12:00:00Z' })
  try {
    await h.command('business.save', { name: 'Synthetic Glove Travel', timezone: 'UTC' })
    const service = await h.command('service.save', { code: 'TRAVEL', name: 'Travel service', unitPrice: '100.00', tax: 'FREE' })
    const customer = await h.command('customer.save', { name: 'Synthetic Travel Customer' })
    const sites = []
    for (const [i, address] of ['Before Street', 'Service Street', 'After Street'].entries()) {
      h.maps.places.set(address, { lat: i + 1, lng: 1 })
      sites.push(await h.command('site.save', { customerId: customer.id, address }))
    }
    const tech = await h.command('technician.save', { name: 'Travel Technician' })
    const job = await h.command('job.create', { customerId: customer.id, siteId: sites[1].id, title: 'Travel booking', lines: [{ serviceId: service.id, description: service.name, quantity: '1', unitPrice: '100.00' }] })
    const beforeJob = await h.command('job.create', { customerId: customer.id, siteId: sites[0].id, title: 'Private preceding visit' })
    const afterJob = await h.command('job.create', { customerId: customer.id, siteId: sites[2].id, title: 'Private following visit' })
    const date = '2030-01-09'
    await h.command('visit.book', { jobId: beforeJob.id, technicianId: tech.id, date, start: '08:00', end: '09:00' })
    const following = await h.command('visit.book', { jobId: afterJob.id, technicianId: tech.id, date, start: '12:00', end: '13:00' })
    const generate = { date, start: '09:00', end: '12:00', durationMinutes: 60, stepMinutes: 30 }
    await h.command('booking.offer', { jobId: job.id, generate }, { error: 'NO_TECHNICIAN' })
    await h.command('maps.connect', { key: 'synthetic-glove-985' })
    let inbound = '1800s', outbound = '1800s', condition = 'ROUTE_EXISTS', code = 0
    h.maps.routeAnswer = body => body.origins.flatMap((o, i) => body.destinations.map((d, j) => ({ originIndex: i, destinationIndex: j, status: { code }, condition, distanceMeters: 1000, duration: o.waypoint.location.latLng.latitude === 1 ? inbound : outbound })))
    const link = await h.command('booking.offer', { jobId: job.id, generate })
    assert.deepEqual(link.slots.map(x => x.start), ['09:30', '10:00', '10:30'], 'both directed legs fit; exact thirty-minute boundaries are included')
    const request = (slotId, token = link.token) => h.request('/api/glove/public/booking', { as: '', headers: { authorization: `Bearer ${token}` }, ...(slotId ? { method: 'POST', body: { slotId } } : {}) })
    const starts = async () => (await request().then(r => r.json())).offer.slots.map(x => x.start)
    assert.deepEqual(await starts(), ['09:30', '10:00', '10:30'])
    inbound = '1800.001s'
    assert.deepEqual(await starts(), ['10:00', '10:30'], 'even a fractional second over the inbound gap is refused')
    inbound = '1800s'; outbound = '1800.001s'
    assert.deepEqual(await starts(), ['09:30', '10:00'], 'outbound travel uses the following visit boundary, without rounding down')
    outbound = '3601s'
    assert.deepEqual(await starts(), ['09:30'], 'changed routes invalidate formerly feasible windows')
    assert.equal((await request(link.slots[1].id)).status, 409)
    assert.equal((await h.state()).visits.filter(v => v.jobId === job.id).length, 0, 'travel refusal creates no booking')
    outbound = '1800s'
    for (const unavailable of ['http', 'no-route', 'provider-status', 'malformed']) {
      h.maps.status.routes = unavailable === 'http' ? 503 : undefined
      condition = unavailable === 'no-route' ? 'ROUTE_NOT_FOUND' : 'ROUTE_EXISTS'
      code = unavailable === 'provider-status' ? 7 : 0
      inbound = unavailable === 'malformed' ? 'unknown' : '1800s'
      assert.deepEqual(await starts(), [], `${unavailable} is never zero-minute travel`)
      assert.equal((await request(link.slots[1].id)).status, 409)
    }
    delete h.maps.status.routes; condition = 'ROUTE_EXISTS'; code = 0; inbound = '1800s'
    const currentSite = (await h.state()).sites.find(s => s.id === sites[0].id)
    await h.command('site.save', { ...currentSite, address: 'Unknown Street' })
    assert.deepEqual(await starts(), [], 'an unavailable adjacent location is not invented')
    await h.command('site.save', { ...(await h.state()).sites.find(s => s.id === sites[0].id), address: sites[0].address })
    const changed = await h.command('visit.change', { visitId: following.id, version: following.version, reason: 'Updated following schedule', technicianId: tech.id, date, start: '11:30', end: '12:30' })
    assert.deepEqual(await starts(), ['09:30', '10:00'], 'the current following schedule is rechecked')
    await h.command('visit.change', { visitId: changed.id, version: changed.version, reason: 'Restored following schedule', technicianId: tech.id, date, start: '12:00', end: '13:00' })
    const baseAnswer = h.maps.routeAnswer
    let calls = 0
    h.maps.routeAnswer = body => {
      if (++calls === 4) outbound = '10000s'
      return baseAnswer(body)
    }
    assert.equal((await request(link.slots[1].id)).status, 409, 'final assignment rechecks routes after the displayed availability')
    assert.equal((await h.state()).visits.filter(v => v.jobId === job.id).length, 0)
    outbound = '1800s'; calls = 0
    let competing
    h.maps.routeAnswer = async body => {
      if (++calls === 4) competing = await h.command('visit.book', { jobId: beforeJob.id, technicianId: tech.id, date, start: '10:00', end: '11:00' })
      return baseAnswer(body)
    }
    assert.equal((await request(link.slots[1].id)).status, 409, 'a schedule change during final routing defeats the atomic commit and is rechecked')
    assert.ok(competing)
    assert.equal((await h.state()).visits.filter(v => v.jobId === job.id).length, 0)
    await h.command('visit.cancel', { visitId: competing.id, version: competing.version, reason: 'Release the competing work' })
    const otherOwner = await h.person('Travel Alternate Owner', 'owner')
    h.maps.routeAnswer = baseAnswer
    const authorityLink = await otherOwner.run('booking.offer', { jobId: job.id, generate })
    calls = 0
    h.maps.routeAnswer = async body => {
      if (++calls === 4) await h.command('role.set', { operatorId: otherOwner.id, role: 'dispatcher' })
      return baseAnswer(body)
    }
    const authorityRefusal = await request(authorityLink.slots[1].id, authorityLink.token)
    assert.equal(authorityRefusal.status, 404, `Owner authority withdrawn during final routing refuses the commit: ${await authorityRefusal.text()}`)
    assert.equal((await h.state()).visits.filter(v => v.jobId === job.id).length, 0)
    await h.command('role.set', { operatorId: otherOwner.id, role: 'owner' })
    h.maps.routeAnswer = baseAnswer
    const alternative = await h.command('technician.save', { name: 'Alternative eligible technician' })
    // Longer outbound travel excludes the original technician; another eligible
    // technician with no adjacent stops is a real feasible alternative.
    outbound = '10000s'
    assert.deepEqual(await starts(), ['09:30', '10:00', '10:30'])
    assert.equal((await request(link.slots[1].id)).status, 200)
    const booked = (await h.state()).visits.filter(v => v.jobId === job.id)
    assert.equal(booked.length, 1)
    assert.deepEqual([booked[0].technicianId, booked[0].local.start, booked[0].arrivalWindow], [alternative.id, '10:00', { start: '10:00', end: '11:00' }])
    assert.equal((await request(link.slots[1].id)).status, 404)
  } finally { await h.close() }
}

// PLAN-007: enumerate native entitlements from the commands that created them,
// independently of every due projection, at a UTC date different from local today.
async function ownerDueBrief() {
  const h = await installation({ at: '2030-01-02T02:00:00Z' })
  try {
    await h.command('business.save', { name: 'Pacheco Plumbing & HVAC', timezone: 'America/Chicago' })
    const service = await h.command('service.save', { code: 'BRIEF', name: 'Seasonal inspection', unitPrice: '149.00', tax: 'TAXABLE' })
    const plan = await h.command('plan.save', { name: 'Seasonal Care', price: '228.00', termMonths: 12, includedVisits: 2, visitServiceId: service.id, formIds: [] })
    const person = await h.person('Brief Technician', 'technician')
    const tech = await h.command('technician.save', { name: person.name, operatorId: person.id })
    const members = []
    for (const [name, startDate] of [['Ellen Brooks', '2029-07-01'], ['Rosa Diaz', '2030-01-01'], ['Lee Park', '2029-07-01'], ['Morgan Chen', '2029-07-01'], ['Alex Rivera', '2030-01-02']]) {
      const customer = await h.command('customer.save', { name })
      const site = await h.command('site.save', { customerId: customer.id, address: `${members.length + 10} Service Street`, zip: '78704' })
      const agreement = await h.command('agreement.sell', { planId: plan.id, customerId: customer.id, siteId: site.id, via: 'phone', startDate })
      members.push({ customer, site, agreement })
    }
    const book = async (member, index, start, end) => {
      const job = await h.command('job.create', { customerId: member.customer.id, siteId: member.site.id, agreementId: member.agreement.id, agreementVisitIndex: index, title: 'Included seasonal inspection' })
      return h.command('visit.book', { jobId: job.id, technicianId: tech.id, date: '2030-01-01', start, end })
    }
    await book(members[0], 0, '09:00', '09:30')
    const completed = await book(members[2], 1, '10:00', '10:30')
    await person.run('visit.arrive', { visitId: completed.id, deviceTime: completed.startAt })
    await person.run('visit.complete', { visitId: completed.id, deviceTime: completed.endAt, summary: 'Inspection completed', signoff: { absentReason: 'Customer away' } })
    await h.command('agreement.decline', { agreementId: members[3].agreement.id, version: members[3].agreement.version, index: 0, method: 'phone', customerName: members[3].customer.name, reason: 'Customer explicitly declined this inspection' })
    // Two Ellen entitlements, Rosa's first, Lee's uncompleted sibling and Morgan's
    // undeclined sibling remain. Rosa's second and both Alex visits are future work.
    const expected = [[0, 0, '2029-07-01', true], [0, 1, '2030-01-01', false], [1, 0, '2030-01-01', false], [2, 0, '2029-07-01', false], [3, 1, '2030-01-01', false]].map(([member, index, due, booked]) => {
      const { customer, agreement } = members[member]
      return { id: `${agreement.id}:${index}`, customer: customer.name, customerId: customer.id, due, booked }
    }).sort((a, b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id))
    const read = async path => { const r = await h.request(path); assert.equal(r.status, 200); return r.json() }
    const before = await h.state()
    for (const restarted of [false, true]) {
      if (restarted) await h.restart()
      const due = await read('/api/glove/due-visits')
      assert.deepEqual(due.visits.map(v => ({ id: v.id, customer: v.customer, customerId: v.customerId, due: v.due, booked: v.booked })), expected, 'five exact outstanding native identities, including booked work and excluding future, completed and declined work')
      const dashboard = await read('/api/glove/dashboard')
      assert.equal(dashboard.date, '2030-01-01', 'Today uses the business date, not the UTC date')
      assert.deepEqual(dashboard.agreementsDue, { count: 5, list: expected.map(v => ({ id: v.id, customer: v.customer, plan: 'Seasonal Care', next: v.due, left: 1 })) })
      const brief = await read('/api/glove/brief')
      assert.deepEqual([brief.date, brief.timezone], ['2030-01-01', 'America/Chicago'])
      assert.deepEqual(brief.sections.agreements, expected.map(v => ({ kind: 'agreementDue', id: v.id, text: `${v.customer}: Seasonal Care visit due ${v.due}${v.booked ? ' (booked, awaiting completion)' : ''}`, agreementHref: `#customers/${v.customerId}`, action: { label: 'Schedule included visit', href: '#dispatch' } })))
      assert.deepEqual(await h.state(), before, 'dashboard, due-list and brief reads preserve the entire domain state, also after restart')
    }
  } finally { await h.close() }
}

// A committed public command can lose its transport reply. Recovery reads the
// durable outcome with the original identity and grants no new booking power.
async function interruptedBooking() {
  const h = await installation({ at: '2030-01-02T02:00:00Z' })
  try {
    await h.command('business.save', { name: 'Synthetic Recovery Business', timezone: 'America/Chicago' })
    const service = await h.command('service.save', { code: 'RECOVER', name: 'Recovery inspection', unitPrice: '25.00', tax: 'TAXABLE' })
    const plan = await h.command('plan.save', { name: 'Recovery Care', price: '50.00', termMonths: 12, includedVisits: 1, visitServiceId: service.id, formIds: [] })
    const office = await h.person('Synthetic Recovery Office', 'office'), person = await h.person('Synthetic Recovery Technician', 'technician')
    const tech = await h.command('technician.save', { name: person.name, operatorId: person.id })
    const members = []
    for (let i = 0; i < 3; i++) {
      const customer = await h.command('customer.save', { name: `Synthetic recovery member ${i + 1}` })
      const site = await h.command('site.save', { customerId: customer.id, address: `${i + 1} Synthetic Recovery Street` })
      const agreement = await h.command('agreement.sell', { planId: plan.id, customerId: customer.id, siteId: site.id, via: 'phone', startDate: '2030-01-01' })
      members.push({ customer, site, agreement })
    }
    const makeJob = member => office.run('job.create', { customerId: member.customer.id, siteId: member.site.id, agreementId: member.agreement.id, agreementVisitIndex: 0, title: 'Included recovery inspection' })
    const retained = await makeJob(members[1]), job = await makeJob(members[0])
    const commandId = crypto.randomUUID(), payload = { jobId: job.id, technicianId: tech.id, date: '2030-01-01', start: '06:00', end: '06:30' }
    const response = await h.request('/api/glove/commands', { method: 'POST', as: office.cookie, body: { commandId, type: 'visit.book', payload } })
    assert.equal(response.status, 200)
    await response.arrayBuffer() // Discard the real reply; never seed a booking or saved outcome.
    const before = await h.state(), visit = before.visits.find(v => v.jobId === job.id)
    assert.ok(visit)
    assert.equal(before.jobs.length, 2)
    assert.equal(before.visits.length, 1)
    await h.restart()
    const recovered = await office.run('visit.book', payload, { commandId })
    assert.equal(recovered.id, visit.id)
    assert.deepEqual(await h.state(), before, 'replay after restart creates no visit or event')
    await office.run('visit.book', { ...payload, start: '07:00', end: '07:30' }, { commandId, error: 'IDEMPOTENCY' })
    const readDue = async () => (await h.request('/api/glove/due-visits').then(r => r.json())).visits
    const due = await readDue()
    assert.deepEqual(due.map(v => [v.id, v.booked, v.jobId]).sort(), [
      [`${members[0].agreement.id}:0`, true, job.id],
      [`${members[1].agreement.id}:0`, false, retained.id],
      [`${members[2].agreement.id}:0`, false, null],
    ].sort(), 'all three remain due; later entries are unbooked with the retained job intact')
    const { activity, exported } = await assertTrail(h, ['job.created', 'visit.booked'])
    const event = activity.filter(e => e.kind === 'visit.booked')
    assert.equal(event.length, 1)
    assert.deepEqual([event[0].commandId, event[0].jobId, event[0].actorId, event[0].actorRole], [commandId, job.id, office.id, 'office'])
    assert.deepEqual(exported.timeline.filter(e => e.kind === 'visit.booked').map(e => [e.id, e.command_id, e.actor_id]), [[event[0].id, commandId, office.id]])
    // Resume only by explicit commands, reusing the retained included job.
    await office.run('visit.book', { ...payload, jobId: retained.id, start: '06:30', end: '07:00' })
    const last = await makeJob(members[2])
    await office.run('visit.book', { ...payload, jobId: last.id, start: '07:00', end: '07:30' })
    await person.run('visit.arrive', { visitId: visit.id, deviceTime: visit.startAt })
    await person.run('visit.complete', { visitId: visit.id, deviceTime: visit.endAt, summary: 'Recovered inspection complete', signoff: { absentReason: 'Customer away' } })
    await h.restart()
    assert.deepEqual((await readDue()).map(v => [v.id, v.booked]).sort(), members.slice(1).map(m => [`${m.agreement.id}:0`, true]).sort())
    const final = await h.state()
    assert.equal(final.jobs.length, 3)
    assert.equal(final.visits.length, 3)
    const completeTrail = await assertTrail(h, ['job.completed'])
    assert.equal(completeTrail.activity.filter(e => e.kind === 'visit.booked' && e.commandId === commandId).length, 1)
  } finally { await h.close() }
}

async function renewalEvidence(t) {
  const h = await installation({ at: '2030-02-25T18:00:00Z' })
  t.after(() => h.close())
  await h.command('business.save', { name: 'Renewal Heating', timezone: 'America/Chicago' })
  const branch = await h.command('branch.save', { name: 'East', prefix: 'EAS', timezone: 'UTC', zips: [] })
  const service = await h.command('service.save', { code: 'TUNE', name: 'Tune-up', unitPrice: '120.00', tax: 'FREE' })
  const plan = await h.command('plan.save', { name: 'Comfort Club', price: '180.00', termMonths: 2, includedVisits: 2, visitServiceId: service.id })
  const office = await h.person('Renewal Office', 'office'), viewer = await h.person('Renewal Viewer', 'viewer')
  await h.command('branch.limit', { operatorId: office.id, branchId: 'main' })

  const sell = async (name, branchId) => {
    const customer = await h.command('customer.save', { name })
    const site = await h.command('site.save', { customerId: customer.id, address: '10 Service Street', ...(branchId ? { branchId } : {}) })
    const a = await h.command('agreement.sell', { customerId: customer.id, siteId: site.id, planId: plan.id, via: 'phone', startDate: '2030-01-01' })
    return { a, customer, site }
  }
  const { a, customer, site } = await sell('Renewing Member')
  const { a: cancelled } = await sell('Cancelling Member')
  const { a: unconfirmed } = await sell('Unconfirmed Member')
  const { a: outside } = await sell('Other Branch Member', branch.id)
  const { a: conflict, customer: conflictCustomer, site: conflictSite } = await sell('Member With Replacement')
  const { a: ended } = await sell('Ending Member')
  const read = async (path, as) => {
    const r = await h.request(`/api/glove/${path}`, { as })
    assert.equal(r.status, 200, await r.clone().text())
    return r.json()
  }
  const upcoming = () => read('agreements?upcoming=1', office.cookie)
  const member = () => read(`agreements?customerId=${customer.id}`, office.cookie)
  const evidence = { authorizedOn: '2030-02-24', authorizationReference: 'Customer approved the same terms by phone', noticeSentOn: '2030-02-20', noticeReference: 'Term and price notice mailed' }
  const payload = agreement => ({ agreementId: agreement.id, version: agreement.version, ...evidence })
  assert.deepEqual((await upcoming()).agreements.map(r => r.id).sort(), [a.id, cancelled.id, unconfirmed.id, conflict.id, ended.id].sort())
  assert.equal((await member()).agreements[0].nextTerm.status, 'needsRecords')
  await viewer.run('agreement.renewalRecord', payload(a), { error: 'FORBIDDEN' })
  await office.run('agreement.renewalRecord', payload(outside), { error: 'NOT_FOUND' })
  const unsigned = await h.request('/api/glove/commands', { method: 'POST', as: '', body: { commandId: crypto.randomUUID(), type: 'agreement.renewalRecord', payload: payload(a) } })
  assert.equal(unsigned.status, 401)
  for (const invalid of [{ noticeSentOn: undefined }, { noticeSentOn: '2030-02-30' }, { noticeSentOn: '2030-02-26' }, { authorizationReference: '' }]) {
    await office.run('agreement.renewalRecord', { ...payload(a), ...invalid }, { error: 'INPUT' })
  }
  const record = agreement => office.run('agreement.renewalRecord', payload(agreement))
  const scheduled = await record(a)
  assert.equal(scheduled.renewal.recordedBy.id, office.id)
  assert.equal((await member()).agreements[0].nextTerm.status, 'scheduled')
  const cancel = { agreementId: cancelled.id, version: cancelled.version, reason: 'Customer declined the next term' }
  const toCancel = await record(cancelled)
  await office.run('agreement.renewalCancel', cancel, { error: 'STALE' })
  const cancelledRow = await office.run('agreement.renewalCancel', { ...cancel, version: toCancel.version })
  assert.equal(cancelledRow.endedAt, null, 'cancellation leaves the current term in place')
  await record(conflict)
  const pendingEnd = await record(ended)
  await office.run('agreement.end', { agreementId: pendingEnd.id, version: pendingEnd.version, reason: 'Customer requested immediate end' })
  await h.command('plan.save', { ...plan, price: '240.00', includedVisits: 1 })
  await h.command('agreement.sell', { customerId: conflictCustomer.id, siteId: conflictSite.id, planId: plan.id, via: 'phone', startDate: '2030-03-01' })
  const current = await upcoming()
  assert.equal(current.agreements.find(r => r.id === conflict.id).nextTerm.status, 'blocked')
  assert.equal(current.agreements.some(r => r.id === cancelled.id), false)

  const early = '2030-03-01T05:59:59Z', boundary = '2030-03-01T06:00:00Z'
  await h.setTime(early)
  await office.run('agreement.renewalRecord', { ...payload(unconfirmed), noticeSentOn: '2030-02-28' }, { error: 'INPUT' })
  await h.scheduled(early)
  assert.equal((await member()).today, '2030-02-28')
  assert.equal((await member()).agreements.length, 1, 'UTC midnight is too early in the business time zone')
  const oldDue = (await read('due-visits')).visits.filter(v => v.agreementId === a.id)
  assert.deepEqual(oldDue.map(v => v.due), ['2030-01-01', '2030-02-01'])
  await h.setTime(boundary)
  await Promise.all([h.scheduled(boundary), h.scheduled(boundary)])
  await h.restart()
  await h.scheduled(boundary)
  await office.run('agreement.renewalRecord', payload(unconfirmed), { error: 'RENEWAL' })

  const rows = (await read('agreements')).agreements
  const successors = rows.filter(r => r.renewedFromId)
  assert.equal(successors.length, 1, 'cancellation, lack of evidence, term ending and an overlap create no successor')
  const [next] = successors
  assert.deepEqual([next.renewedFromId, next.startDate, next.endDate, next.active, next.plan, next.renewal], [a.id, '2030-03-01', '2030-04-30', true, a.plan, undefined])
  const previous = rows.find(r => r.id === a.id)
  assert.deepEqual([previous.active, previous.renewal.successorId, previous.nextTerm.status], [false, next.id, 'renewed'])
  assert.deepEqual((await member()).agreements.map(r => r.id).sort(), [a.id, next.id].sort())
  const due = (await read('due-visits')).visits
  assert.deepEqual(due.filter(v => v.agreementId === a.id), oldDue, 'every outstanding old visit keeps its identity and due date')
  assert.deepEqual(due.filter(v => v.agreementId === next.id).map(v => v.due), ['2030-03-01'])
  const oldVisit = oldDue[0]
  const jobPayload = { customerId: customer.id, siteId: site.id, agreementId: a.id, title: 'Outstanding tune-up' }
  await office.run('job.create', jobPayload, { error: 'AGREEMENT' })
  const job = await office.run('job.create', { ...jobPayload, agreementVisitIndex: oldVisit.index })
  assert.deepEqual([job.agreementId, job.agreementVisitIndex, job.totals.total], [a.id, oldVisit.index, '0.00'])
  await office.run('job.create', { ...jobPayload, agreementVisitIndex: oldVisit.index }, { error: 'ENTITLEMENT' })
  const tech = await h.command('technician.save', { name: 'Renewal Technician' })
  const booking = await office.run('visit.book', { jobId: job.id, technicianId: tech.id, date: '2030-03-01', start: '09:00', end: '09:30' })
  const afterBooking = (await read('due-visits', office.cookie)).visits
  assert.deepEqual(afterBooking.find(v => v.id === oldVisit.id), { ...oldVisit, jobId: job.id, visitId: booking.id, booked: true })
  assert.deepEqual(afterBooking.filter(v => v.agreementId === next.id), due.filter(v => v.agreementId === next.id), 'booking old work leaves the next term untouched')
  assert.equal((await read(`documents/agreement/${next.id}`)).status, 'renewed')
  assert.ok((await read(`sites/${site.id}/history`)).entries.some(e => e.id === next.id && e.status === 'renewed'))
  assert.equal((await read('reports/agreements.json?from=2030-03-01&to=2030-03-01')).sold, 0)
  const { activity } = await assertTrail(h, ['agreement.renewalRecorded', 'agreement.renewalCancelled', 'agreement.renewed'])
  assert.deepEqual(activity.filter(e => e.kind === 'agreement.renewed').map(e => [e.subjectId, e.actorRole]), [[next.id, 'system']])
  const state = await h.state()
  assert.deepEqual([state.invoices.length, state.payments.length, state.messages.length], [0, 0, 0])
}
