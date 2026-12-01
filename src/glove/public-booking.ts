import type { Bindings } from '../auth.server'
import { canonicalJson, sha256 } from '../modules/import-kit/src/d1/index'
import { roleSql, withRole, allow } from './access'
import { inBranch } from './branch-access'
import { bookingHash, bookingHeaders, bookingView, generatedWindows, offeredJob, unavailableBooking } from './booking-offers'
import { autoAssign, book, dispatch, slot, type Slot } from './commands/dispatch'
import { setup, siteFields } from './commands/setup'
import { publicJsonBody } from './intake'
import { address as emailAddress } from './mail'
import { relocate } from './maps'
import { bump, event, fail, Problem, newId, put, text, type Context, type Row, type State } from './model'
import { load, commit } from './storage'
import { notify } from './push'
import { localParts } from './time'

async function context(env: Bindings, hash: string) {
  const hit = await env.DB.prepare("SELECT link_id AS id FROM glove_booking_secrets WHERE hash=?").bind(hash).first<{ id: string }>()
  if (!hit) unavailableBooking()
  const before = await load(env.DB), link = before.bookingOffers.find(l => l.id === hit!.id)
  const now = new Date().toISOString()
  if (!link || link.revokedAt || link.expiresAt <= now) unavailableBooking()
  const id = link!.offeredBy.id
  const operator = await env.DB.prepare(`SELECT display_name AS name,version,${roleSql('?')} AS role FROM oa_operators WHERE id=? AND status='active'`).bind(id, id, id).first<{ name: string; version: number; role: string }>()
  if (!operator) unavailableBooking()
  const limit = before.branchAccess.find(r => r.id === id)
  const actor = await withRole(env.DB, { id, name: operator!.name, operatorVersion: operator!.version, sessionId: '', branchRevision: limit?.version ?? 0, branch: limit && limit.limited !== false ? { id: limit.branchId, version: limit.version } : undefined, bookingLink: { id: link!.id, version: link!.version, hash } }, operator!.role)
  allow(actor, 'visit.book')
  if (link!.serviceBooking && (actor.role !== 'owner' || actor.branch || actor.token)) unavailableBooking()
  const c: Context = { s: structuredClone(before), actor, commandId: crypto.randomUUID(), now, events: [], files: [], sql: [], local: env.AUTH_LOCAL === 'true' }
  return { before, link: link!, c }
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: bookingHeaders })
const path = '/api/glove/public/booking'

function bookingNotice(c: Context, job: Row, visit: Row) {
  put(c.s, 'notices', { id: newId(), version: 1, createdAt: c.now, to: ['owner', 'dispatcher', 'office'], jobId: job.id, visitId: visit.id, message: `${job.number} booked online; arrange the customer confirmation under the configured communication policy.` })
}

const customerTime = (next: Slot) => ({ ...next.local, window: next.arrivalWindow })
const unavailableService = () => fail('BOOKING_SERVICE', 'This service is unavailable for online booking.', null, 404)

async function catalogue(db: D1Database, s: State) {
  const { results } = await db.prepare(`SELECT o.id,o.display_name AS name,o.version FROM oa_operators o WHERE o.status='active' AND ${roleSql('o.id')}='owner'`).all<{ id: string; name: string; version: number }>()
  const owners = new Map(results.flatMap(owner => {
    const limit = s.branchAccess.find(r => r.id === owner.id)
    return limit && limit.limited !== false ? [] : [[owner.id, { ...owner, branchRevision: limit?.version ?? 0 }] as const]
  }))
  return {
    owners,
    services: s.services.filter(service => !service.archived && (service.kind ?? 'service') === 'service' && !service.deposit && owners.has(service.onlineBookingBy)),
  }
}

function bookingDates(now: string, timezone: string) {
  const day = Date.parse(`${localParts(now, timezone).date}T00:00:00Z`)
  const future = (days: number) => new Date(day + days * 86_400_000).toISOString().slice(0, 10)
  return { firstDate: future(1), lastDate: future(14) }
}

async function assignment(c: Context, job: Row, window: ReturnType<typeof generatedWindows>[number], db: D1Database) {
  try {
    const chosen = await autoAssign(c, job, { ...window, technicianId: 'auto' }, db, true)
    return { next: slot(c, chosen.p), reason: chosen.reason }
  } catch (error) {
    if (error instanceof Problem && error.code === 'NO_TECHNICIAN') return null
    throw error
  }
}

/** The catalogue accepts customer-supplied contact details for new records.
 * It never uses those details as authority over existing customer records. */
