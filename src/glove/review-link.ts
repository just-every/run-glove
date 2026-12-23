import type { Bindings } from '../auth.server'
import { invoiceBalance } from './balances'
import { isAddress } from './mail'
import { groupBy, newId, noName, type Row, type State } from './model'
import { billsVisit } from './recurring-billing'
import { load } from './storage'
import { link, secretOf, signedPost, type Link } from './tool-links'

// COMM-029: a finished job reaches the company's review tool by itself, once
// per job and once per visit of a repeating series. When a problem opens or
// closes, a person says not to be contacted, or a finish is undone, the review
// tool is told that too. Nothing finished before the owner connected is sent
// unless the owner asks. No price, note, access detail or photo is in any event.

const minute = 60_000, day = 86_400_000
/** Minutes to wait at least after each unsuccessful attempt; the scheduled round runs every 15 minutes. About three days in all. */
const waits = [1, 10, 15, 30, 60, 180, 360, 720, 1440, 1440]
const known = <T extends Record<string, unknown>>(values: T) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ''))

export type Delivery = {
  seq: number; event_id: string; connection: string; receiver: string; type: 'job.finished' | 'customer.changed'; unit: string | null; job_id: string | null; customer_id: string
  open_problem: number; do_not_contact: number; undone: number; occurred_at: string; state: 'waiting' | 'retrying' | 'delivered' | 'failed'; attempts: number; next_at: number
  sending_until: number | null; body: string | null; cause: string | null; http_status: number | null; attempted_at: number | null; delivered_at: number | null; copy: 'none' | 'possible' | 'held'
}

/** The living customer behind an id, after any merges, with every identity merged into them. */
function identities(s: State, id: string): Row[] {
  let live = s.customers.find(c => c.id === id)
  for (let hops = 0; live?.mergedInto && hops < 50; hops++) live = s.customers.find(c => c.id === live!.mergedInto)
  if (!live) return []
  const group = [live]
  for (const member of group) for (const c of s.customers) if (c.mergedInto === member.id && !group.includes(c)) group.push(c)
  return group
}

const closed = ['completed', 'invoiced', 'cancelled']
/** What is wrong for this customer now, from the records: a noted problem, a disputed invoice, or a callback still to be done. */
export function openProblems(s: State, customerId: string): { kind: string; jobId: string | null }[] {
  const ids = new Set(identities(s, customerId).map(c => c.id)), theirs = (r: Row) => ids.has(r.customerId) && !r.erasedAt
  return [
    ...s.customers.filter(c => ids.has(c.id)).flatMap(c => (c.problems ?? []).filter((p: Row) => !p.closedAt).map((p: Row) => ({ kind: p.kind, jobId: p.jobId ?? null }))),
    ...s.invoices.filter(i => theirs(i) && i.dispute?.active).map(i => ({ kind: 'dispute', jobId: i.jobId ?? null })),
    ...s.jobs.filter(j => theirs(j) && j.callback && !j.series && !closed.includes(j.status)).map(j => ({ kind: 'redo', jobId: j.id })),
  ]
}
/** The person said so somewhere: a tag, a marketing opt-out, a STOP text, or the stop link in a review email. */
export const doNotContact = (s: State, customerId: string) => identities(s, customerId).some(c =>
  c.doNotContact === true || c.marketingOptOut === true || c.smsOptOut?.blocked === true || (c.tags ?? []).some((t: string) => t.toLowerCase() === 'do not contact')
  || c.automaticEmail?.reviews?.enabled === false && !!c.automaticEmail.reviews.at)

type Finish = { unit: string; job: Row; visit: Row | null; at: string }
/** Every finished piece of work: a job, or each completed visit of a repeating series. An assessment is not a finished job. */
export function finished(s: State): Finish[] {
  const erased = new Set(s.customers.filter(c => c.erasedAt).map(c => c.id))
  return s.jobs.filter(j => !j.erasedAt && j.kind !== 'assessment' && !erased.has(j.customerId)).flatMap((job): Finish[] => {
    if (job.series) return s.visits.filter(v => v.jobId === job.id && v.status === 'completed' && v.completion?.receivedAt).map(visit => ({ unit: visit.id, job, visit, at: visit.completion.receivedAt }))
    return ['completed', 'invoiced'].includes(job.status) && job.completedAt ? [{ unit: job.id, job, visit: null, at: job.completedAt }] : []
  })
}

