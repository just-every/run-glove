import { sha256 } from '../modules/import-kit/src/d1/index'
import { allow } from './access'
import { event, fail, newId, type Row } from './model'
import type { Handler } from './commands/types'

export const customerHubHash = (token: string) => sha256(`glove-customer-hub:${token}`)
export const hubCustomerAvailable = (customer: Row) => !customer.erasedAt && !customer.mergedInto && !customer.archived

export const customerHubLinks: Handler = async (c, type, p, db) => {
  if (type !== 'customer.hubLink' && type !== 'customer.hubLinkRevoke') return undefined
  allow(c.actor, type)
  const keys = type === 'customer.hubLink' ? ['customerId'] : ['customerId', 'linkId']
  if (Object.keys(p).length !== keys.length || keys.some(key => typeof p[key] !== 'string' || !p[key])) fail('INPUT', 'Choose the customer and, for revocation, the current hub link.', null, 400)
  const customer = c.s.customers.find(row => row.id === p.customerId && hubCustomerAvailable(row))
    ?? fail('NOT_FOUND', 'Customer hub unavailable.', null, 404)
  const active = await db.prepare('SELECT id FROM glove_customer_hub_secrets WHERE customer_id=?').bind(customer.id).first<{ id: string }>()
  if (type === 'customer.hubLinkRevoke') {
    const link = (active?.id === p.linkId ? active : null)
      ?? fail('LINK_CHANGED', 'The customer hub link changed. Check the current link and try again.', null, 409)
    c.sql.push({ sql: 'DELETE FROM glove_customer_hub_secrets WHERE customer_id=? AND id=?', params: [customer.id, link.id] })
    event(c, { jobId: null, subjectKind: 'customer', subjectId: customer.id, kind: 'hub.linkRevoked', summary: 'Owner revoked the customer hub link', data: { customerId: customer.id, linkId: link.id } })
    return { customerId: customer.id, id: link.id }
  }
  const token = 'glh_' + btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const id = newId(), expiresAt = new Date(Date.parse(c.now) + 7 * 86_400_000).toISOString()
  c.sql.push({
    sql: 'INSERT INTO glove_customer_hub_secrets(customer_id,id,hash,issuer_id,expires_at) VALUES(?,?,?,?,?) ON CONFLICT(customer_id) DO UPDATE SET id=excluded.id,hash=excluded.hash,issuer_id=excluded.issuer_id,expires_at=excluded.expires_at',
    params: [customer.id, id, customerHubHash(token), c.actor.id, expiresAt],
  })
  c.reveal = { token }
  event(c, { jobId: null, subjectKind: 'customer', subjectId: customer.id, kind: 'hub.linkIssued', summary: 'Owner created a customer hub link for private sharing', data: { customerId: customer.id, linkId: id, expiresAt, replacedLinkId: active?.id ?? null } })
  return { customerId: customer.id, id, expiresAt }
}
