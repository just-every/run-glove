import type { Bindings } from '../auth.server'
import { sha256 } from '../modules/import-kit/src/d1/index'
import { recordBranch } from './branch-access'
import { quotes } from './commands/quotes'
import { setup, siteFields } from './commands/setup'
import { postcode } from './currency'
import { address as addressKey } from './duplicates'
import { reject } from './leads'
import { isAddress } from './mail'
import { bump, event, fail, newId, noName, Problem, put, type Actor, type Context, type Row, type State } from './model'
import { runRules } from './rules'
import { commit, load } from './storage'
import { boundedBody, link, secretOf, signedBy } from './tool-links'

// BOOK-018: a form sent on the company's website becomes one request with its
// customer. The website signs each event; the same eventId with the same body
// is one request however often it arrives. A customer already here is joined
// only on the same email or phone, never on a name, and nothing about them is
// overwritten. Whatever the form left out is listed as missing with what to
// ask; it is never guessed and never refuses the request. Nobody is written to.

export const websitePath = '/api/glove/leads/website'
const outcomesPath = `${websitePath}/outcomes`
const commandOf = (eventId: string) => `website-${sha256(eventId).slice(0, 40)}`
const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' } })

type Meaning = 'name' | 'phone' | 'email' | 'address' | 'suburb' | 'state' | 'zip' | 'when'
/** Field names and labels that can mean only one thing. Any other field stays readable text. */
const words: Record<Meaning, string> = {
  name: 'name yourname fullname yourfullname contactname',
  phone: 'phone phonenumber yourphone yourphonenumber telephone telephonenumber mobile mobilenumber mobilephone cellphone contactnumber contactphone',
  email: 'email emailaddress youremail youremailaddress',
  address: 'address streetaddress youraddress siteaddress jobaddress serviceaddress propertyaddress workaddress addressofthejob addressofthework streetaddressofthejob streetaddressofthework',
  suburb: 'suburb city town suburbortown townorsuburb cityortown',
  state: 'state',
  zip: 'postcode postalcode zip zipcode',
  when: 'wanteddate preferreddate preferredday preferreddates preferredtime preferredtimes preferreddateandtime dateneeded datewanted daywanted',
}
const meanings = new Map(Object.entries(words).flatMap(([meaning, list]) => list.split(' ').map(word => [word, meaning as Meaning])))
const meaningOf = (name: string) => meanings.get(name.toLowerCase().replace(/[^a-z0-9]/g, ''))
const known = new Set(['name', 'phone', 'message', 'page', 'revision', 'source', 'medium', 'campaign', 'consent'])

/** The "Label: value" lines a website form writes into its message. An address may run on over the next lines. */
function labelled(message: string) {
  const found: [Meaning, string][] = [], lines = message.split(/\r?\n/)
  const isLabel = (line: string) => /^[^:]{1,120}:(\s|$)/.test(line)
  lines.forEach((line, i) => {
    const parts = /^([^:]{1,120}):\s+(\S.*)$/.exec(line), meaning = parts && meaningOf(parts[1])
    if (!parts || !meaning) return
    const value = [parts[2].trim()]
    if (meaning === 'address') for (const next of lines.slice(i + 1, i + 5)) { if (!next.trim() || isLabel(next)) break; value.push(next.trim()) }
    found.push([meaning, value.map(part => part.replace(/,$/, '')).join(', ')])
  })
  return found
}

/** A house or lot number followed by a street, once a trailing post code and country are set aside; a PO box is not a street. */
const isStreet = (value: string) => !/^\W*p\.?\s*o\.?\s*box\b/i.test(value) && /\d[\w/-]*,?\s+\p{L}{2}/u.test(value.replace(/[\s,]*\b\d{4,5}(-\d{4})?[\s,]*(australia|new zealand|united states|usa|au|nz|us)?\W*$/i, ''))