const auStates = 'NSW|VIC|QLD|SA|WA|TAS|ACT|NT'
const usStates = 'AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY'
const streetWord = /\S\s+(st|street|rd|road|ave|avenue|dr|drive|ln|lane|hwy|highway|pde|parade|ct|court|pl|place|tce|terrace|blvd|boulevard|way|cres|crescent|cct|circuit)\b|\b(unit|level|floor|suite|shop|building|tower)\b/i
/** The suburb or town, only where the address says it unmistakably; '' otherwise. */
export function placeOf(address: unknown, currency = 'USD') {
  const text = String(address ?? '').replace(/\s+/g, ' ').replace(/,?\s*(australia|new zealand|united states|usa)\W*$/i, '').trim()
  const tail = currency === 'AUD' ? `,? (?:${auStates})(?: \\d{4})?` : currency === 'NZD' ? ' \\d{4}' : `,? (?:${usStates})(?: \\d{5}(?:-\\d{4})?)?`
  const place = new RegExp(`,\\s*([\\p{L}][\\p{L}'’. -]{1,58})${tail}$`, 'u').exec(text)?.[1].trim() ?? ''
  return streetWord.test(place) ? '' : place
}

/** none, open or paid, from the bills that carry this job or this visit. */
function invoiceOf(s: State, { job, visit }: Finish) {
  const own = s.invoices.filter(i => i.jobId === job.id && !i.erasedAt && (!visit || billsVisit(job, visit, i)))
  const due = own.map(i => invoiceBalance(s, i)).filter((n): n is number => n !== null)
  return !due.length ? 'none' : due.some(n => n > 0) ? 'open' : 'paid'
}

function finishedEvent(s: State, f: Finish, eventId: string, flags: Flags) {
  const customer = s.customers.find(c => c.id === f.job.customerId), site = s.sites.find(x => x.id === f.job.siteId)
  // Only names from the business's own price book: a job title or a typed line can hold anything.
  const names = [...new Set((f.job.lines ?? []).map((l: Row) => s.services.find(x => x.id === l.serviceId)).filter((x: Row | undefined) => x && ['service', 'task'].includes(x.kind ?? 'service')).map((x: Row) => x.name as string))]
  const service = names.slice(0, 3).join(', ').slice(0, 200)
  return JSON.stringify({ eventId, type: 'job.finished', subject: service || 'Finished job', occurredAt: f.at, ...(isAddress(customer?.email) ? { email: customer!.email } : {}),
    data: { ...known({ job: f.unit, customer: f.job.customerId, name: customer?.name === noName ? '' : customer?.name, phone: customer?.phone, service, place: site?.erasedAt ? '' : placeOf(site?.address, s.business[0]?.currency), invoice: invoiceOf(s, f) }), openProblem: flags.openProblem, doNotContact: flags.doNotContact } })
}
type Flags = { openProblem: boolean; doNotContact: boolean }
const flagsOf = (s: State, customerId: string): Flags => ({ openProblem: openProblems(s, customerId).length > 0, doNotContact: doNotContact(s, customerId) })
const told = (row: Delivery): Flags => ({ openProblem: !!row.open_problem, doNotContact: !!row.do_not_contact })
const same = (a: Flags, b: Flags) => a.openProblem === b.openProblem && a.doNotContact === b.doNotContact

/** What the receiver knows, or will know once everything on its way arrives. */
function lastWord(rows: Delivery[]) {
  const delivered = rows.filter(r => r.state === 'delivered').sort((a, b) => a.delivered_at! - b.delivered_at! || a.seq - b.seq).at(-1)
  const coming = rows.filter(r => r.seq > (delivered?.seq ?? 0) && r.state !== 'delivered' && (r.state !== 'failed' || r.type === 'customer.changed')).at(-1)
  return coming ?? delivered ?? rows.at(-1)!
}

