import assert from 'node:assert/strict'
import { takeBranchAgent } from './initialize-branch-agent.mjs'

/** SURFACE-002 point 1 through native desk commands and the real MCP door. */
export async function serviceWorkJourney({ request, origin, cookie }) {
  const agent = takeBranchAgent()
  assert.ok(agent, 'native branch agent fixture')
  const json = 'application/json'
  const desk = async (type, payload) => {
    const response = await request(origin + '/api/glove/commands', {
      method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': json },
      body: JSON.stringify({ commandId: crypto.randomUUID(), type, payload }),
    })
    const body = await response.json()
    assert.equal(response.status, 200, `${type}: ${body.error?.code}`)
    return body.result
  }
  const mcp = async (method, params = {}, headers = {}) => {
    const response = await request(origin + '/mcp', {
      method: 'POST',
      headers: { Origin: origin, Cookie: agent.cookie, Accept: 'application/json, text/event-stream', 'Content-Type': json, 'MCP-Protocol-Version': '2025-11-25', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
    return { status: response.status, body: await response.json() }
  }
  const read = async uri => {
    const { status, body } = await mcp('resources/read', { uri })
    assert.equal(status, 200)
    assert.equal(body.error?.data?.code, undefined, uri)
    const [record] = body.result.contents
    assert.equal(record.uri, uri)
    assert.equal(record._meta['com.runeditrun/untrusted'], true)
    assert.ok(body.result._meta['com.runeditrun/decision'].classes.some(item => item.class === 'standard'))
    return JSON.parse(record.text)
  }
  const branch = await desk('branch.save', { name: 'Harbor', prefix: 'HBR', timezone: 'America/Chicago', zips: [] })
  await desk('role.set', { operatorId: agent.id, role: 'agent' })
  await desk('branch.limit', { operatorId: agent.id, branchId: branch.id })
  const resource = (kind, id) => `glove://${kind}/${id}`
  const fixture = async (label, branchId) => {
    const customer = await desk('customer.save', { name: `${label} customer`, abn: 'synthetic-tax-id', taxExemption: { certificateNumber: 'synthetic-certificate', expires: '2099-12-31' } })
    const site = await desk('site.save', { customerId: customer.id, address: `100 ${label} Street`, accessNotes: `${label} side door`, branchId })
    const enquiry = await desk('enquiry.create', { customerId: customer.id, siteId: site.id, description: `${label} water heater assessment` })
    const technician = await desk('technician.save', { name: `${label} technician`, branchId })
    const { job } = await desk('assessment.book', {
      enquiryId: enquiry.id, technicianId: technician.id, instructions: 'Measure the vent',
      date: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), start: '10:00', end: '11:00',
    })
    const line = unitPrice => ({ description: 'Replace the heater', quantity: '1', unitPrice })
    const first = await desk('quote.draft', { enquiryId: enquiry.id, title: `${label} heater quote`, lines: [line('175.00')] })
    const priced = await desk('quote.approve', { quoteId: first.id, version: first.version, revision: 1 })
    const revisable = await desk('quote.revise', {
      quoteId: first.id, version: priced.version,
      options: [{ name: 'Standard', lines: [line('190.00')] }, { name: 'Extended', lines: [line('240.00')] }],
    })
    return { customer, site, enquiry, job, priced, revisable }
  }
  const own = await fixture('Harbor', branch.id)
  const other = await fixture('Main', null)
  const start = resource('requests', own.enquiry.id)
  const quote = resource('quotes', own.priced.id)
  const n1 = quote + '/revisions/1', n2 = quote + '/revisions/2'
  const templates = await mcp('resources/templates/list')
  assert.equal(templates.status, 200)
  assert.deepEqual(templates.body.result.resourceTemplates.map(row => row.uriTemplate).sort(), [
    'glove://assessments/{id}', 'glove://customers/{id}', 'glove://quotes/{id}', 'glove://quotes/{id}/revisions/{revision}',
    'glove://requests/{id}', 'glove://sites/{id}',
  ])
  const linked = await read(start)
  assert.equal(linked.description, own.enquiry.description)
  assert.deepEqual(linked.links, {
    customer: resource('customers', own.customer.id), site: resource('sites', own.site.id),
    assessment: resource('assessments', own.job.id), quotes: [quote], winningQuote: null,
  })
  const customer = await read(linked.links.customer)
  assert.equal(customer.name, own.customer.name)
  for (const field of ['abn', 'taxExemption', 'savedCards']) assert.equal(Object.hasOwn(customer, field), false)
  const site = await read(linked.links.site)
  assert.equal(site.accessNotes, own.site.accessNotes)
  assert.equal(site.links.customer, linked.links.customer)
  const assessment = await read(linked.links.assessment)
  assert.equal(assessment.instructions, own.job.instructions)
  assert.equal(assessment.links.request, start)

  const draft = await read(linked.links.quotes[0])
  assert.equal(draft.links.request, start)
  assert.equal(draft.links.currentRevision, n2)
  assert.deepEqual(draft.links.revisions, [n1, n2])
  assert.deepEqual(draft.links.pricedRevisions, [n1])
  assert.equal(draft.links.acceptedRevision, null)
  const previous = await read(draft.links.pricedRevisions[0])
  assert.deepEqual([previous.n, previous.totals.total, previous.links.quote], [1, '175.00', quote])
  assert.deepEqual(previous.approval, own.priced.revisions[0].approval)
  assert.equal(Object.hasOwn(previous.totals.taxContext, 'exemption'), false)
  assert.equal((await read(draft.links.currentRevision)).approval, null)

  const approved = await desk('quote.approve', { quoteId: own.priced.id, version: own.revisable.version, revision: 2 })
  const accepted = await desk('quote.accept', { quoteId: own.priced.id, version: approved.version, revision: 2, method: 'phone', customerName: own.customer.name, choice: { optionId: 'option-2' } })
  const won = await read(start)
  assert.equal(won.links.winningQuote, quote)
  const decided = await read(won.links.winningQuote)
  assert.deepEqual(decided.links.pricedRevisions, [n1, n2])
  assert.equal(decided.links.acceptedRevision, n2)
  assert.deepEqual(decided.acceptance.choice, accepted.acceptance.choice)
  assert.equal(decided.acceptance.totals.total, '240.00')
  const chosen = await read(decided.links.acceptedRevision)
  assert.deepEqual([chosen.n, chosen.approval, chosen.options[1].totals.total], [2, approved.revisions[1].approval, '240.00'])
  assert.deepEqual(await read(decided.links.pricedRevisions[0]), previous)

  const unavailable = async uri => {
    const { status, body } = await mcp('resources/read', { uri })
    assert.equal(status, 200)
    assert.equal(body.result, undefined)
    return body.error
  }
  const missing = await unavailable(resource('requests', crypto.randomUUID()))
  assert.equal(missing.data.code, 'resource_unavailable')
  const outside = [
    resource('requests', other.enquiry.id), resource('customers', other.customer.id), resource('sites', other.site.id),
    resource('assessments', other.job.id), resource('quotes', other.priced.id), resource('quotes', other.priced.id) + '/revisions/1',
  ]
  for (const uri of [...outside, quote + '/revisions/3']) assert.deepEqual(await unavailable(uri), missing)
  assert.equal((await mcp('resources/read', { uri: start }, { Cookie: '' })).status, 401)
  assert.equal((await mcp('resources/read', { uri: start }, { Cookie: cookie })).status, 401)
  assert.equal((await mcp('resources/read', { uri: start }, { Origin: 'https://outside.example' })).status, 401)
  assert.equal((await mcp('tools/call', { name: 'glove.pricebook.read', arguments: {} })).body.error.data.code, 'insufficient_scope')
  const customerLink = await desk('quote.link', { quoteId: accepted.id, version: accepted.version })
  assert.equal(typeof customerLink.token, 'string')
  const customerBearer = { Authorization: `Bearer ${customerLink.token}` }
  assert.equal((await mcp('resources/read', { uri: start }, { ...customerBearer, Cookie: '' })).status, 401)
  assert.equal((await mcp('resources/read', { uri: start }, customerBearer)).status, 401)

  await desk('branch.limit', { operatorId: agent.id, branchId: 'main' })
  assert.deepEqual(await unavailable(start), missing)
  assert.equal((await read(outside[0])).description, other.enquiry.description)
  await desk('role.set', { operatorId: agent.id, role: 'viewer' })
  assert.equal((await mcp('resources/read', { uri: outside[0] })).status, 401)
}
