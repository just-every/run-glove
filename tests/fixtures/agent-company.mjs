import assert from 'node:assert/strict'
import { randomBytes, randomUUID, webcrypto } from 'node:crypto'
import { request } from 'node:https'
import { accessToken, autonomousPolicy, policyEnvelope, seconds, signJws } from '../../src/modules/agent-door/conformance/crypto.mjs'
import { ownerSigninDigest } from '../../src/modules/operator-auth/owner-signin-grant.mjs'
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
      // SQL also compares the expiry with the real time, where the test clock does not reach, so a simulated month lies ahead of it.
      const { policy, payload } = await policyEnvelope(company, document = next, { exp: seconds(clock) + 900, ...options })
      await post('/api/rer/agent-policy', { policy })
      Object.assign(company, { seq: payload.seq, revision: payload.revision })
    }
    /** One tool call. The answer is `{ result }`, or `{ code, ...fields }` for a refusal. */
    const tool = async (name, args = {}, who = {}) => {
      const response = await h.request('/mcp', { method: 'POST', as: '', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, headers: { authorization: `Bearer ${await accessToken(company, who)}`, accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' } })
      const answer = await response.json(), refused = answer.result?._meta?.['com.runeditrun/error']
      // A refusal's sentence is in the answer's text; its metadata holds the code and details.
      const error = answer.error?.data ?? (refused && { ...JSON.parse(answer.result.content[0].text), ...refused })
      return error ?? { result: answer.result.structuredContent, decision: answer.result._meta?.['com.runeditrun/decision'] }
    }
    await settings(); await adopt()
    return { company, settings, adopt, tool, async at(iso) { clock = Date.parse(iso); await h.setTime(iso); await adopt() } }
  }
  return { bindings, connect }
}

/** The owner presses Open in the Business: its one-time row, and the two form posts of the browser. The answer is the browser's cookies.
 * With `proof: false` the Business does not say who pressed it. Node's fetch writes its own Sec-Fetch-Mode, so the forms go out over https itself. */
export async function openFromBusiness(h, { signer, ownerId, now = Date.now(), proof = true }) {
  const id = `business_open:${randomUUID()}`, token = randomBytes(32).toString('base64url'), iat = seconds(now)
  await h.db.prepare(`INSERT INTO oa_business_opens(id,token_hash,operator_id,operator_version,created_at,expires_at,issuer_origin,tool_origin)
    SELECT ?,?,o.id,o.version,?,?,?,? FROM oa_operators o JOIN oa_bootstrap b ON b.singleton=1 AND b.claim_id=o.id`).bind(id, await ownerSigninDigest(token), now, now + 60_000, signer.issuer, h.origin).run()
  const statement = proof ? { signed: await signJws(signer.privateKey, signer.kid, 'rer-business-open+jwt', { v: 1, iss: signer.issuer, aud: h.origin, installationId: signer.installationId, sub: ownerId, jti: id, iat, exp: iat + 60 }) } : {}
  const at = await h.mf.ready
  const navigate = (path, origin, fields, cookie) => new Promise((resolve, reject) => {
    const body = new URLSearchParams({ ...fields, ...statement }).toString()
    const sent = request({ host: at.hostname, port: at.port, path, method: 'POST', rejectUnauthorized: false, headers: { host: new URL(h.origin).host, origin, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body), ...(cookie ? { cookie } : {}) } },
      response => { response.resume(); response.on('end', () => resolve({ status: response.statusCode, cookie: (response.headers['set-cookie'] ?? []).map(value => value.split(';')[0]).join('; ') })) })
    sent.on('error', reject); sent.end(body)
  })
  const page = await navigate('/auth/business-open', signer.issuer, { token })
  assert.equal(page.status, 200)
  const opened = await navigate('/auth/owner-signin', h.origin, { businessOpen: id }, page.cookie)
  assert.equal(opened.status, 303)
  return opened.cookie
}