const insert = (db: D1Database, tool: Link, row: { eventId: string; type: Delivery['type']; unit: string | null; job: string | null; customer: string; flags: Flags; undone?: boolean; at: string; body: string }) =>
  db.prepare('INSERT INTO glove_tool_deliveries(event_id,connection,receiver,type,unit,job_id,customer_id,open_problem,do_not_contact,undone,occurred_at,body) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(row.eventId, tool.connection, new URL(tool.address!).hostname, row.type, row.unit, row.job, row.customer, +row.flags.openProblem, +row.flags.doNotContact, +!!row.undone, row.at, row.body)

/** Compare the records with what was already queued and queue what is new. One atomic batch over one snapshot, so concurrent passes queue nothing twice. */
async function queue(db: D1Database, tool: Link) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const rows = (await db.prepare('SELECT * FROM glove_tool_deliveries WHERE connection=? ORDER BY seq').bind(tool.connection).all<Delivery>()).results
    const edge = await db.prepare('SELECT COALESCE(MAX(seq),0) AS last,COUNT(*) AS n FROM glove_tool_deliveries').first<{ last: number; n: number }>()
    const s = await load(db), now = new Date().toISOString(), writes: D1PreparedStatement[] = []
    const done = finished(s).sort((a, b) => a.at.localeCompare(b.at)), current = new Map(done.map(f => [`${f.unit} ${f.at}`, f])), before = new Set(rows.filter(r => r.type === 'job.finished').map(r => `${r.unit} ${r.occurred_at}`))

    // A finish that no longer stands: withdrawn if it never left, otherwise the receiver is told.
    const undone: Delivery[] = []
    for (const row of rows) if (row.type === 'job.finished' && !row.undone && !current.has(`${row.unit} ${row.occurred_at}`)) {
      if (row.copy === 'none') writes.push(db.prepare("DELETE FROM glove_tool_deliveries WHERE event_id=? AND copy='none' AND state!='delivered'").bind(row.event_id))
      else { undone.push(row); writes.push(db.prepare('UPDATE glove_tool_deliveries SET undone=1 WHERE event_id=?').bind(row.event_id)) }
    }
    const changed = (customer: string, flags: Flags, row?: Delivery) => {
      const eventId = newId(), units = new Map(rows.filter(r => r.type === 'job.finished' && r.customer_id === customer).map(r => [r.job_id, r.unit]))
      // Name the job where one the receiver knows is the reason.
      const about = row ? row.unit : openProblems(s, customer).map(p => units.get(p.jobId)).find(Boolean)
      writes.push(insert(db, tool, { eventId, type: 'customer.changed', unit: about ?? null, job: row ? row.job_id : [...units].find(([, unit]) => unit === about && about)?.[0] ?? null, customer, flags, undone: !!row, at: now,
        body: JSON.stringify({ eventId, type: 'customer.changed', subject: row ? 'Finished job undone' : 'Customer changed', occurredAt: now, data: { customer, openProblem: flags.openProblem, doNotContact: flags.doNotContact, ...known({ job: about }), undone: !!row } }) }))
    }
    const customers = groupBy(rows.filter(r => !(r.copy === 'none' && r.type === 'job.finished' && !current.has(`${r.unit} ${r.occurred_at}`))), r => r.customer_id)
    for (const [customer, theirs] of customers) {
      const last = told(lastWord(theirs)), flags = identities(s, customer).length ? flagsOf(s, customer) : last, reversed = undone.filter(r => r.customer_id === customer)
      for (const row of reversed) changed(customer, flags, row)
      if (!reversed.length && !same(last, flags)) changed(customer, flags)
    }
    for (const f of done) if (f.at >= tool.since && !before.has(`${f.unit} ${f.at}`)) {
      const eventId = newId(), flags = flagsOf(s, f.job.customerId)
      writes.push(insert(db, tool, { eventId, type: 'job.finished', unit: f.unit, job: f.job.id, customer: f.job.customerId, flags, at: f.at, body: finishedEvent(s, f, eventId, flags) }))
    }
    if (!writes.length) return
    try {
      await db.batch([
        db.prepare(`INSERT INTO glove_guard(id,ok) VALUES(?,CASE WHEN (SELECT version FROM glove_meta WHERE id=1)=? AND EXISTS(SELECT 1 FROM glove_tool_links WHERE tool='reviews' AND connection=? AND since=?)
          AND (SELECT COALESCE(MAX(seq),0) FROM glove_tool_deliveries)=? AND (SELECT COUNT(*) FROM glove_tool_deliveries)=? THEN 1 ELSE 0 END)`).bind(crypto.randomUUID(), s.version, tool.connection, tool.since, edge!.last, edge!.n),
        ...writes, db.prepare('DELETE FROM glove_guard'),
      ])
      return
    } catch (error) { if (!/constraint/i.test(String(error))) throw error /* The records or the queue moved on; look again. */ }
  }
}