async function customerSelectedBooking(request: Request, env: Bindings, action: string) {
  const db = env.DB
  if (action === 'catalogue') {
    if (request.method !== 'GET') return new Response(null, { status: 405, headers: { ...bookingHeaders, allow: 'GET' } })
    const state = await load(db), business = state.business[0]
    if (!business) return json({ services: [] })
    const { services } = await catalogue(db, state)
    return json({ business: business.name, timezone: business.timezone, ...bookingDates(new Date().toISOString(), business.timezone), services: services.map(({ id, name }) => ({ id, name })) })
  }

  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...bookingHeaders, allow: 'POST' } })
  if (request.headers.get('origin') !== new URL(env.AUTH_ORIGIN).origin) fail('ORIGIN', 'Book from this installation.', null, 403)
  const p = await publicJsonBody(request, 4000)
  const reserving = action === 'reserve'
  const fields = ['serviceId', 'address', 'zip', 'date', ...(reserving ? ['start', 'name', 'email', 'submissionId'] : [])]
  if (Object.keys(p).some(key => !fields.includes(key))) fail('INPUT', 'Use the online booking form.', null, 400)
  const serviceId = text(p.serviceId, 'service', { max: 100 })
  const location = siteFields({ address: p.address, zip: text(p.zip, 'ZIP code', { max: 5 }) })
  const date = text(p.date, 'date', { max: 10 })
  const name = reserving ? text(p.name, 'name', { max: 200 }) : ''
  const email = reserving ? emailAddress(p.email, 'email') : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toJSON()?.slice(0, 10) !== date) fail('INPUT', 'Choose a valid booking date.', null, 400)
  if (reserving && (typeof p.submissionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(p.submissionId))) fail('INPUT', 'Use the online booking form.', null, 400)
  const commandType = 'booking.customerReserve'
  const commandId = reserving ? `online-booking-${p.submissionId}` : newId()
  const digest = reserving ? sha256(canonicalJson({ serviceId, ...location, date, start: p.start ?? null, name, email })) : ''

  for (let attempt = 0; attempt < 6; attempt++) {
    const before = await load(db)
    if (reserving) {
      const previous = await db.prepare('SELECT digest,result FROM glove_commands WHERE id=? AND type=?').bind(commandId, commandType).first<{ digest: string; result: string }>()
      if (previous) {
        if (previous.digest !== digest) fail('IDEMPOTENCY', 'That booking submission has already been used.')
        return json(JSON.parse(previous.result).result)
      }
    }
    const business = before.business[0] ?? unavailableService()
    const { owners, services } = await catalogue(db, before)
    const service = services.find(row => row.id === serviceId) ?? unavailableService()
    const owner = owners.get(service.onlineBookingBy)!
    const now = new Date().toISOString()
    const { firstDate, lastDate } = bookingDates(now, business.timezone)
    if (date < firstDate || date > lastDate) fail('INPUT', 'Choose a date in the next 14 days.', null, 400)
    const windows = generatedWindows({ date, start: '08:00', end: '17:00', durationMinutes: 60, stepMinutes: 60 })
    const selected = reserving ? windows.find(window => window.start === p.start) ?? fail('INPUT', 'Choose an available arrival window.', null, 400) : null
    const c: Context = {
      s: structuredClone(before), now, commandId, events: [], files: [], sql: [], local: env.AUTH_LOCAL === 'true',
      actor: { id: owner.id, name: owner.name, operatorVersion: owner.version, branchRevision: owner.branchRevision, role: 'owner', sessionId: '', onlineBooking: true },
    }
    allow(c.actor, 'visit.book')
    if (!selected) {
      const site = put(c.s, 'sites', { id: newId(), version: 1, branchId: null, ...location })
      await relocate(c, db, undefined, site)
      const job: Row = { id: '', version: 1, siteId: site.id, lines: [{ serviceId }] }
      const slots = []
      for (const window of windows) {
        const assigned = await assignment(c, job, window, db)
        if (assigned) slots.push(customerTime(assigned.next))
      }
      return json({ slots })
    }

    const customer = await setup(c, 'customer.save', { name, email }, db) as Row
    const site = await setup(c, 'site.save', { customerId: customer.id, ...location }, db) as Row
    const job = await dispatch(c, 'job.create', {
      customerId: customer.id, siteId: site.id, title: service.name,
      lines: [{ serviceId, description: service.name, quantity: '1', unitPrice: service.unitPrice }],
    }, db) as Row
    const assigned = await assignment(c, job, selected, db) ?? fail('SLOT_TAKEN', 'That arrival window is no longer available. Check times again to choose another.')
    const visit = book(c, job, assigned.next, [], assigned.reason)
    bookingNotice(c, job, visit)
    event(c, { jobId: job.id, subjectKind: 'visit', subjectId: visit.id, kind: 'booking.customerReserved', summary: 'Customer booked an arrival window through the online service catalogue', data: { serviceId } })
    const result = { booked: customerTime(assigned.next) }
    try { await commit(db, c, before, commandType, digest, result) }
    catch (error) {
      if ((await load(db)).version !== before.version) continue
      if (/constraint/i.test(String(error))) unavailableService()
      throw error
    }
    await notify(env, before, c)
    return json(result)
  }
  return fail('BUSY', 'The schedule is changing. Check times again.')
}

