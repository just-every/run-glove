import type { Bindings } from '../auth.server'
import { canonicalJson, sha256 } from '../modules/import-kit/src/d1/index'
import { roleSql, withRole, allow } from './access'
import { inBranch } from './branch-access'
import { bookingHash, bookingHeaders, bookingView, generatedWindows, offeredJob, serviceConfirmation, unavailableBooking } from './booking-offers'
import { autoAssign, book, dispatch, slot, type BookingRoutes } from './commands/dispatch'
import { calendarDate } from './commands/equipment'
import { setup, siteFields } from './commands/setup'
import { isAddress } from './mail'
import { relocate } from './maps'
import { bump, event, fail, Problem, newId, put, text, type Actor, type Context, type Row, type State } from './model'
import { addDays } from './recurrence'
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

const basePath = '/api/glove/public/booking'
const unavailableService = () => fail('SERVICE_UNAVAILABLE', 'This service is unavailable for online booking. Choose another service or contact the business.', null, 404)
const taken = () => fail('SLOT_TAKEN', 'That arrival window is no longer available. Choose another time.')
const bookingCommand = 'booking.online'

async function bookingOwners(db: D1Database, s: State) {
  const { results } = await db.prepare(`SELECT o.id,o.display_name AS name,o.version FROM oa_operators o
    WHERE o.status='active' AND ${roleSql('o.id')}='owner'`).all<{ id: string; name: string; version: number }>()
  return new Map(results.flatMap(owner => {
    const limit = s.branchAccess.find(r => r.id === owner.id)
    return !limit || limit.limited === false
      ? [[owner.id, { id: owner.id, name: owner.name, role: 'owner', sessionId: '', operatorVersion: owner.version, branchRevision: limit?.version ?? 0, onlineBooking: true } as Actor] as const]
      : []
  }))
}

const published = (s: State, owners: Map<string, Actor>) => s.services.filter(service =>
  !service.archived && (service.kind ?? 'service') === 'service' &&
  service.onlineBooking?.mode === 'instant' && owners.has(service.onlineBooking.ownerId))

function bookingDates(business: Row, now: string) {
  const firstDate = localParts(now, business.timezone).date
  return { firstDate, lastDate: addDays(firstDate, 14) }
}

async function bookingInput(request: Request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) fail('INPUT', 'Use application/json.', null, 400)
  const reader = request.body?.getReader() ?? fail('INPUT', 'Send the booking details.', null, 400)
  const bytes = new Uint8Array(4096)
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (size + value.length > bytes.length) { await reader.cancel(); fail('INPUT', 'The booking details are too long.', null, 413) }
    bytes.set(value, size)
    size += value.length
  }
  let body: Record<string, unknown>
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)))
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error()
  } catch { return fail('INPUT', 'Send the booking details as an object.', null, 400) }
  const address = text(body.address, 'Service address', { max: 500 })
  const fields = siteFields({ address })
  if (!fields.zip) fail('INPUT', 'Include a five-digit ZIP code in the service address.', null, 400)
  return { body, fields, date: calendarDate(body.date, 'Booking date'), serviceId: text(body.serviceId, 'Service', { max: 100 }) }
}

