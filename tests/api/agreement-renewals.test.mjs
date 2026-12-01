import test from 'node:test'
import assert from 'node:assert/strict'
import { installation, assertTrail } from './harness.mjs'

test('PLAN-003 office records renewal terms and cron creates one successor, preserving old visits', async t => {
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
  assert.equal((await read(`documents/agreement/${next.id}`)).status, 'renewed')
  assert.ok((await read(`sites/${site.id}/history`)).entries.some(e => e.id === next.id && e.status === 'renewed'))
  assert.equal((await read('reports/agreements.json?from=2030-03-01&to=2030-03-01')).sold, 0)
  const { activity } = await assertTrail(h, ['agreement.renewalRecorded', 'agreement.renewalCancelled', 'agreement.renewed'])
  assert.deepEqual(activity.filter(e => e.kind === 'agreement.renewed').map(e => [e.subjectId, e.actorRole]), [[next.id, 'system']])
  const state = await h.state()
  assert.deepEqual([state.invoices.length, state.payments.length, state.messages.length], [0, 0, 0])
})
