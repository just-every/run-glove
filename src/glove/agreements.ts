import { dollarSymbol } from './currency'
import { addMonths, agreementVisits } from './agreement-due'
import { fail, text, oneOf, find, expectVersion, put, bump, event, newId, business, type Context, type Row, type State } from './model'
import { cents, dollars, type DocumentDiscount } from './money'
import { localParts } from './time'
import { commit, load } from './storage'
import type { Handler } from './commands/types'

// PLAN-002 maintenance agreements. The owner defines plans (price, term in
// whole months, included visits of one price-book service, member repair
// discount percent, priority booking, inspection forms). A plan is sold to a
// customer at one of their sites by the desk, recorded as sold by phone, in
// person, on an accepted quote or at invoice checkout. The agreement keeps the
// plan as sold. Its term runs from the start date for the plan's months, the last
// day being the day before the same date that many months later (local dates
// in the business time zone, inclusive). The k-th of n included visits is due
// on the start date plus floor(k × months ÷ n) months (k from 0). An included
// visit is used when a visit on a job booked under the agreement is completed;
// a job under the agreement can be made only while one is left. While an
// agreement is active (today inside its term, not ended), every quote revision
// and service call for that customer without an explicit discount takes the
// member discount as a QUOTE-007, QUOTE-019 percent document discount, which no role
// limit refuses; jobs booked under the agreement are priced at $0.00.

