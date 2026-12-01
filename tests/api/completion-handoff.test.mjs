import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { installation } from './harness.mjs'

test('SURFACE-010 completed visit hands off one exact unbilled job under current branch authority', { timeout: 60_000 }, async t => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const issuer = 'https://business.example.test', business = 'test-business', installationId = 'test-glove'
  const keys = { test: publicKey.export({ format: 'jwk' }) }
  const h = await installation({ bindings: {
    RER_BUSINESS_TRUST: JSON.stringify({ v: 1, issuer, audience: 'self-host', subject: installationId, email: 'owner@example.test', keys }),
    RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId, RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys),
  } })
  t.after(() => h.close())
  const jws = (typ, claims) => {
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
    const input = `${encode({ alg: 'ES256', typ, kid: 'test' })}.${encode(claims)}`
    return `${input}.${sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
  }
  const iat = Math.floor(Date.now() / 1000), exp = iat + 600
  const eastOffice = await h.person('East Office', 'office'), westOffice = await h.person('West Office', 'office')
  const team = [eastOffice, westOffice].map((person, index) => ({ id: `office-${index}`, email: person.session.operator.email, name: person.name, role: 'member', invite: 0 }))
  const settings = jws('rer-business-settings+jwt', {
    v: 1, iss: issuer, aud: 'self-host', sub: installationId, business, email: 'owner@example.test',
    jti: crypto.randomUUID(), iat, exp, rev: 1, owner_id: 'owner', values: { display_name: 'Handoff Service' }, logo: null, team,
  })
  assert.equal((await h.request('/api/rer/business-settings', { method: 'POST', as: '', body: { settings } })).status, 200)
  const catalogue = 'rer-agent-classes/1'
  // The signed digest uses the policy document's canonical key order.
  const document = { catalogue, rules: [{ class: '*', do: 'autonomous', id: 'all' }], schema: 'rer-agent-policy/1', spend: { none: true } }
  const revision_signature = jws('rer-agent-policy-revision+jwt', {
    business, revision: 1, document_sha256: createHash('sha256').update(JSON.stringify(document)).digest('hex'),
  })
  const policy = jws('rer-agent-policy+jwt', {
    v: 1, iss: issuer, aud: h.origin, sub: installationId, business, seq: 1, revision: 1, paused: false, catalogue, document, revision_signature, iat, exp,
  })
  assert.equal((await h.request('/api/rer/agent-policy', { method: 'POST', as: '', body: { policy } })).status, 200)

  const agent = (index, scope = 'events:read unbilled-jobs:read') => {
    const { id: sub, email } = team[index]
    const token = jws('at+jwt', {
      iss: issuer, aud: h.origin + '/mcp', sub, email, act: { sub: `invoice-agent-${index}`, name: 'Invoice coordinator' },
      client_id: 'test-coordinator', scope, business, consent: `consent-${index}`, jti: crypto.randomUUID(), iat, exp,
    })
    return async (method, params = {}) => {
      const response = await h.request('/mcp', { method: 'POST', as: '', headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
        body: { jsonrpc: '2.0', id: crypto.randomUUID(), method, params } })
      assert.equal(response.status, 200)
      return response.json()
    }
  }
  const east = agent(0), west = agent(1)
  const events = async (rpc, args = {}) => {
    const reply = await rpc('tools/call', { name: 'glove.events.list', arguments: args })
    assert.equal(reply.result?.isError, false, JSON.stringify(reply.error ?? reply.result?._meta))
    return reply.result.structuredContent
  }

  await h.command('business.save', { name: 'Handoff Service', timezone: 'UTC', currency: 'USD', paymentTermsDays: 14 })
  const eastBranch = await h.command('branch.save', { name: 'East', prefix: 'EAS', timezone: 'UTC', zips: [] })
  const westBranch = await h.command('branch.save', { name: 'West', prefix: 'WES', timezone: 'UTC', zips: [] })
  await h.command('branch.limit', { operatorId: eastOffice.id, branchId: eastBranch.id })
  await h.command('branch.limit', { operatorId: westOffice.id, branchId: westBranch.id })
  const templates = await east('resources/templates/list')
  assert.ok(templates.result.resourceTemplates.some(item => item.uriTemplate === 'glove://unbilled-jobs/{id}'))
  const field = await h.person('Field Tech', 'technician')
  const tech = await h.command('technician.save', { name: field.name, operatorId: field.id, branchId: eastBranch.id })
  const customer = await h.command('customer.save', { name: 'Test customer' })
  const site = await h.command('site.save', { customerId: customer.id, address: '10 Test Street', branchId: eastBranch.id })
  const serviceCall = { customerId: customer.id, siteId: site.id, title: 'Fixture service', lines: [{ description: 'Inspection', quantity: '1', unitPrice: '31.00', tax: 'FREE' }] }
  const job = await h.command('job.create', serviceCall)
  const visit = await h.command('visit.book', { jobId: job.id, technicianId: tech.id, date: '2030-03-12', start: '09:00', end: '10:00' })
  await field.run('visit.arrive', { visitId: visit.id, deviceTime: visit.startAt })
  assert.deepEqual(await events(east), { events: [], cursor: null })

  const completion = { visitId: visit.id, deviceTime: visit.endAt, summary: 'Inspection complete', signoff: { absentReason: 'Customer away' } }
  const commandId = crypto.randomUUID()
  const completed = await field.run('visit.complete', completion, { commandId })
  assert.deepEqual(await field.run('visit.complete', completion, { commandId }), completed)
  await h.restart()

  const uri = `glove://unbilled-jobs/${job.id}`
  const { events: handoffs, cursor } = await events(east)
  assert.equal(handoffs.length, 1)
  const activity = await h.request('/api/glove/activity').then(response => response.json())
  const fact = activity.events.find(event => event.kind === 'job.completed' && event.jobId === job.id)
  assert.deepEqual(handoffs[0], { id: fact.id, at: fact.at, type: 'job.completed', uri, jobId: job.id, actor: { kind: 'business' } })
  assert.equal(cursor, fact.id)
  assert.deepEqual(await events(east, { after: cursor }), { events: [], cursor })
  assert.deepEqual(await events(west), { events: [], cursor: null })
  assert.deepEqual(await events(agent(0, 'events:read')), { events: [], cursor: null })
  const resource = await east('resources/read', { uri })
  assert.equal(resource.result.contents[0].uri, uri)
  const current = (await eastOffice.state()).jobs.find(row => row.id === job.id)
  assert.deepEqual(JSON.parse(resource.result.contents[0].text), { jobId: job.id, version: current.version })
  assert.equal((await west('resources/read', { uri })).error.data.code, 'resource_unavailable')

  await h.command('branch.limit', { operatorId: eastOffice.id, branchId: westBranch.id })
  assert.deepEqual(await events(east), { events: [], cursor: null })
  assert.equal((await east('resources/read', { uri })).error.data.code, 'resource_unavailable')
  await h.command('branch.limit', { operatorId: eastOffice.id, branchId: eastBranch.id })
  await h.command('role.set', { operatorId: eastOffice.id, role: 'viewer' })
  assert.deepEqual(await events(east), { events: [], cursor: null })
  await h.command('role.set', { operatorId: eastOffice.id, role: 'office' })
  assert.deepEqual(await events(east), { events: handoffs, cursor })
  const draft = await eastOffice.run('invoice.prepare', { jobId: handoffs[0].jobId })
  assert.equal(draft.jobId, job.id)
  assert.deepEqual(await events(east), { events: [], cursor: null })
  assert.equal((await east('resources/read', { uri })).error.data.code, 'resource_unavailable')

  const second = await h.command('job.create', serviceCall)
  const secondVisit = await h.command('visit.book', { jobId: second.id, technicianId: tech.id, date: '2030-03-12', start: '10:00', end: '11:00' })
  await field.run('visit.arrive', { visitId: secondVisit.id, deviceTime: secondVisit.startAt })
  await field.run('visit.complete', { ...completion, visitId: secondVisit.id, deviceTime: secondVisit.endAt })
  const beforeErasure = await events(east, { after: cursor })
  assert.deepEqual(beforeErasure.events.map(event => event.jobId), [second.id])
  const storedCustomer = (await h.state()).customers.find(row => row.id === customer.id)
  const target = { customerId: customer.id, version: storedCustomer.version }
  const { fingerprint } = await h.command('privacy.preview', target)
  await h.command('privacy.erase', { ...target, fingerprint, confirm: 'ERASE' })
  assert.deepEqual(await events(east, { after: cursor }), { events: [], cursor })
  assert.deepEqual(await events(east, { after: beforeErasure.cursor }), { events: [], cursor: beforeErasure.cursor })
  assert.equal((await east('resources/read', { uri: beforeErasure.events[0].uri })).error.data.code, 'resource_unavailable')
})