async function catalogue(request: Request, env: Bindings, action: string) {
  const method = action === 'catalogue' ? 'GET' : 'POST'
  if (request.method !== method) return new Response(null, { status: 405, headers: { ...bookingHeaders, allow: method } })
  if (method === 'GET') {
    const state = await load(env.DB), business = state.business[0]
    const services = published(state, await bookingOwners(env.DB, state)).map(({ id, name }) => ({ id, name }))
    return json({ business: business?.name, services, maps: !!business?.maps, ...(business ? bookingDates(business, new Date().toISOString()) : {}) })
  }
  if (request.headers.get('origin') !== new URL(env.AUTH_ORIGIN).origin) fail('ORIGIN', 'Book from this installation.', null, 403)
  const { body, fields, date, serviceId } = await bookingInput(request)
  const confirming = action === 'reserve'
  const accepted = confirming ? ['name', 'email', 'submissionId', 'slotId', 'address', 'date', 'serviceId'] : ['address', 'date', 'serviceId']
  if (Object.keys(body).some(key => !accepted.includes(key))) fail('INPUT', 'Send only the booking form fields.', null, 400)
  const choice = confirming ? {
    name: text(body.name, 'Name', { max: 200 }),
    email: text(body.email, 'Email', { max: 200 }).toLowerCase(),
    id: text(body.submissionId, 'Submission ID', { max: 36 }).toLowerCase(),
    slot: text(body.slotId, 'Arrival window', { max: 64 }),
  } : null
  if (choice && (!isAddress(choice.email) || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(choice.id))) fail('INPUT', 'Enter a valid email address and submit this booking from the booking page.', null, 400)
  const commandId = choice ? `online-${sha256(choice.id)}` : newId()
  const digest = choice ? sha256(canonicalJson({ serviceId, date, address: fields.address, ...choice })) : ''

  for (let attempt = 0; attempt < 6; attempt++) {
    if (choice) {
      const previous = await env.DB.prepare('SELECT digest,result FROM glove_commands WHERE id=? AND type=?').bind(commandId, bookingCommand).first<{ digest: string; result: string }>()
      if (previous) {
        if (previous.digest !== digest) fail('IDEMPOTENCY', 'Check a new arrival window to make another booking.')
        return json(JSON.parse(previous.result).result)
      }
    }
    const before = await load(env.DB), business = before.business[0], now = new Date().toISOString()
    const owners = await bookingOwners(env.DB, before)
    const service = published(before, owners).find(s => s.id === serviceId)
    if (!business || !service) return unavailableService()
    const { firstDate, lastDate } = bookingDates(business, now)
    if (date < firstDate || date > lastDate) fail('DATE', 'Choose a date within the next two weeks.', null, 400)
    const actor = owners.get(service.onlineBooking.ownerId)!
    const c: Context = { s: structuredClone(before), actor, commandId, now, events: [], files: [], sql: [], local: env.AUTH_LOCAL === 'true' }
    // No customer lookup by unverified contact details. The address is staged
    // in memory for the normal service-area and directed-travel checks.
    const site = put(c.s, 'sites', { id: newId(), version: 1, createdAt: now, createdBy: actor.id, branchId: null, ...fields })
    const lines = [{ serviceId, description: service.name, quantity: '1', unitPrice: service.unitPrice }]
    const proposed = { id: '', version: 0, siteId: site.id, branchId: null, number: service.name, lines }
    const windows = generatedWindows({ date, start: '08:00', end: '18:00', durationMinutes: service.onlineBooking.durationMinutes, stepMinutes: 30 })
      .map(window => ({ ...window, id: sha256(canonicalJson({ ...window, serviceId, version: service.version, address: fields.address, zone: business.timezone })) }))
      .filter(window => !choice || window.id === choice.slot)
    if (choice && !windows.length) return taken()
    await relocate(c, env.DB, undefined, site)
    const routes: BookingRoutes = new Map()
    const available = []
    for (const window of windows) {
      try {
        const assignment = await autoAssign(c, proposed, { ...window, technicianId: 'auto' }, env.DB, true, routes)
        const next = slot(c, assignment.p)
        if (next.startAt > now) available.push({ id: window.id, next, reason: assignment.reason })
      } catch (error) {
        if (!(error instanceof Problem) || error.code !== 'NO_TECHNICIAN') throw error
      }
    }
    if (!choice) return json({ slots: available.map(({ id, next }) => ({ id, ...next.local, window: next.arrivalWindow })) })
    if (!available.length) return taken()
    const [{ next, reason }] = available

    const customer = await setup(c, 'customer.save', { name: choice.name, email: choice.email }, env.DB) as Row
    put(c.s, 'sites', { ...c.s.sites.find(r => r.id === site.id)!, customerId: customer.id })
    event(c, { jobId: null, subjectKind: 'site', subjectId: site.id, kind: 'site.saved', summary: 'Online booking recorded the service site', data: null })
    const job = await dispatch(c, 'job.create', { customerId: customer.id, siteId: site.id, title: service.name, lines }, env.DB) as Row
    const visit = book(c, job, next, [], reason)
    serviceConfirmation(c, job, visit)
    event(c, { jobId: job.id, subjectKind: 'visit', subjectId: visit.id, kind: bookingCommand, summary: 'Customer booked an arrival window online under the publishing owner’s authority', data: { serviceId } })
    const result = { booked: { ...visit.local, window: visit.arrivalWindow }, service: service.name }
    try { await commit(env.DB, c, before, bookingCommand, digest, result) }
    catch (error) {
      if ((await load(env.DB)).version !== before.version) continue
      if (/constraint/i.test(String(error))) return unavailableService()
      throw error
    }
    await notify(env, before, c)
    return json(result, 201)
  }
  return fail('BUSY', 'The schedule is changing. Try the same booking again.')
}

/** The bearer grants this single choice only. It does not authenticate a
 * customer account or accept arbitrary job/technician/time payloads. */
export async function publicBooking(request: Request, env: Bindings): Promise<Response | null> {
  const url = new URL(request.url)
  const action = ['catalogue', 'availability', 'reserve'].find(name => url.pathname === `${basePath}/${name}`)
  if (!action && url.pathname !== basePath) return null
  try {
    if (action) {
      if (url.search) fail('INPUT', 'Use the booking form to enter booking details.', null, 400)
      return await catalogue(request, env, action)
    }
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
        if (link.serviceBooking) serviceConfirmation(c, job, visit)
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
      if (action) return json({ error: { code: error.code, message: error.code === 'MAPS' ? 'The business could not verify travel for this address. Try again or contact the business.' : error.message } }, error.status)
      if (['FORBIDDEN', 'NOT_FOUND'].includes(error.code)) return json({ error: { code: 'BOOKING_LINK', message: 'This booking link is unavailable. Ask the business for a new link.' } }, 404)
      return json({ error: { code: error.code, message: error.message, details: error.details } }, error.status)
    }
    throw error
  }
}
