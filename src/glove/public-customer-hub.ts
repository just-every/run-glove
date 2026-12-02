import branding from '../branding.json'
import { roleSql } from './access'
import { customerHubHash, hubCustomerAvailable } from './customer-hub-links'
import { customerHubProjection } from './customer-hub'
import { newId } from './model'
import { load } from './storage'

const headers = { 'cache-control': 'no-store, private', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex, nofollow', vary: 'Authorization' }
const unavailable = () => Response.json({ error: { code: 'HUB_LINK', message: 'This customer hub link is unavailable. Ask the business for a new link.' } }, { status: 404, headers })

export async function publicCustomerHub(request: Request, url: URL, db: D1Database): Promise<Response | null> {
  if (url.pathname !== '/api/glove/public/customer-hub') return null
  if (request.method !== 'GET') return new Response(null, { status: 405, headers: { ...headers, allow: 'GET' } })
  const token = /^Bearer (glh_[A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token || url.search) return unavailable()
  const hash = customerHubHash(token)
  for (let attempt = 0; attempt < 6; attempt++) {
    const now = new Date().toISOString()
    const link = await db.prepare('SELECT customer_id AS customerId,expires_at AS expiresAt FROM glove_customer_hub_secrets WHERE hash=? AND expires_at>?')
      .bind(hash, now).first<{ customerId: string; expiresAt: string }>()
    if (!link) return unavailable()
    const s = await load(db)
    const customer = s.customers.find(row => row.id === link.customerId && hubCustomerAvailable(row))
    if (!customer) return unavailable()
    const hub = customerHubProjection(s, customer, now)
    const at = new Date().toISOString(), eventId = newId()
    // The audit insert is also the final authorization check for this snapshot.
    // A revoked link, changed issuer or concurrent record edit cannot pass it.
    const audited = await db.prepare(`
      INSERT INTO glove_events(id,sequence,at,actor_id,actor_name,actor_role,command_id,job_id,subject_kind,subject_id,kind,summary,data)
      SELECT ?,(SELECT COALESCE(MAX(sequence),0)+1 FROM glove_events),?,'hub:'||link.id,'Customer hub link holder','customer',?,NULL,
        'customer',link.customer_id,'hub.opened','Link holder opened the customer hub',json_object('linkId',link.id)
      FROM glove_customer_hub_secrets link
      WHERE link.hash=? AND link.expires_at>? AND (SELECT version FROM glove_meta WHERE id=1)=?
        AND EXISTS(SELECT 1 FROM oa_operators WHERE id=link.issuer_id AND status='active')
        AND ${roleSql('link.issuer_id')}='owner'
        AND NOT EXISTS(SELECT 1 FROM glove_records WHERE kind='branchAccess' AND id=link.issuer_id AND json_extract(data,'$.limited') IS NOT 0)
    `).bind(eventId, at, eventId, hash, at, s.version).run()
    if (audited.meta.changes === 1) return Response.json({ business: s.business[0]?.name ?? branding.name, expiresInMs: Date.parse(link.expiresAt) - Date.parse(at), ...hub }, { headers })
    const meta = await db.prepare('SELECT version FROM glove_meta WHERE id=1').first<{ version: number }>()
    if (meta?.version === s.version) return unavailable()
  }
  return Response.json({ error: { code: 'BUSY', message: 'The hub is busy. Reopen your link to try again.' } }, { status: 503, headers })
}
