import test from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { build } from 'esbuild'
import { installation } from './harness.mjs'
import { accessToken, policyEnvelope } from '../../src/modules/agent-door/conformance/crypto.mjs'

const { outputFiles: [module] } = await build({
  entryPoints: ['src/glove/agent-door/index.ts'],
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const { gloveAgentDoor } = await import(`data:text/javascript;base64,${Buffer.from(module.contents).toString('base64')}`)

test('the Agent Door challenges a Business before its policy binds the installation', async t => {
  const h = await installation()
  t.after(() => h.close())
  const person = { sub: 'fixture-owner', email: 'owner@example.test' }
  await h.db.prepare('INSERT INTO bs_settings(singleton,owner_id) VALUES (1,?)').bind(person.sub).run()
  const keys = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const { publicKey, privateKey } = keys
  const signer = { privateKey, kid: 'fixture-signer', issuer: 'https://business.example.test', installationId: 'fixture-installation' }
  const door = await gloveAgentDoor({
    DB: h.db, AUTH_ORIGIN: h.origin, RER_OWNER_CLAIM_ISSUER: signer.issuer,
    RER_OWNER_CLAIM_INSTALLATION_ID: signer.installationId,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [signer.kid]: await webcrypto.subtle.exportKey('jwk', publicKey) }),
  })
  const context = { signer, person, origin: h.origin, business: 'fixture-business', agentId: 'fixture-agent',
    consent: 'fixture-consent', surface: { tools: [] }, revision: 0, seq: 0 }
  const list = async business => door.handle(new Request(h.origin + '/mcp', {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken(context, { business })}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  }))
  const unbound = await list(context.business)
  assert.equal(unbound.status, 401)
  assert.match(unbound.headers.get('www-authenticate'), /resource_metadata=/)

  const { policy } = await policyEnvelope(context, null)
  const bound = await door.handle(new Request(h.origin + '/api/rer/agent-policy', { method: 'POST', body: JSON.stringify({ policy }) }))
  assert.equal(bound.status, 200)
  assert.equal((await list('another-business')).status, 401)
  const allowed = await list(context.business)
  assert.equal(allowed.status, 200)
  assert.deepEqual((await allowed.json()).result.tools, [])
})