export const viaKinds = ['phone', 'in person', 'quote'] as const
// PLAN-004, PLAN-007, PLAN-008, PLAN-009, PLAN-010, PLAN-011: how the customer gave their decline of one included visit.
export const declineMethods = ['phone', 'email reply', 'text reply', 'in person'] as const

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const dayBefore = (date: string) => addDays(date, -1)
const dateOk = (v: unknown, name: string) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : fail('INPUT', `Give ${name} as YYYY-MM-DD.`, { field: name }, 400)
const whole = (v: unknown, name: string, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? v as number : fail('INPUT', `${name} is a whole number from ${min} to ${max}.`, { field: name }, 400)
const percent = (v: unknown) => typeof v === 'string' && /^\d{1,2}(\.\d{1,2})?$/.test(v) && Number(v) < 100 ? String(Number(v)) : fail('INPUT', 'repairDiscountPercent is a percent from 0 to 99.99.', { field: 'repairDiscountPercent' }, 400)

/** The business's local date for an instant. */
export const localDate = (s: State, iso: string) => localParts(iso, business(s).timezone).date

export const active = (a: Row, date: string) => !a.endedAt && !a.importedInactive && a.startDate <= date && (!a.endDate || date <= a.endDate)

function renewalTerm(a: Row) {
  if (a.imported || a.importedInactive || a.erasedAt || !a.endDate) return null
  const startDate = addDays(a.endDate, 1)
  return { startDate, endDate: dayBefore(addMonths(startDate, a.plan.termMonths)) }
}

function renewalBlock(s: State, a: Row, term: { startDate: string; endDate: string }) {
  if (!s.customers.some(r => r.id === a.customerId && !r.erasedAt && !r.mergedInto)
    || !s.sites.some(r => r.id === a.siteId && r.customerId === a.customerId && !r.erasedAt)) return 'The agreement’s customer or site is unavailable.'
  if (s.agreements.some(r => r.id !== a.id && !r.endedAt && !r.erasedAt && !r.importedInactive
    && (r.siteId === a.siteId || r.siteIds?.includes(a.siteId))
    && r.startDate <= term.endDate && (!r.endDate || r.endDate >= term.startDate))) return 'Another agreement covers this site during the next term.'
  return null
}

export function renewalPreview(s: State, a: Row, today: string) {
  const term = renewalTerm(a)
  if (!term) return null
  const r = a.renewal
  const closed = r?.successorId ? 'renewed' : r?.cancelledAt || a.endedAt ? 'cancelled'
    : !r && today >= term.startDate ? 'expired' : null
  if (closed) return { ...term, status: closed, reason: null, upcoming: false, canRecord: false, canCancel: false } as const
  const reason = renewalBlock(s, a, term)
  const status = reason ? 'blocked' : r ? 'scheduled' : 'needsRecords'
  return { ...term, status, reason, upcoming: term.startDate <= addDays(today, 30), canRecord: status === 'needsRecords', canCancel: true } as const
}

/** Materialize authorized terms in the installation's business time zone. */
export async function runAgreementRenewals(db: D1Database, at: string) {
  const before = await load(db)
  if (!before.agreements.some(a => a.renewal?.recordedAt && !a.endedAt && !a.renewal.cancelledAt && !a.renewal.successorId)) return
  const today = localDate(before, at)
  const c: Context = {
    s: structuredClone(before), now: at, commandId: newId(), events: [], sql: [], files: [],
    actor: { id: 'system:agreement-renewals', name: 'Glove', role: 'owner', sessionId: '', operatorVersion: 0, agreementRenewalRun: true },
  }
  for (const a of before.agreements) {
    if (!a.renewal?.recordedAt || a.renewal.cancelledAt || a.renewal.successorId || a.endedAt) continue
    const term = renewalTerm(a)
    if (!term || today < term.startDate || renewalBlock(c.s, a, term)) continue
    const next = put(c.s, 'agreements', {
      id: newId(), version: 1, createdAt: at, customerId: a.customerId, siteId: a.siteId, planId: a.planId,
      plan: a.plan, ...term, renewedFromId: a.id, via: 'renewal', soldOn: null, quoteId: null, soldBy: null,
      soldByTechnicianId: null, endedAt: null, endedOn: null, endReason: null,
      ...(Object.hasOwn(a, 'branchId') ? { branchId: a.branchId } : {}),
    })
    bump(c.s, 'agreements', a, { renewal: { ...a.renewal, successorId: next.id, renewedAt: at } })
    event(c, { jobId: null, subjectKind: 'agreement', subjectId: next.id, kind: 'agreement.renewed', summary: `Glove renewed ${a.plan.name} for ${term.startDate} to ${term.endDate}`, data: { previousAgreementId: a.id, ...term } })
    if (c.events.length === 25) break
  }
  if (!c.events.length) return
  try { await commit(db, c, before, 'agreement.renewalRun', c.commandId, { renewed: c.events.length }) }
  catch (error) {
    // A concurrent command or cron pass changed the snapshot. The next run reads its outcome.
    if ((await load(db)).version === before.version) throw error
  }
}

/** The customer's active agreement on a date (the earliest sold), if any. */
export const activeAgreement = (s: State, customerId: string, date: string) => s.agreements.find(a => a.customerId === customerId && active(a, date)) ?? null

/** Included visits: used, booked and not yet completed, left, and the next due date. */
export function entitlements(s: State, a: Row) {
  const rows = agreementVisits(s, a), n = rows.length
  const used = rows.filter(v => v.completed).length, sourceClosed = rows.filter(v => !v.completed && 'sourceClosed' in v && v.sourceClosed).length, declined = rows.filter(v => v.declined).length, booked = rows.filter(v => v.jobId && !v.completed && !v.declined).length
  return { included: n, used, booked, declined, left: n - used - declined - sourceClosed, ...(a.importedEntitlements ? { sourceClosed, nextSiteId: rows.find(v => !v.jobId && !v.completed && !v.declined && !('sourceClosed' in v && v.sourceClosed))?.siteId ?? null } : {}), next: rows.find(v => !v.completed && !v.declined && !('sourceClosed' in v && v.sourceClosed))?.due ?? null, due: rows.map(v => v.due) }
}

/** PLAN-002 → QUOTE-007, QUOTE-019: the member repair discount an active agreement gives a document drafted now. */
export function memberDiscount(s: State, customerId: string, now: string): DocumentDiscount | null {
  const a = activeAgreement(s, customerId, localDate(s, now))
  return a && Number(a.plan.repairDiscountPercent) > 0 ? { kind: 'percent', value: a.plan.repairDiscountPercent, reason: `${a.plan.name} member` } : null
}

/** A document discount is the member's when it is exactly the active agreement's. */
export const isMemberDiscount = (s: State, customerId: string, now: string, d: DocumentDiscount | null) => { const m = memberDiscount(s, customerId, now); return !!m && !!d && JSON.stringify(m) === JSON.stringify(d) }

/** A service call booked as one of the agreement's included visits. */
export function agreementVisit(s: State, agreementId: unknown, customerId: string, siteId: string, now: string, index?: unknown) {
  const a = find(s, 'agreements', agreementId)
  if (a.customerId !== customerId || a.siteId !== siteId && !(a.siteIds ?? []).includes(siteId)) fail('AGREEMENT', 'That agreement covers another customer or site.')
  const today = localDate(s, now)
  // Due Visits and booking offers identify old work by its original ordinal.
  const expiredVisit = Number.isInteger(index) && !a.endedAt && !a.erasedAt && !a.imported && !a.importedInactive && a.endDate && a.endDate < today
  if (!active(a, today) && !expiredVisit) fail('AGREEMENT', `This agreement is ${a.endedAt ? 'ended' : 'outside its term'}.`)
  const e = entitlements(s, a)
  if (a.importedEntitlements && !agreementVisits(s, a).some(v => !v.completed && !v.declined && !v.booked && !v.jobId && !('sourceClosed' in v && v.sourceClosed) && (!('siteId' in v) || v.siteId === siteId))) fail('ENTITLEMENT', 'No outstanding imported entitlement remains at this site.')
  if (index !== undefined && (!Number.isInteger(index) || !agreementVisits(s, a).some(v => v.index === index && !v.jobId && !v.declined && !v.completed && !('sourceClosed' in v && v.sourceClosed) && (!('siteId' in v) || v.siteId === siteId)))) fail('ENTITLEMENT', 'Choose an included visit not already used, reserved or declined.')
  if (e.left <= e.booked) fail('ENTITLEMENT', `Every included visit of ${a.plan.name} is used, booked or declined.`)
  return a
}

/** REPORT-002, REPORT-004 agreements: sales, active agreements and ended terms without a renewal. */
export function agreementReport(s: State, from: string, to: string) {
  const inPeriod = (d: string | null) => !!d && d >= from && d <= to
  const sold = s.agreements.filter(a => inPeriod(a.soldOn))
  const churned = s.agreements.filter(a => !a.renewal?.successorId && (a.endedAt ? inPeriod(a.endedOn) : inPeriod(a.endDate)))
  const plans = [...new Set(sold.map(a => a.plan.name as string))].sort()
  return { sold: sold.length, active: s.agreements.filter(a => active(a, to)).length, churn: churned.length, soldValue: dollars(sold.reduce((n, a) => n + cents(a.plan.price, 'price'), 0)), byPlan: plans.map(plan => ({ plan, sold: sold.filter(a => a.plan.name === plan).length })) }
}

export const agreements: Handler = async (c, type, p) => {
  switch (type) {
    case 'plan.save': {
      const service = find(c.s, 'services', p.visitServiceId, 'services')
      const formIds: string[] = Array.isArray(p.formIds) ? [...new Set<string>(p.formIds.map((id: unknown) => find(c.s, 'forms', id).id))] : []
      const fields = { name: text(p.name, 'name', { max: 100 }), price: dollars(cents(p.price, 'price')), termMonths: whole(p.termMonths, 'termMonths', 1, 60), includedVisits: whole(p.includedVisits, 'includedVisits', 0, 24), visitServiceId: service.id, visitServiceName: service.name, repairDiscountPercent: percent(p.repairDiscountPercent ?? '0'), priorityBooking: p.priorityBooking === true, formIds, archived: p.archived === true }
      let row
      if (p.id === undefined) row = put(c.s, 'plans', { id: newId(), version: 1, createdAt: c.now, ...fields })
      else { const old = find(c.s, 'plans', p.id); expectVersion(old, p.version); row = bump(c.s, 'plans', old, { ...fields, updatedAt: c.now }) }
      event(c, { jobId: null, subjectKind: 'plan', subjectId: row.id, kind: 'plan.saved', summary: `${c.actor.name} saved the plan ${row.name}: ${dollarSymbol(c.s.business[0]?.currency)}${row.price} for ${row.termMonths} months, ${row.includedVisits} × ${service.name}, ${row.repairDiscountPercent}% off repairs${row.priorityBooking ? ', priority booking' : ''}`, data: { termMonths: row.termMonths, includedVisits: row.includedVisits } })
      return row
    }
    case 'agreement.sell':
    case 'agreement.enrollCheckout': {
      const checkout = type === 'agreement.enrollCheckout'
      const invoice = checkout ? find(c.s, 'invoices', p.invoiceId) : null
      let job: Row | null = null
      if (invoice) {
        if (p.accepted !== true) fail('INPUT', 'Confirm that the customer accepted this plan.', { field: 'accepted' }, 400)
        if (invoice.openingBalance || !invoice.jobId || !['approved', 'exported'].includes(invoice.status)) fail('INVOICE_STATE', 'Choose an approved service invoice.')
        job = find(c.s, 'jobs', invoice.jobId)
        if (invoice.customerId !== job.customerId) fail('INVOICE_STATE', 'Choose an approved service invoice.')
        const existing = c.s.agreements.find(a => a.invoiceId === invoice.id)
        if (existing) {
          if (existing.planId !== p.planId || existing.planVersion === undefined || existing.planVersion !== p.planVersion) {
            fail('AGREEMENT', 'This invoice already has a maintenance agreement. Review the recorded terms.')
          }
          event(c, { jobId: null, subjectKind: 'agreement', subjectId: existing.id, kind: 'agreement.checkoutReplayed', summary: `${c.actor.name} retrieved the existing plan enrollment for ${invoice.number}`, data: { invoiceId: invoice.id } })
          return existing
        }
        expectVersion(invoice, p.invoiceVersion)
      }
      const plan = find(c.s, 'plans', p.planId)
      if (plan.archived) fail('PLAN', 'That plan is archived.')
      if (checkout) expectVersion(plan, p.planVersion)
      const customer = find(c.s, 'customers', invoice ? invoice.customerId : p.customerId), site = find(c.s, 'sites', job ? job.siteId : p.siteId, 'sites')
      if (customer.mergedInto) fail('MERGED', `${customer.name} was merged into another customer.`)
      if (site.customerId !== customer.id) fail('SITE', 'That site belongs to another customer.')
      const via = checkout ? 'invoice checkout' : oneOf(p.via, viaKinds, 'via')
      const quote = via === 'quote' ? find(c.s, 'quotes', p.quoteId) : null
      if (quote && (quote.customerId !== customer.id || quote.status !== 'accepted')) fail('QUOTE', 'Sell on a quote this customer accepted.')
      const startDate = dateOk((checkout ? undefined : p.startDate) ?? localDate(c.s, c.now), 'startDate')
      const endDate = dayBefore(addMonths(startDate, plan.termMonths))
      const overlaps = c.s.agreements.some(a =>
        (a.siteId === site.id || a.siteIds?.includes(site.id)) &&
        !a.endedAt && !a.importedInactive && a.startDate <= endDate && (!a.endDate || startDate <= a.endDate),
      )
      if (overlaps) fail('AGREEMENT', 'This site already has an agreement in that term.')
      const { id: _i, version: _v, createdAt: _c, updatedAt: _u, archived: _a, ...snapshot } = plan
      const invoiceLink = invoice ? { invoiceId: invoice.id, planVersion: plan.version } : {}
      const row = put(c.s, 'agreements', { id: newId(), version: 1, createdAt: c.now, customerId: customer.id, siteId: site.id, planId: plan.id, plan: snapshot, startDate, endDate, soldOn: localDate(c.s, c.now), via, quoteId: quote?.id ?? null, ...invoiceLink, soldBy: { id: c.actor.id, name: c.actor.name, role: c.actor.role }, soldByTechnicianId: !checkout && p.soldByTechnicianId ? find(c.s, 'technicians', p.soldByTechnicianId).id : null, endedAt: null, endedOn: null, endReason: null })
      const sourceNumber = invoice?.number ?? quote?.number
      event(c, { jobId: null, subjectKind: 'agreement', subjectId: row.id, kind: 'agreement.sold', summary: `${c.actor.name} sold ${plan.name} to ${customer.name} (${via}${sourceNumber ? ` ${sourceNumber}` : ''}), ${startDate} to ${endDate}`, data: { planId: plan.id, via, startDate, endDate, ...invoiceLink } })
      return row
    }
    case 'agreement.end': {
      const a = find(c.s, 'agreements', p.agreementId); expectVersion(a, p.version)
      if (a.endedAt) fail('AGREEMENT', 'This agreement has already ended.')
      const row = bump(c.s, 'agreements', a, { endedAt: c.now, endedOn: localDate(c.s, c.now), endReason: text(p.reason, 'reason', { max: 500 }), endedBy: { id: c.actor.id, name: c.actor.name } })
      event(c, { jobId: null, subjectKind: 'agreement', subjectId: a.id, kind: 'agreement.ended', summary: `${c.actor.name} ended ${a.plan.name} for ${find(c.s, 'customers', a.customerId).name}: ${row.endReason}`, data: null })
      return row
    }
    case 'agreement.renewalRecord': {
      const a = find(c.s, 'agreements', p.agreementId); expectVersion(a, p.version)
      const today = localDate(c.s, c.now), preview = renewalPreview(c.s, a, today)
      if (!preview?.canRecord) return fail('RENEWAL', preview?.reason ?? 'This agreement cannot schedule a renewal.')
      const recordedDate = (value: unknown, name: string, before: string) => {
        const date = dateOk(value, name)
        if (addDays(date, 0) !== date || date > today || date >= before) fail('INPUT', `${name} must be a real date that has already occurred and is before ${before}.`, { field: name }, 400)
        return date
      }
      const renewal = {
        authorizedOn: recordedDate(p.authorizedOn, 'Authorization date', preview.startDate),
        authorizationReference: text(p.authorizationReference, 'Authorization details', { max: 500 }),
        noticeSentOn: recordedDate(p.noticeSentOn, 'Notice date', a.endDate),
        noticeReference: text(p.noticeReference, 'Notice details', { max: 500 }),
        recordedAt: c.now, recordedBy: { id: c.actor.id, name: c.actor.name, role: c.actor.role },
      }
      const row = bump(c.s, 'agreements', a, { renewal })
      event(c, { jobId: null, subjectKind: 'agreement', subjectId: a.id, kind: 'agreement.renewalRecorded', summary: `${c.actor.name} recorded authorization and advance notice for the ${preview.startDate} renewal of ${a.plan.name}`, data: { startDate: preview.startDate, authorizedOn: renewal.authorizedOn, noticeSentOn: renewal.noticeSentOn } })
      return row
    }
    case 'agreement.renewalCancel': {
      const a = find(c.s, 'agreements', p.agreementId); expectVersion(a, p.version)
      const preview = renewalPreview(c.s, a, localDate(c.s, c.now))
      if (!preview?.canCancel) return fail('RENEWAL', 'This agreement has no renewal that can be cancelled.')
      const reason = text(p.reason, 'Cancellation reason', { max: 500 })
      const row = bump(c.s, 'agreements', a, { renewal: { ...a.renewal, cancelledAt: c.now, cancelledBy: { id: c.actor.id, name: c.actor.name, role: c.actor.role }, reason } })
      event(c, { jobId: null, subjectKind: 'agreement', subjectId: a.id, kind: 'agreement.renewalCancelled', summary: `${c.actor.name} cancelled the ${preview.startDate} renewal of ${a.plan.name}`, data: { startDate: preview.startDate } })
      return row
    }
    // PLAN-004, PLAN-007, PLAN-008, PLAN-009, PLAN-010, PLAN-011: a person records the customer's explicit decline of one included
    // visit (who answered, how, why), as GLOVE-04 records a quote's answer. It
    // removes only that visit from the due list; a live booking is cancelled first.
    case 'agreement.decline': {
      const a = find(c.s, 'agreements', p.agreementId); expectVersion(a, p.version)
      const v = agreementVisits(c.s, a).find(x => x.index === p.index) ?? fail('ENTITLEMENT', `Choose an included visit from 0 to ${a.plan.includedVisits - 1}.`, { field: 'index' }, 400)
      if ('sourceClosed' in v && v.sourceClosed) fail('ENTITLEMENT', 'That source visit was closed before the move-in.')
      if (v.completed) fail('ENTITLEMENT', 'That included visit is already completed.')
      if (v.declined) fail('ENTITLEMENT', 'The customer has already declined that included visit.')
      if (v.booked) fail('BOOKED', 'That included visit is booked; cancel the booking before recording a decline.')
      const decline = { index: v.index, due: v.due, method: oneOf(p.method, declineMethods, 'method'), customerName: text(p.customerName, 'customerName', { max: 200 }), reason: text(p.reason, 'reason', { max: 500 }), at: c.now, recordedBy: { id: c.actor.id, name: c.actor.name, role: c.actor.role } }
      const row = bump(c.s, 'agreements', a, { declines: [...(a.declines ?? []), decline] })
      event(c, { jobId: v.jobId, subjectKind: 'agreement', subjectId: a.id, kind: 'agreement.visitDeclined', summary: `${c.actor.name} recorded that ${decline.customerName} declined ${a.plan.name} visit ${v.index + 1} (due ${v.due}) by ${decline.method}: ${decline.reason}`, data: { index: v.index, due: v.due, method: decline.method } })
      return row
    }
  }
}

/** The plan's inspection forms copied onto a job booked under the agreement, besides the service's own. */
export const planForms = (s: State, a: Row, already: { formId: string }[]) => (a.plan.formIds as string[]).filter(id => !already.some(f => f.formId === id)).map(id => s.forms.find(f => f.id === id)).filter((f): f is Row => !!f && !f.archived)
  .map(f => ({ id: newId(), formId: f.id, formVersion: f.version, name: f.name, questions: f.questions, equipmentId: null }))