export async function publicBooking(request: Request, env: Bindings): Promise<Response | null> {
  const url = new URL(request.url)
  const action = url.pathname.slice(path.length + 1)
  const selfService = url.pathname.startsWith(path + '/') && ['catalogue', 'availability', 'reserve'].includes(action)
  if (url.pathname !== path && !selfService) return null
  try {
    if (selfService) {
      if (url.search) fail('INPUT', 'Use the online booking form.', null, 400)
      return await customerSelectedBooking(request, env, action)
    }
    // The bearer grants a single choice on an existing offer.
    if (!['GET', 'POST'].includes(request.method)) return new Response(null, { status: 405, headers: { ...bookingHeaders, allow: 'GET, POST' } })
    const token = /^Bearer (glb_[A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization') ?? '')?.[1]
    if (!token || url.search) unavailableBooking()
    const hash = bookingHash(token!)
    let choice: string | undefined
    if (request.method === 'POST') {
      if (request.headers.get('origin') !== new URL(env.AUTH_ORIGIN).origin) fail('ORIGIN', 'Choose from this installation.', null, 403)
      if (!request.headers.get('content-type')?.includes('application/json')) fail('INPUT', 'Use application/json.', null, 400)
      const raw = await request.text()
      if (raw.length > 2000) fail('INPUT', 'Choose one offered slot.', null, 400)
      let body: any
      try { body = JSON.parse(raw) } catch { fail('INPUT', 'Choose one offered slot.', null, 400) }
      if (!body || typeof body.slotId !== 'string' || Object.keys(body).some(k => k !== 'slotId')) fail('INPUT', 'Choose one offered slot.', null, 400)
      choice = body.slotId
    }
    for (let attempt = 0; attempt < 6; attempt++) {
      const { before, link, c } = await context(env, hash)
      const result = await inBranch(c, async () => {
        const view = await bookingView(c, link, env.DB)
        if (request.method === 'GET') return { offer: view }
        const available = view.slots.find((s: any) => s.id === choice)
        if (!available) fail('SLOT_TAKEN', 'That slot is no longer available. Choose one of the remaining offers, or ask the business for more times.', { offer: view })
        const next = link.slots.find((s: Row) => s.id === choice)
        const job = offeredJob(c, link)
        const assigned = link.serviceBooking ? await autoAssign(c, job, { ...next, technicianId: 'auto' }, env.DB, true) : null
        const visit = book(c, job, assigned ? slot(c, assigned.p) : next, [], assigned ? assigned.reason : 'Customer selected an offered slot using their booking link')
        if (link.serviceBooking) bookingNotice(c, job, visit)
        bump(c.s, 'bookingOffers', link, { revokedAt: c.now, usedAt: c.now, visitId: visit.id })
        event(c, { jobId: link.jobId, subjectKind: 'bookingOffer', subjectId: link.id, kind: link.serviceBooking ? 'booking.offer.used' : 'agreement.offer.used', summary: `Customer chose an offered slot under ${c.actor.name}'s authority; booking link revoked on use`, data: { visitId: visit.id, agreementId: link.agreementId, index: link.index } })
        return { booked: { ...visit.local, ...(visit.arrivalWindow ? { window: visit.arrivalWindow } : {}) }, business: view.business, service: view.service, address: view.address }
      })
      if (request.method === 'GET') return json(result)
      try { await commit(env.DB, c, before, 'agreement.offer.use', hash, result) }
      catch (error) {
        if ((await load(env.DB)).version !== before.version) continue
        // An authority change between load and commit is refused by the batch.
        if (/constraint/i.test(String(error))) unavailableBooking()
        throw error
      }
      await notify(env, before, c)
      return json(result)
    }
    return fail('BUSY', 'The schedule is changing. Refresh the offered times and try again.')
  } catch (error) {
    if (error instanceof Problem) {
      if (selfService) {
        if (error.code === 'MAPS') return json({ error: { code: 'MAPS', message: 'We could not check this address. Try again or contact the business.' } }, 503)
        return json({ error: { code: error.code, message: error.message } }, error.status)
      }
      if (['FORBIDDEN', 'NOT_FOUND'].includes(error.code)) return json({ error: { code: 'BOOKING_LINK', message: 'This booking link is unavailable. Ask the business for a new link.' } }, 404)
      return json({ error: { code: error.code, message: error.message, details: error.details } }, error.status)
    }
    throw error
  }
}