const passing = (status: number) => status >= 500 || [408, 425, 429].includes(status)
/** Claim one event, send its saved bytes signed afresh and record what came back. Null when nothing could be claimed. */
async function attempt(env: Bindings, tool: Link, secret: string | null, eventId: string): Promise<Delivery['state'] | null> {
  const db = env.DB, now = Date.now(), until = now + minute
  const before = await db.prepare('SELECT copy FROM glove_tool_deliveries WHERE event_id=?').bind(eventId).first<{ copy: Delivery['copy'] }>()
  const claim = await db.prepare(`UPDATE glove_tool_deliveries SET sending_until=?1,attempted_at=?2,attempts=attempts+1,copy=CASE copy WHEN 'none' THEN 'possible' ELSE copy END
    WHERE event_id=?3 AND connection=?4 AND state IN ('waiting','retrying') AND next_at<=?2 AND (sending_until IS NULL OR sending_until<=?2)
    AND EXISTS(SELECT 1 FROM glove_tool_links WHERE tool='reviews' AND connection=?4) RETURNING body,attempts`).bind(until, now, eventId, tool.connection).first<{ body: string; attempts: number }>()
  if (!claim || !before) return null
  const answer = await signedPost(secret, tool.address!, claim.body), status = 'status' in answer ? answer.status : null
  const cause = 'cause' in answer ? answer.cause : status! >= 200 && status! < 300 ? null : 'http'
  let state: Delivery['state'] = 'delivered', next = 0
  if (cause) {
    const wait = waits[claim.attempts - 1]
    state = (cause === 'http' ? passing(status!) : cause !== 'private' && cause !== 'secret') && wait ? 'retrying' : 'failed'
    const asked = 'retryAfter' in answer ? answer.retryAfter : 0
    next = Date.now() + Math.max((wait ?? 0) * minute, asked > 0 ? Math.min(asked * 1000, day) : 0)
  }
  // A clear refusal leaves only what earlier attempts may have left there.
  const refused = cause === 'private' || cause === 'secret' || cause === 'unresolved' || cause === 'http' && !passing(status!) && status !== 409
  await db.prepare(`UPDATE glove_tool_deliveries SET state=?1,cause=?2,http_status=?3,next_at=?4,copy=?5,sending_until=NULL,delivered_at=CASE WHEN ?1='delivered' THEN ?6 END,body=CASE WHEN ?1='delivered' THEN NULL ELSE body END
    WHERE event_id=?7 AND sending_until=?8 AND attempts=?9`).bind(state, cause, status, next, state === 'delivered' ? 'held' : refused ? before.copy : before.copy === 'none' ? 'possible' : before.copy, Date.now(), eventId, until, claim.attempts).run()
  return state
}

/** Erasure removes a customer's events with the records. A version without this table cannot, so what it erased is removed here before anything is queued or sent. */
const dropErased = (db: D1Database) => db.prepare("DELETE FROM glove_tool_deliveries WHERE customer_id IN (SELECT id FROM glove_records WHERE kind='customers' AND json_extract(data,'$.erasedAt') IS NOT NULL)").run()

/** Queue what happened since the last pass and send what is due, in order for each customer. */
export async function runReviewTool(env: Bindings) {
  const db = env.DB
  await dropErased(db)
  const tool = await link(db, 'reviews')
  if (!tool) return
  await queue(db, tool)
  const secret = await secretOf(env, tool)
  for (let sent = 0; sent < 30;) {
    const now = Date.now()
    const due = (await db.prepare(`SELECT event_id FROM glove_tool_deliveries d WHERE connection=?1 AND state IN ('waiting','retrying') AND next_at<=?2 AND (sending_until IS NULL OR sending_until<=?2)
      AND NOT EXISTS(SELECT 1 FROM glove_tool_deliveries e WHERE e.connection=d.connection AND e.customer_id=d.customer_id AND e.seq<d.seq AND e.state IN ('waiting','retrying'))
      ORDER BY seq LIMIT 5`).bind(tool.connection, now).all<{ event_id: string }>()).results
    if (!due.length) return
    const states = await Promise.all(due.map(row => attempt(env, tool, secret, row.event_id)))
    // Nothing got through: leave the rest for the next round.
    if (states.every(state => state !== 'delivered')) return
    sent += due.length
  }
}