const countries: Record<string, { code: string; digits: RegExp }> = { USD: { code: '1', digits: /^\d{10}$/ }, AUD: { code: '61', digits: /^\d{9}$/ }, NZD: { code: '64', digits: /^\d{8,10}$/ } }
/** One key for every way of writing the same whole number; '' when it is too short to be certain. */
export function phoneKey(value: unknown, currency = 'USD') {
  const written = String(value ?? '').trim(), { code, digits } = countries[currency] ?? countries.USD
  let number = written.replace(/\D/g, '')
  const international = written.startsWith('+') || number.startsWith('00')
  if (number.startsWith('00')) number = number.slice(2)
  if (international && !number.startsWith(code)) return number.length >= 9 ? `+${number}` : ''
  if (number.startsWith(code) && digits.test(number.slice(code.length).replace(/^0/, ''))) number = number.slice(code.length)
  number = number.replace(/^0/, '')
  return digits.test(number) ? number : ''
}

const line = (value: unknown, max: number) => typeof value === 'string' || typeof value === 'number' ? String(value).replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, max) : ''
const readable = (value: unknown): string => typeof value === 'string' ? value.trim() : Array.isArray(value) ? value.map(readable).filter(Boolean).join(', ') : value && typeof value === 'object' ? Object.entries(value).map(([k, v]) => `${k} ${readable(v)}`).join('; ') : value === null || value === undefined ? '' : String(value)
const spoken = (name: string) => { const text = name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim(); return text.slice(0, 1).toUpperCase() + text.slice(1) }

function submitted(body: any) {
  const bad = (field: string, rule: string) => fail('INPUT', `${field} ${rule}`, { field }, 400)
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('INPUT', 'Send one JSON object.', null, 400)
  if (typeof body.eventId !== 'string' || !/^[^\x00-\x1f\x7f]{1,200}$/.test(body.eventId)) bad('eventId', 'is a stable id of 1 to 200 characters.')
  if (body.type !== 'form.submitted') bad('type', 'is form.submitted at this address.')
  if (typeof body.subject !== 'string' || !body.subject.trim() || body.subject.length > 500) bad('subject', 'is a short line of 1 to 500 characters.')
  const at = typeof body.occurredAt === 'string' && /^\d{4}-\d\d-\d\dT/.test(body.occurredAt) ? Date.parse(body.occurredAt) : NaN
  if (!Number.isFinite(at)) bad('occurredAt', 'is an ISO time.')
  if (at > Date.now() + 300_000) bad('occurredAt', 'is in the future.')
  const data = body.data ?? {}
  if (typeof data !== 'object' || Array.isArray(data)) bad('data', 'is an object.')
  const message = readable(data.message).replace(/\r\n?/g, '\n')
  const others = Object.entries(data).filter(([name]) => !known.has(name)).map(([name, value]) => [name, readable(value)]).filter(([, value]) => value)
  const given: [Meaning | undefined, string][] = [...others.map(([name, value]) => [meaningOf(name), value.replace(/\s*\n\s*/g, ', ')] as [Meaning | undefined, string]), ...labelled(message)]
  /** What the form said, or '' when it said nothing or two different things. */
  const said = (meaning: Meaning, max: number, first: unknown = '') => {
    if (line(first, max)) return line(first, max)
    const values = new Map(given.filter(([m]) => m === meaning).map(([, value]) => [value.toLowerCase(), value]))
    return values.size === 1 ? line([...values.values()][0], max) : ''
  }
  const phone = said('phone', 50, data.phone), email = said('email', 200, body.email)
  let address = said('address', 400)
  for (const part of [said('suburb', 60), said('state', 30)]) if (address && part && !addressKey(address).split(' ').join(' ').includes(addressKey(part))) address += `, ${part}`
  // Everything the form said stays readable, including what was also filed in its own place.
  const extra = others.filter(([, value]) => !message.includes(value)).map(([name, value]) => `${spoken(name)}: ${value}`)
  const text = [message, ...extra].filter(Boolean).join('\n')
  const consent = data.consent && typeof data.consent === 'object' ? { text: readable(data.consent.text).slice(0, 4000), at: line(data.consent.at, 40) } : null
  return {
    eventId: body.eventId as string, subject: line(body.subject, 500), occurredAt: new Date(at).toISOString(), text,
    name: said('name', 200, data.name),
    phone: /^[+()\d .-]{7,50}$/.test(phone) && phone.replace(/\D/g, '').length >= 7 && phone.replace(/\D/g, '').length <= 15 ? phone : '',
    email: isAddress(email.toLowerCase()) ? email.toLowerCase() : '',
    address, zip: said('zip', 20), when: said('when', 200),
    from: Object.fromEntries(['page', 'revision', 'source', 'medium', 'campaign'].map(name => [name, line(data[name], 500)]).filter(([, value]) => value)),
    consent: consent?.text ? consent : null,
  }
}
type Submitted = ReturnType<typeof submitted>

