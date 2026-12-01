import assert from 'node:assert/strict'
import test from 'node:test'
import { accessToken, policyEnvelope, signJws } from '../../src/modules/agent-door/conformance/crypto.mjs'
import { business, completedJob, installation } from './harness.mjs'

const approvalKey = 'com.runeditrun/approval'
const decisionKey = 'com.runeditrun/decision'
const errorKey = 'com.runeditrun/error'
const receiptKey = 'com.runeditrun/receipt'

test('SURFACE-003 · MCP invoice drafting and exact company approval', async t => {
  const issuer = 'https://business.example.test', installationId = 'glove-invoice-test', kid = 'invoice-test'
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const keys = { [kid]: await crypto.subtle.exportKey('jwk', publicKey) }
  const h = await installation({ agentTrust: { issuer, installationId, keys } })
  t.after(() => h.close())
  const b = await business(h, { currency: 'USD' })
  const owner = (await (await h.request('/auth/session')).json()).operator
  const scope = { business: 'invoice-test-business', origin: h.origin, signer: { privateKey, kid, issuer, installationId },
    person: { sub: 'invoice-sponsor', email: b.office.session.operator.email }, agentId: 'invoice-agent', consent: crypto.randomUUID(), revision: 0, seq: 0,
    surface: { specialist: 'service coordinator', tools: [{ scope: 'invoice:prepare' }, { scope: 'invoice:approve' }] } }
  const iat = Math.floor(Date.now() / 1000)
  const settings = await signJws(privateKey, kid, 'rer-business-settings+jwt', {
    v: 1, iss: issuer, aud: h.origin, sub: installationId, business: scope.business, email: owner.email, owner_id: 'invoice-owner',
    jti: crypto.randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null,
    team: [{ id: scope.person.sub, email: scope.person.email, name: b.office.name, role: 'member', invite: 1 }],
  })
  const paired = await h.request('/api/rer/business-settings', { method: 'POST', as: '', body: { settings } })
  assert.equal(paired.status, 200, await paired.text())
  const { policy } = await policyEnvelope(scope, {
    schema: 'rer-agent-policy/1', catalogue: 'rer-agent-classes/1', spend: { none: true },
    rules: [{ id: 'default', class: '*', do: 'blocked' }, { id: 'draft', class: 'standard', do: 'autonomous' },
      { id: 'invoice-review', class: 'commitment', do: 'approval', approver: ['role:owner'], wait: 'PT1H' }],
  })
  const adopted = await h.request('/api/rer/agent-policy', { method: 'POST', body: { policy }, as: '' })
  assert.equal(adopted.status, 200, await adopted.text())
  const token = await accessToken(scope, { act: { sub: scope.agentId, name: 'Invoice coordinator', specialist: scope.surface.specialist } })
  const tool = async (name, args) => {
    const response = await h.request('/mcp', { method: 'POST', as: '', headers: {
      accept: 'application/json, text/event-stream', authorization: 'Bearer ' + token,
      'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': name,
    }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientCapabilities': { elicitation: { url: {} } },
      'io.modelcontextprotocol/clientInfo': { name: 'glove-invoice-test', version: '1' },
    } } } })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.ok(body.result, JSON.stringify(body.error))
    return body.result
  }
  const draft = async job => {
    const args = { jobId: job.id, idempotency_key: crypto.randomUUID() }
    const result = await tool('glove.invoice.prepare', args)
    assert.equal(result.isError, false, JSON.stringify(result._meta?.[errorKey]))
    assert.deepEqual(result._meta[decisionKey].classes, [{ class: 'standard', facts: { measure: 1 }, rule: 'draft', do: 'autonomous' }])
    assert.deepEqual((await tool('glove.invoice.prepare', args)).structuredContent, result.structuredContent)
    return result.structuredContent
  }
  const getInvoice = async id => (await h.state()).invoices.find(row => row.id === id)
  const openApproval = async (draft, previous) => {
    const args = { invoiceId: draft.id, revision: draft.revision, expected_revision: draft.version, idempotency_key: crypto.randomUUID() }
    const held = await tool('glove.invoice.approve', args)
    assert.equal(held.resultType, 'input_required', JSON.stringify(held._meta?.[errorKey]))
    assert.deepEqual(held._meta[decisionKey].classes, [{
      class: 'commitment', rule: 'invoice-review', do: 'approval', facts: { measure: 18900, currency: 'USD', counterparty: 'known' },
    }])
    assert.deepEqual(await getInvoice(draft.id), previous)
    const handle = held._meta[approvalKey]
    const path = '/agents/api/approvals/' + handle.id
    const { approval } = await (await h.request(path)).json()
    assert.deepEqual(approval.summary, {
      nativeTarget: { kind: 'invoice', id: draft.id }, target: { id: draft.id, name: draft.number },
      amount: { value: 189, currency: 'USD' }, items: ['Invoice revision 1', 'Currency USD', `Customer ID ${b.customer.id}`],
    })
    const page = await h.request(new URL(handle.url, h.origin).pathname)
    assert.equal(page.status, 200)
    const html = await page.text()
    for (const value of [draft.number, 'Invoice revision 1', 'Currency USD', b.customer.id, '$189.00']) assert.ok(html.includes(value))
    const body = { revision: approval.revision, summary_sha256: approval.summary_sha256 }
    const decide = async options => {
      const response = await h.request(path + '/approve', { method: 'POST', body, ...options })
      return { status: response.status, ...(await response.json()) }
    }
    return { args, decide }
  }

  const { job } = await completedJob(h, b)
  const result = await draft(job)
  const before = await getInvoice(result.id)
  assert.equal(before.status, 'draft')
  const preparer = { id: scope.agentId, name: 'Invoice coordinator', role: 'agent', sponsor: { id: b.office.id, name: b.office.name } }
  assert.deepEqual(before.revisions[0].preparedBy, preparer)
  assert.equal(before.revisions[0].approval, null)
  assert.equal(result.total, '189.00')
  const pending = await openApproval(result, before)
  assert.equal((await pending.decide({ as: b.office.cookie })).status, 403)
  assert.deepEqual(await getInvoice(result.id), before)
  const approved = await pending.decide()
  assert.equal(approved.approval.state, 'executed')
  const after = await getInvoice(result.id)
  assert.equal(after.status, 'approved')
  assert.equal(after.version, before.version + 1)
  assert.deepEqual({ ...after.revisions[0], approval: null }, before.revisions[0])
  assert.deepEqual(after.revisions[0].approval.approvers, [{ id: owner.id, name: owner.displayName }])
  assert.equal(after.revisions[0].approval.id, owner.id)
  const receipt = (await tool('glove.invoice.approve', pending.args))._meta[receiptKey]
  assert.deepEqual(receipt.approved_by, [owner.id])
  assert.equal(receipt.prepared_by.agent.id, scope.agentId)
  assert.equal(receipt.prepared_by.for.id, b.office.id)
  assert.deepEqual(await getInvoice(result.id), after)
  const nativeApproval = (await h.state()).approvals.find(row => row.subjectId === result.id)
  assert.deepEqual(nativeApproval.preparedBy, preparer)
  assert.equal(nativeApproval.approvedBy.id, owner.id)

  const second = await completedJob(h, b, '2026-10-21')
  const next = await draft(second.job)
  const stale = await openApproval(next, await getInvoice(next.id))
  const revised = await h.command('invoice.revise', { invoiceId: next.id, version: next.version, reason: 'Updated labor', lines: [
    { description: 'Revised labor', quantity: '1', unitPrice: '199.15', tax: 'FREE' },
  ] })
  assert.equal(revised.revisions.at(-1).n, 2)
  assert.equal(revised.revisions.at(-1).totals.total, '199.15')
  const current = await getInvoice(next.id)
  const refused = await stale.decide()
  assert.equal(refused.approval.state, 'refused')
  assert.equal(refused.approval.code, 'revision_conflict')
  assert.deepEqual(await getInvoice(next.id), current)

  const branch = await h.command('branch.save', { name: 'Second branch', prefix: 'SECOND', timezone: 'America/Chicago', zips: [] })
  await h.command('branch.limit', { operatorId: b.office.id, branchId: branch.id })
  const outside = await tool('glove.invoice.approve', { ...stale.args, revision: 2, expected_revision: revised.version, idempotency_key: crypto.randomUUID() })
  assert.equal(outside._meta[errorKey].code, 'not_found')
  assert.deepEqual(await getInvoice(next.id), current)
  const activities = (await (await h.request('/api/glove/activity')).json()).events
  assert.equal(activities.filter(event => event.kind === 'invoice.approved' && event.subjectId === result.id).length, 1)
  assert.equal(activities.some(event => event.kind === 'invoice.approved' && event.subjectId === next.id), false)
})
