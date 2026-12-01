import { scenario } from '../fixtures/scenario.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { assertTrail, installation } from './harness.mjs'
import { hubClock, hubCustomers, hubExpiry, hubPath } from '../fixtures/customer-hub.mjs'

test('COMM-006 customer links admit only their own documents and current visits, and fail after replacement, revocation or expiry', async t => {
  await scenario(t, 'COMM-006 customer links admit only their own documents and current visits, and fail after replacement, revocation or expiry', limitHubToItsCustomer)
  await scenario(t, 'COMM-006 removing or changing the customer relationship withdraws its link', withdrawHubOnRelationshipChange)
})

async function limitHubToItsCustomer(t) {
  const h = await installation({ at: hubClock })
  t.after(() => h.close())
  const { b, service, customers } = await hubCustomers(h)
  const [first, second] = customers
  const commandId = randomUUID(), payload = { customerId: first.customer.id }
  const a = await h.command('customer.hubLink', payload, { commandId })
  const z = await h.command('customer.hubLink', { customerId: second.customer.id })
  assert.equal(a.expiresAt, hubExpiry)
  assert.equal(z.expiresAt, hubExpiry)
  assert.deepEqual(await h.command('customer.hubLink', payload, { commandId }), { customerId: first.customer.id, id: a.id, expiresAt: hubExpiry })

  const open = (token, { path = hubPath, as = '', method = 'GET' } = {}) => h.request(path, {
    method, as, headers: token ? { authorization: `Bearer ${token}` } : {},
  })
  for (const [row, link] of [[first, a], [second, z]]) {
    const response = await open(link.token)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store, private')
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
    const content = await response.json()
    assert.deepEqual(Object.keys(content).sort(), ['business', 'customer', 'expiresInMs', 'invoices', 'quotes', 'receipts', 'visits'])
    assert.equal(content.expiresInMs, Date.parse(hubExpiry) - Date.parse(hubClock))
    assert.deepEqual(content.customer, { id: row.customer.id, name: row.customer.name })
    assert.deepEqual(content.quotes.map(q => q.id), [row.quote.id])
    assert.equal(content.quotes[0].lines[0].customerDescription, service.description)
    assert.deepEqual(content.visits.map(v => v.id), [row.visit.id])
    assert.deepEqual(content.invoices.map(i => i.id), [row.invoice.id])
    assert.deepEqual(content.receipts.map(r => [r.id, r.invoiceId, r.amount]), [[row.receipt.id, row.invoice.id, row.receipt.amount]])
    const serialized = JSON.stringify(content)
    for (const privateValue of [row.customer.email, row.site.address, row.site.accessNotes, row.hiddenQuote.title, row.receipt.reference, link.token]) {
      assert.ok(!serialized.includes(privateValue), 'hub excludes private fields and credentials')
    }
  }
  for (const result of [
    await open(null, { as: h.owner() }),
    await open(a.token, { path: `${hubPath}?customerId=${second.customer.id}` }),
    await open(a.token, { path: '/api/glove/state' }),
  ]) assert.ok([401, 404].includes(result.status))
  assert.equal((await open(a.token, { method: 'POST' })).status, 405)
  for (const person of [b.office, b.dispatcher, b.agent, b.priyaPerson]) {
    await person.run('customer.hubLink', payload, { error: 'FORBIDDEN' })
    await person.run('customer.hubLinkRevoke', { ...payload, linkId: a.id }, { error: 'FORBIDDEN' })
    assert.equal((await person.state()).customerHubLinks, undefined)
  }
  const integration = await h.command('token.issue', { name: 'Hub proof integration', role: 'dispatcher' })
  const send = (type, payload, token) => h.request('/api/glove/commands', {
    as: '', method: 'POST', body: { commandId: randomUUID(), type, payload },
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
  assert.equal((await send('customer.hubLink', payload)).status, 401)
  assert.equal((await send('customer.hubLink', payload, integration.token)).status, 403)
  assert.ok(!(await h.state()).grantable.some(type => ['customer.hubLink', 'customer.hubLinkRevoke'].includes(type)))

  const delegated = await h.person('Second owner', 'owner')
  const third = await h.command('customer.save', { name: 'Third customer' })
  const delegatedPayload = { customerId: third.id }
  const delegatedLink = await delegated.run('customer.hubLink', delegatedPayload)
  assert.equal((await open(delegatedLink.token)).status, 200)
  await h.command('branch.limit', { operatorId: delegated.id, branchId: 'main' })
  await delegated.run('customer.hubLink', delegatedPayload, { error: 'FORBIDDEN' })
  await delegated.run('customer.hubLinkRevoke', { ...delegatedPayload, linkId: delegatedLink.id }, { error: 'FORBIDDEN' })
  assert.equal((await open(delegatedLink.token)).status, 404)
  await h.command('branch.limit', { operatorId: delegated.id, branchId: null })
  assert.equal((await open(delegatedLink.token)).status, 404)
  const beforeDemotion = await delegated.run('customer.hubLink', delegatedPayload)
  assert.equal((await open(beforeDemotion.token)).status, 200)
  await h.command('role.set', { operatorId: delegated.id, role: 'viewer' })
  assert.equal((await open(beforeDemotion.token)).status, 404)
  await h.command('role.set', { operatorId: delegated.id, role: 'owner' })
  assert.equal((await open(beforeDemotion.token)).status, 404)
  const beforeSuspension = await delegated.run('customer.hubLink', delegatedPayload)
  assert.equal((await open(beforeSuspension.token)).status, 200)
  for (const status of ['inactive', 'active']) {
    const changed = await h.request('/auth/operator/status', { method: 'POST', body: { operatorId: delegated.id, status } })
    assert.equal(changed.status, 200)
    assert.equal((await open(beforeSuspension.token)).status, 404)
  }
  assert.ok(!(await h.state()).customerHubLinks.some(link => link.customerId === third.id))

  const replacement = await h.command('customer.hubLink', payload)
  assert.equal((await open(a.token)).status, 404)
  await h.command('customer.hubLinkRevoke', { ...payload, linkId: a.id }, { error: 'LINK_CHANGED' })
  await h.command('customer.hubLinkRevoke', { ...payload, linkId: replacement.id })
  const revoked = await open(replacement.token)
  assert.equal(revoked.status, 404)
  assert.equal((await open(z.token)).status, 200)
  const { activity, exported } = await assertTrail(h, ['hub.linkIssued', 'hub.opened', 'hub.linkRevoked'])
  assert.equal(activity.find(e => e.kind === 'hub.opened').actorName, 'Customer hub link holder')
  const retained = JSON.stringify({ activity, exported, state: await h.state() })
  for (const link of [a, z, replacement, delegatedLink, beforeDemotion, beforeSuspension]) assert.ok(!retained.includes(link.token), 'saved state, Activity and export omit bearer values')
  await h.setTime(hubExpiry)
  const expired = await open(z.token)
  assert.equal(expired.status, 404)
  assert.deepEqual(await expired.json(), await revoked.json())
}

async function withdrawHubOnRelationshipChange(t) {
  const h = await installation({ at: hubClock })
  t.after(() => h.close())
  const first = await h.command('customer.save', { name: 'First customer', email: 'first@example.test', phone: '+12025550101' })
  const second = await h.command('customer.save', { name: 'Second customer' })
  const issue = customerId => h.command('customer.hubLink', { customerId })
  const open = link => h.request(hubPath, { as: '', headers: { authorization: `Bearer ${link.token}` } })
  const original = await issue(first.id)
  const newEmail = await h.command('customer.save', { ...first, email: 'replacement@example.test' })
  assert.equal((await open(original)).status, 404)
  const beforePhoneChange = await issue(first.id)
  assert.equal((await open(beforePhoneChange)).status, 200)
  const edited = await h.command('customer.save', { ...newEmail, phone: '+12025550102' })
  assert.equal((await open(beforePhoneChange)).status, 404)
  const [a, z] = [await issue(first.id), await issue(second.id)]
  const merge = await h.command('customer.merge', { survivorId: first.id, mergedIds: [second.id], versions: { [first.id]: edited.version, [second.id]: second.version } })
  for (const link of [a, z]) assert.equal((await open(link)).status, 404)
  await h.command('customer.unmerge', { mergeId: merge.id, version: merge.version })
  for (const link of [a, z]) assert.equal((await open(link)).status, 404)
  const peer = await installation({ at: hubClock })
  t.after(() => peer.close())
  const fresh = await issue(second.id)
  assert.equal((await open(fresh)).status, 200)
  assert.equal((await peer.request(hubPath, { as: '', headers: { authorization: `Bearer ${fresh.token}` } })).status, 404)
  const restoredSecond = (await h.state()).customers.find(customer => customer.id === second.id)
  const subject = { customerId: second.id, version: restoredSecond.version }
  const { fingerprint } = await h.command('privacy.preview', subject)
  await h.command('privacy.erase', { ...subject, fingerprint, confirm: 'ERASE' })
  assert.equal((await open(fresh)).status, 404)
  assert.ok(!(await h.state()).customerHubLinks.some(link => link.customerId === second.id))
}