async function land(c: Context, db: D1Database, form: Submitted) {
  const b = c.s.business[0] ?? fail('BUSINESS', 'The owner sets up the business first.')
  const phone = phoneKey(form.phone, b.currency)
  const hits = c.s.customers.filter(r => !r.erasedAt && !r.mergedInto && (phone && phoneKey(r.phone, b.currency) === phone || form.email && String(r.email ?? '').trim().toLowerCase() === form.email))
  // Two people sharing this phone or email leave no certain match: a new customer, with both named for the office to review.
  const existing = hits.length === 1 ? hits[0] : null
  const customer = existing ?? await setup(c, 'customer.save', { name: form.name || noName, phone: form.phone, email: form.email }, db) as Row
  const sites = c.s.sites.filter(r => !r.erasedAt && r.customerId === customer.id), wanted = addressKey(form.address)
  const street = isStreet(form.address), same = street ? sites.filter(r => addressKey(r.address) === wanted || addressKey(r.address).startsWith(`${wanted} `)) : []
  let site: Row | null = same.length === 1 ? same[0] : null
  if (street && !same.length) {
    // As on the request form, the address is not sent to a maps provider here.
    site = put(c.s, 'sites', { id: newId(), version: 1, createdAt: c.now, createdBy: c.actor.id, customerId: customer.id, branchId: customer.branchId ?? sites[0]?.branchId ?? null, ...siteFields({ address: form.address, zip: postcode(b.currency).pattern.test(form.zip) ? form.zip : '' }, b.currency) })
    event(c, { jobId: null, subjectKind: 'site', subjectId: site.id, kind: 'site.saved', summary: 'Website request recorded its service site', data: null })
  }
  const text = form.text || form.subject, whole = text.length <= 4000
  const enquiry = await quotes(c, 'enquiry.create', { customerId: customer.id, ...(site ? { siteId: site.id } : {}), source: 'website', description: whole ? text : `${text.slice(0, 3900)}\n(The rest is under the website details.)` }, db) as Row
  const row = bump(c.s, 'enquiries', c.s.enquiries.find(e => e.id === enquiry.id)!, { website: {
    eventId: form.eventId, occurredAt: form.occurredAt, receivedAt: c.now, joined: existing ? 'existing' : 'new', said: !!form.text,
    contact: { name: form.name, phone: form.phone, email: form.email }, address: form.address, preferredTimes: form.when, ...form.from,
    ...(form.consent ? { consent: form.consent } : {}), ...(whole ? {} : { text }), ...(hits.length > 1 ? { possible: hits.map(r => r.id) } : {}),
  } })
  const missing = missingFrom(c.s, row).map(m => m.field)
  put(c.s, 'notices', { id: newId(), version: 1, createdAt: c.now, to: ['owner', 'office'], enquiryId: row.id, customerId: customer.id, branchId: recordBranch(c.s, site ?? customer), jobId: null, message: `New website request: ${form.subject.slice(0, 200)}${missing.length ? ` (missing: ${missing.join(', ')})` : ''}` })
  event(c, { jobId: null, subjectKind: 'enquiry', subjectId: row.id, kind: 'website.received', summary: `Website request received for ${existing ? 'an existing' : 'a new'} customer; office notified in Glove`, data: { joined: row.website.joined, missing, notification: 'in-app' } })
  return row
}