/** One event sent again now, for the person or agent who asked. */
export async function sendReview(env: Bindings, eventId: string) {
  await dropErased(env.DB)
  const tool = await link(env.DB, 'reviews')
  if (tool) await attempt(env, tool, await secretOf(env, tool), eventId)
  const row = await env.DB.prepare('SELECT * FROM glove_tool_deliveries WHERE event_id=?').bind(eventId).first<Delivery>()
  return row ? deliveryView(row, tool?.connection ?? null) : null
}

const where = 'under Manage → Team → Connected tools'
function explain(row: Delivery): { reason: string; next: string } {
  const { cause, http_status: status } = row, again = 'Send it again once that is done (tool.send). The same event never counts twice.'
  const over = row.state === 'failed' && row.attempts > waits.length ? ` Glove stopped after ${row.attempts} attempts.` : ''
  const wait = over ? `Check that the review tool is running. ${again}` : 'Nothing yet. Glove tries again by itself with the same event, which never counts twice.'
  if (cause === 'timeout') return { reason: `The review tool did not answer within 10 seconds. It may already have this event.${over}`, next: wait }
  if (cause === 'unreachable') return { reason: `The review tool could not be reached.${over}`, next: wait }
  if (cause === 'unresolved') return { reason: `The host name of the review tool could not be found, so nothing was sent.${over}`, next: over ? `The owner checks the address ${where}. ${again}` : wait }
  if (cause === 'private') return { reason: 'The address does not lead to a public internet host, so nothing was sent.', next: `The owner corrects the address ${where}.` }
  if (cause === 'secret') return { reason: 'Glove can no longer open the stored signing secret, so nothing was sent.', next: `The owner enters the secret again ${where}. Saving it sends refused events again.` }
  const reason = `The review tool answered HTTP ${status}`
  if (passing(status!)) return { reason: `${reason}.${over}`, next: wait }
  if (status === 401 || status === 403) return { reason: `${reason}: it refused the signature or the connection is switched off there.`, next: `The owner checks that it is on in the review tool, copies its current signing secret and saves it ${where}. Saving it sends refused events again.` }
  if (status === 409) return { reason: `${reason}: it already holds this event with other content.`, next: 'Look the job up in the review tool. Do not enter it a second time.' }
  if (status! >= 300 && status! < 400) return { reason: `${reason}: the address redirects, and Glove follows no redirects.`, next: `The owner enters the final address ${where}.` }
  if (status === 404 || status === 410) return { reason: `${reason}: nothing receives finished jobs at this address.`, next: `The owner corrects the address ${where}.` }
  return { reason: `${reason}: it did not accept this event.`, next: `Enter it in the review tool by hand, or have the tool corrected. ${again}` }
}
/** What people and agents read about one event. */
export function deliveryView(row: Delivery, connection: string | null) {
  const iso = (at: number | null) => at ? new Date(at).toISOString() : undefined
  const about = { eventId: row.event_id, type: row.type, ...known({ jobId: row.job_id, visitId: row.type === 'job.finished' && row.unit !== row.job_id ? row.unit : null }), customerId: row.customer_id, occurredAt: row.occurred_at, openProblem: !!row.open_problem, doNotContact: !!row.do_not_contact, ...(row.undone ? { undone: true } : {}), attempts: row.attempts, copy: row.copy }
  if (row.state === 'delivered') return { ...about, state: row.state, at: iso(row.delivered_at) }
  if (row.connection !== connection) return { ...about, state: 'failed' as const, ...known({ at: iso(row.attempted_at) }), reason: 'The review tool was changed or disconnected before it accepted this event.', next: `The owner can send earlier jobs to the connected tool ${where}.` }
  if (!row.cause) return { ...about, state: row.state, ...known({ at: iso(row.attempted_at) }), next: 'Nothing. Glove sends it by itself, at the latest on its next 15-minute round.' }
  return { ...about, state: row.state, ...known({ at: iso(row.attempted_at), notBefore: row.state === 'retrying' ? iso(row.next_at) : null }), ...explain(row) }
}
