import assert from 'node:assert/strict'
import { randomUUID, webcrypto } from 'node:crypto'
import { accessToken, autonomousPolicy, policyEnvelope, seconds, signJws } from '../../src/modules/agent-door/conformance/crypto.mjs'
import surface from '../../agent-surface.json' with { type: 'json' }

/** A signed company around a real Glove installation: its keys, its policy and an agent's calls to /mcp.
 * Pass `bindings` to installation(), then connect(h, at). `at(iso)` moves the clock and renews the policy. */
export async function agentCompany() {
  const { privateKey, publicKey } = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const signer = { privateKey, kid: 'test', issuer: 'https://business.example.test', installationId: randomUUID() }
  const keys = { [signer.kid]: await webcrypto.subtle.exportKey('jwk', publicKey) }
  const bindings = { RER_OWNER_CLAIM_ISSUER: signer.issuer, RER_OWNER_CLAIM_INSTALLATION_ID: signer.installationId, RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys),
    RER_BUSINESS_TRUST: JSON.stringify({ v: 1, issuer: signer.issuer, audience: 'https://127.0.0.1', subject: signer.installationId, email: 'owner@example.test', keys }) }
  async function connect(h, start) {
    let clock = Date.parse(start), document = autonomousPolicy(), rev = 0
    const company = { signer, surface, origin: h.origin, business: 'test-business', person: { sub: 'business-owner', email: 'owner@example.test' }, agentId: 'bookkeeper', consent: randomUUID(), seq: 0, revision: 0, now: () => clock }
    const post = async (path, body) => { const r = await h.request(path, { method: 'POST', as: '', body }); assert.equal(r.status, 200, await r.clone().text()) }
    const settings = async (team = null) => post('/api/rer/business-settings', { settings: await signJws(privateKey, signer.kid, 'rer-business-settings+jwt', { v: 1, iss: signer.issuer, aud: h.origin, sub: signer.installationId, business: company.business, email: company.person.email, owner_id: company.person.sub, jti: randomUUID(), iat: seconds(clock), exp: seconds(clock) + 300, rev: ++rev, values: {}, logo: null, team }) })
    const adopt = async (next = document, options) => {
      // Glove also checks the expiry in SQL, where the test clock does not reach.
      const { policy, payload } = await policyEnvelope(company, document = next, { exp: seconds(Math.max(clock, Date.now())) + 3600, ...options })
      await post('/api/rer/agent-policy', { policy })
      Object.assign(company, { seq: payload.seq, revision: payload.revision })
    }
    /** One tool call. The answer is `{ result }`, or `{ code, ...fields }` for a refusal. */
    const tool = async (name, args = {}, who = {}) => {
      const response = await h.request('/mcp', { method: 'POST', as: '', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, headers: { authorization: `Bearer ${await accessToken(company, who)}`, accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' } })
      const answer = await response.json(), error = answer.error?.data ?? answer.result?._meta?.['com.runeditrun/error']
      return error ?? { result: answer.result.structuredContent, decision: answer.result._meta?.['com.runeditrun/decision'] }
    }
    await settings(); await adopt()
    return { company, settings, adopt, tool, async at(iso) { clock = Date.parse(iso); await h.setTime(iso); await adopt() } }
  }
  return { bindings, connect }
}