/** What a website request still lacks, from today's records, with what to ask and how to record the answer. */
export function missingFrom(s: State, e: Row): { field: string; ask: string; then: string }[] {
  if (!e.website || e.erasedAt || !['new', 'contacted', 'quoted'].includes(e.status)) return []
  const customer = s.customers.find(r => r.id === e.customerId), site = s.sites.find(r => r.id === e.siteId), code = postcode(s.business[0]?.currency).name
  if (!customer || customer.erasedAt) return []
  const sites = s.sites.filter(r => r.customerId === customer.id && !r.erasedAt), out = []
  if (!site) out.push({ field: 'street address', ask: `Ask for the street address where the work is.${e.website.address ? ` They wrote "${e.website.address}".` : ''}${sites.length ? ` On file for this customer: ${sites.map(r => r.address).join('; ')}. Ask whether it is there.` : ''}`, then: 'Put a property on file on this request with enquiry.site {enquiryId, version, siteId}. A new address is first saved with site.save {customerId, address} (owner, dispatcher or office).' })
  else if (!site.zip) out.push({ field: code, ask: `Ask for the ${code} of ${site.address}.`, then: 'Save it with site.save, sending the site’s id, version, customerId and address with zip.' })
  if (!customer.phone && !customer.email) out.push({ field: 'phone or email', ask: 'The form gave no usable phone number or email. Read the message for another way to reach them.', then: 'Save it with customer.save.' })
  if (customer.name === noName) out.push({ field: 'name', ask: 'Ask who you are speaking with.', then: 'Save it with customer.save.' })
  if (!e.website.said) out.push({ field: 'what they need', ask: 'Ask what work they need. The form said nothing about it.', then: 'Record the answer with enquiry.contact {enquiryId, version, note}.' })
  return out
}

/** What really happened to a request, in the words the website understands. */
function outcomeOf(s: State, e: Row): { state: string; at: string } {
  const at = (...times: (string | null | undefined)[]) => times.filter((v): v is string => !!v).sort()[0]
  if (e.status === 'lost') return { state: 'lost', at: e.lostAt ?? e.stageAt }
  const own = s.quotes.filter(q => q.enquiryId === e.id && !q.erasedAt), accepted = own.filter(q => q.acceptance && ['accepted'].includes(q.status))
  if (accepted.length) return { state: 'won', at: at(e.wonAt, ...accepted.map(q => q.acceptance.at)) ?? e.stageAt }
  const jobs = s.jobs.filter(j => j.id === e.wonJobId || j.id === e.assessmentJobId || j.enquiryId === e.id)
  const done = jobs.filter(j => j.kind !== 'assessment' && ['completed', 'invoiced'].includes(j.status))
  if (done.length) return { state: 'won', at: at(...done.map(j => j.completedAt)) ?? e.stageAt }
  const visits = s.visits.filter(v => v.status !== 'cancelled' && jobs.some(j => j.id === v.jobId))
  if (visits.length) return { state: 'booked', at: at(...visits.map(v => v.createdAt)) ?? e.stageAt }
  if (e.wonAt) return { state: 'won', at: e.wonAt }
  const answered = at(...(e.contacts ?? []).map((x: Row) => x.at), e.acknowledgment?.status === 'sent' ? e.acknowledgment.sentAt : null, ...own.flatMap(q => (q.sent ?? []).map((x: Row) => x.at)))
  return answered ? { state: 'answered', at: answered } : { state: 'received', at: e.createdAt }
}

