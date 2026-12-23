import { allow } from '../access'
import { sha256 } from '../../modules/import-kit/src/d1/index'
import { business, event, fail, newId, oneOf, type Context } from '../model'
import { finished, type Delivery } from '../review-link'
import { instant } from '../time'
import { link, newSecret, toolAddress } from '../tool-links'
import { websitePath } from '../website-link'
import type { Handler } from './types'

// BOOK-018, COMM-029: the owner connects the company's website and its review
// tool. The website's signing secret is made here, shown once in this response
// and stored sealed; connecting again makes a new one and the earlier one stops
// working at once. The review tool's address and secret come from that tool.

const save = `INSERT INTO glove_tool_links(tool,connection,address,secret,since,connected_at,set_by) VALUES(?,?,?,?,?,?,?) ON CONFLICT(tool) DO UPDATE SET
  since=CASE WHEN address=excluded.address THEN since ELSE excluded.since END,connected_at=CASE WHEN address=excluded.address THEN connected_at ELSE excluded.connected_at END,
  connection=excluded.connection,address=excluded.address,secret=excluded.secret,set_by=excluded.set_by`
// An event that never left is dropped with its connection; one that may have arrived stays on record.
const drop = "DELETE FROM glove_tool_deliveries WHERE copy='none' AND state!='delivered' AND connection!=?"

export const tools: Handler = async (c, type, p, db) => {
  if (!['tool.connect', 'tool.sendEarlier', 'tool.send'].includes(type)) return undefined
  allow(c.actor, type)
  if (type === 'tool.sendEarlier') return sendEarlier(c, p, db)
  if (type === 'tool.send') return send(c, p, db)
  const tool = oneOf(p.tool, ['website', 'reviews'] as const, 'tool'), b = business(c.s)
  if (p.disconnect === true) {
    c.sql.push({ sql: 'DELETE FROM glove_tool_links WHERE tool=?', params: [tool] })
    if (tool === 'reviews') c.sql.push({ sql: drop, params: [''] })
    event(c, { jobId: null, subjectKind: 'business', subjectId: b.id, kind: 'tool.disconnected', summary: tool === 'website' ? `${c.actor.name} disconnected the website; its requests are no longer accepted` : `${c.actor.name} disconnected the review tool; finished jobs are no longer sent to it`, data: { tool } })
    return { tool, connected: false }
  }
  const seal = c.seal ?? fail('TOOL', 'Connect a tool from this installation.')
  if (tool === 'reviews') {
    const address = toolAddress(p.address, c.origin!) ?? fail('INPUT', 'Enter the public HTTPS address your review tool gives you, on another host, without a sign-in, port or # part.', { field: 'address' }, 400)
    const given = typeof p.secret === 'string' ? p.secret.trim() : ''
    if (!/^[\x21-\x7e]{8,500}$/.test(given)) fail('INPUT', 'Paste the signing secret from your review tool (8 to 500 characters without spaces).', { field: 'secret' }, 400)
    // The same address is the same receiver, also after a break, so nothing it already has is sent as new.
    const connection = sha256(address), current = await link(db, 'reviews'), receiver = new URL(address).hostname
    c.sql.push({ sql: save, params: [tool, connection, address, await seal(given), c.now, c.now, c.actor.name] }, { sql: drop, params: [connection] },
      // A corrected secret also releases what this same address had refused.
      { sql: "UPDATE glove_tool_deliveries SET state='waiting',attempts=0,next_at=0,cause=NULL,http_status=NULL WHERE connection=? AND state IN ('failed','retrying')", params: [connection] })
    event(c, { jobId: null, subjectKind: 'business', subjectId: b.id, kind: 'tool.connected', summary: `${c.actor.name} connected the review tool at ${receiver}; finished jobs are sent to it`, data: { tool } })
    return { tool, connected: true, receiver, since: current?.connection === connection ? current.since : c.now }
  }
  const secret = newSecret()
  c.sql.push({ sql: save, params: [tool, newId(), null, await seal(secret), c.now, c.now, c.actor.name] })
  event(c, { jobId: null, subjectKind: 'business', subjectId: b.id, kind: 'tool.connected', summary: `${c.actor.name} connected the website; its signed requests land as customers and requests`, data: { tool } })
  c.reveal = { secret }
  return { tool, connected: true, address: `${c.origin}${websitePath}` }
}

/** The owner asks for jobs finished before the connection. */
async function sendEarlier(c: Context, p: any, db: D1Database) {
  const b = business(c.s), tool = await link(db, 'reviews') ?? fail('NOT_CONNECTED', 'Connect the review tool first, under Manage → Team → Connected tools.')
  const since = instant(p.since, '00:00', b.timezone, 'since')
  if (since >= tool.since) fail('INPUT', 'Choose an earlier day. Glove already sends every job finished since then.', { field: 'since' }, 400)
  const jobs = finished(c.s).filter(f => f.at >= since && f.at < tool.since).length
  c.sql.push({ sql: "UPDATE glove_tool_links SET since=? WHERE tool='reviews' AND connection=? AND since>?", params: [since, tool.connection, since] })
  event(c, { jobId: null, subjectKind: 'business', subjectId: b.id, kind: 'tool.earlierRequested', summary: `${c.actor.name} asked to send ${jobs} earlier finished job${jobs === 1 ? '' : 's'} to the review tool`, data: { since, jobs } })
  return { since, jobs }
}

/** One event again, now. The attempt follows this command's commit, and the answer carries what came back. */
async function send(c: Context, p: any, db: D1Database) {
  const tool = await link(db, 'reviews') ?? fail('NOT_CONNECTED', 'No review tool is connected. Ask the owner to connect one under Manage → Team → Connected tools.')
  const row = typeof p.eventId === 'string' ? await db.prepare('SELECT * FROM glove_tool_deliveries WHERE event_id=?').bind(p.eventId).first<Delivery>() : null
  // Branch limits: only an event about a customer this person can see.
  if (!row || !c.s.customers.some(x => x.id === row.customer_id)) return fail('NOT_FOUND', 'No such event for you. GET /api/glove/tools lists them.', null, 404)
  if (row.state === 'delivered') fail('DELIVERED', 'The review tool already took this event.')
  if (row.connection !== tool.connection) fail('NOT_CONNECTED', 'This event was for a review tool that is no longer connected.')
  c.sql.push({ sql: "UPDATE glove_tool_deliveries SET state='waiting',attempts=0,next_at=0,cause=NULL,http_status=NULL WHERE event_id=? AND state!='delivered'", params: [row.event_id] })
  event(c, { jobId: row.job_id, subjectKind: 'customer', subjectId: row.customer_id, kind: 'tool.sent', summary: `${c.actor.name} sent ${row.type === 'job.finished' ? 'a finished job' : 'a customer change'} to the review tool again`, data: { eventId: row.event_id } })
  return { eventId: row.event_id }
}
