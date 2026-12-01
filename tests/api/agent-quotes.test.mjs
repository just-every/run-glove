import assert from 'node:assert/strict'
import test from 'node:test'
import { installation } from './harness.mjs'
import { quoteRequest } from '../agent-quote-fixtures.mjs'
import { accessToken, autonomousPolicy, policyEnvelope, seconds, signJws } from '../../src/modules/agent-door/conformance/crypto.mjs'

test('SURFACE-001 quote drafting respects company policy, scope and native customer erasure', async t => {
  const email = 'owner@example.test', sub = 'quote-fixture-owner', business = 'quote-fixture-business'
  const issuer = 'https://quote-authority.example.test', kid = 'fixture', installationId = crypto.randomUUID()
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const keys = { [kid]: { ...await crypto.subtle.exportKey('jwk', pair.publicKey), kid, alg: 'ES256', use: 'sig' } }
  const h = await installation({ bindings: origin => ({ RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys), RER_BUSINESS_TRUST: JSON.stringify({ v: 1, issuer, audience: origin, subject: installationId, email, keys }) }) })
  t.after(() => h.close())
  const iat = seconds()
  const settings = await signJws(pair.privateKey, kid, 'rer-business-settings+jwt', { v: 1, iss: issuer, aud: h.origin, sub: installationId, business,
    email, owner_id: sub, jti: crypto.randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null, team: null })
  const post = (path, body, headers = {}) => h.request(path, { method: 'POST', as: '', headers, body })
  assert.equal((await post('/api/rer/business-settings', { settings })).status, 200)

  const name = 'glove.quotes.prepare', scope = 'quotes:write'
  const context = { origin: h.origin, signer: { issuer, installationId, kid, privateKey: pair.privateKey }, person: { sub, email }, business,
    surface: { tools: [{ scope }], specialist: 'service coordinator' }, agentId: 'quote-fixture-agent', consent: crypto.randomUUID() }
  const adopt = async (document, revision) => {
    const { policy } = await policyEnvelope(context, document, { revision, seq: revision })
    assert.equal((await post('/api/rer/agent-policy', { policy })).status, 200)
  }
  const call = async (args, scopes = scope) => {
    const response = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, {
      Authorization: `Bearer ${await accessToken(context, { scope: scopes })}`, 'MCP-Protocol-Version': '2025-11-25', 'Mcp-Method': 'tools/call', 'Mcp-Name': name,
    })
    return { status: response.status, ...await response.json() }
  }
  const error = answer => answer.result?._meta?.['com.runeditrun/error'] ?? answer.error?.data

  await h.command('business.save', { name: 'Workshop service', timezone: 'America/Chicago', currency: 'USD' })
  const { customer, enquiry } = await quoteRequest(h.command, 'Synthetic Erasure Customer')
  const args = { enquiryId: enquiry.id, title: 'Private synthetic estimate', lines: [{ description: 'Inspect filter', quantity: '1', unitPrice: '25.00' }], idempotency_key: crypto.randomUUID() }
  const blocked = autonomousPolicy()
  blocked.rules[0].do = 'blocked'
  await adopt(blocked, 1)
  assert.equal(error(await call(args)).code, 'policy_blocked')
  await adopt(autonomousPolicy(), 2)
  const unscoped = await call(args, 'pricebook:read')
  assert.equal(unscoped.status, 403)
  assert.equal(error(unscoped).code, 'insufficient_scope')
  assert.equal(error(await call({ ...args, enquiryId: crypto.randomUUID() })).code, 'not_found')
  assert.deepEqual((await h.state()).quotes, [])

  const first = await call(args)
  assert.equal(first.result?.isError, false, error(first)?.code)
  const { quoteId } = first.result.structuredContent
  const other = await quoteRequest(h.command, 'Synthetic Peer Customer')
  const peerArgs = { ...args, enquiryId: other.enquiry.id, title: 'Peer estimate', idempotency_key: crypto.randomUUID() }
  const firstSite = (await h.state()).sites.find(row => row.customerId === customer.id)
  assert.equal(error(await call({ ...peerArgs, siteId: firstSite.id })).code, 'site')
  const peer = (await call(peerArgs)).result.structuredContent
  const preview = await h.command('privacy.preview', { customerId: customer.id, version: customer.version })
  const erased = await h.command('privacy.erase', { customerId: customer.id, version: customer.version, fingerprint: preview.fingerprint, confirm: 'ERASE' })
  const replay = await call(args)
  assert.equal(error(replay).code, 'subject_erased')
  assert.equal(error(replay).tombstone.erasure_id, erased.id)
  assert.equal(replay.result.structuredContent, undefined)
  assert.deepEqual((await call(peerArgs)).result.structuredContent, peer)
  assert.deepEqual((await h.state()).quotes.map(row => row.id), [peer.quoteId])
  const audit = await (await h.request('/agents/api/audit')).json()
  assert.ok(audit.rows.some(row => row.tool === name && row.tombstone?.erasure_id === erased.id && row.resource === null && row.idempotency_key === null))
  assert.ok(!JSON.stringify(audit).includes(quoteId))

  const held = autonomousPolicy()
  held.rules[0] = { id: 'all', class: '*', do: 'approval', approver: ['sponsor'], wait: 'PT1H' }
  await adopt(held, 3)
  const reviewed = await quoteRequest(h.command, 'Synthetic Approval Customer')
  const heldArgs = { ...args, enquiryId: reviewed.enquiry.id, idempotency_key: crypto.randomUUID() }
  const pending = error(await call(heldArgs))
  assert.equal(pending.code, 'approval_required')
  assert.deepEqual((await h.state()).quotes.map(row => row.id), [peer.quoteId])
  const approvalPath = `/agents/api/approvals/${pending.approval.id}`
  const { approval } = await (await h.request(approvalPath)).json()
  assert.equal(approval.state, 'pending')
  assert.ok(approval.summary.items.includes('Quote (USD 25.00, tax 0.00)'))
  const approved = await h.request(`${approvalPath}/approve`, { method: 'POST', body: { revision: approval.revision, summary_sha256: approval.summary_sha256 } })
  const completed = (await approved.json()).approval
  assert.equal(completed.state, 'executed', completed.code)
  const heldDraft = (await call(heldArgs)).result.structuredContent
  const saved = (await h.state()).quotes.filter(row => row.enquiryId === reviewed.enquiry.id)
  assert.deepEqual(saved.map(row => [row.id, row.status, row.revisions[0].approval]), [[heldDraft.quoteId, 'draft', null]])
})