async function outcomes(db: D1Database, body: any) {
  const ids = body?.eventIds
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 || ids.some(id => typeof id !== 'string' || !id || id.length > 200)) return fail('INPUT', 'eventIds lists 1 to 50 event ids.', { field: 'eventIds' }, 400)
  const rows = (await db.prepare("SELECT id,json_extract(result,'$.result.id') AS enquiry FROM glove_commands WHERE type='website.receive' AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids.map(commandOf))).all<{ id: string; enquiry: string | null }>()).results
  const found = new Map(rows.map(row => [row.id, row.enquiry])), s = await load(db)
  return { outcomes: ids.map(eventId => { const e = s.enquiries.find(r => r.id === found.get(commandOf(eventId))); return { eventId, ...(e ? outcomeOf(s, e) : { state: 'unknown' }) } }) }
}

/** An event already taken: the same bytes are the same event, other bytes are refused. */
async function taken(db: D1Database, commandId: string, digest: string) {
  const row = await db.prepare('SELECT digest,result FROM glove_commands WHERE id=?').bind(commandId).first<{ digest: string; result: string }>()
  if (!row) return null
  if (row.digest !== digest) fail('IDEMPOTENCY', 'This eventId was already received with other content.', null, 409)
  const id = JSON.parse(row.result).result?.id
  return answer({ ...(id ? { id } : {}), replayed: true })
}

/** POST /api/glove/leads/website and its /outcomes: only the website holding this connection's secret. */
export async function websiteDoor(request: Request, env: Bindings): Promise<Response | null> {
  const path = new URL(request.url).pathname
  if (path !== websitePath && path !== outcomesPath) return null
  const db = env.DB
  try {
    if (request.method !== 'POST') return answer({ ok: false, error: { code: 'METHOD', message: 'The website posts signed requests here.' } }, 405)
    const row = await link(db, 'website')
    if (!row) return answer({ ok: false, error: { code: 'NOT_CONNECTED', message: 'No website is connected here.' } }, 404)
    const bytes = await boundedBody(request), secret = bytes && await secretOf(env, row)
    if (!bytes) return answer({ ok: false, error: { code: 'SIZE', message: 'The request is too large.' } }, 413)
    if (!secret || !await signedBy(secret, request, bytes)) return reject(request, db, 'The signature is missing, invalid or expired.')
    let raw = '', body: any
    try { raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes); body = JSON.parse(raw) } catch { fail('JSON', 'Malformed JSON.', null, 400) }
    if (path === outcomesPath) return answer(await outcomes(db, body))
    const form = submitted(body), commandId = commandOf(form.eventId), digest = sha256(raw)
    const actor: Actor = { id: 'website', name: 'Company website', role: 'provider' as Actor['role'], sessionId: '', operatorVersion: 0, websiteLink: row.connection }
    for (let attempt = 0; attempt < 6; attempt++) {
      const earlier = await taken(db, commandId, digest)
      if (earlier) return earlier
      const before = await load(db)
      const c: Context = { s: structuredClone(before), actor, commandId, now: new Date().toISOString(), events: [], files: [], sql: [] }
      const enquiry = await land(c, db, form)
      await runRules(c, db, async () => fail('RULE', 'A website request runs no booking rules.'))
      try { await commit(db, c, before, 'website.receive', digest, { id: enquiry.id }); return answer({ id: enquiry.id }, 201) }
      catch (error) { if ((await load(db)).version === before.version) throw error }
    }
    return answer({ ok: false, error: { code: 'BUSY', message: 'Records kept changing. Send the same event again.' } }, 503)
  } catch (error) {
    if (error instanceof Problem) return answer({ ok: false, error: { code: error.code, message: error.message } }, error.status)
    console.error('website request failed', error)
    return answer({ ok: false, error: { code: 'UNCONFIRMED', message: 'Not confirmed. Send the same event again.' } }, 500)
  }
}
