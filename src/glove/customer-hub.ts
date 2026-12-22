import { allow } from './access'
import { optionsOf } from './commands/quotes'
import { event, fail, type Row, type State } from './model'
import { pricedOf } from './money'
import type { Handler } from './commands/types'

/** Preparatory owner inspection only. This is never a customer credential or sign-in. */
export const customerHub: Handler = async (c, type, p) => {
  if (type !== 'customer.hubPreview') return undefined
  allow(c.actor, type)
  if (Object.keys(p).some(k => k !== 'customerId')) fail('INPUT', 'Choose one customer only.', null, 400)
  const customer = c.s.customers.find(r => r.id === p.customerId) ?? fail('NOT_FOUND', 'Customer preview unavailable', null, 404)
  if (customer.mergedInto || customer.erasedAt) fail('NOT_FOUND', 'Customer preview unavailable', null, 404)
  const s = c.s, scope = customerHubScope(s, customer.id), { siteIds, jobIds } = scope
  const result = {
    mode: 'owner-preview',
    actions: { signIn: false, approve: false, pay: false, requestWork: false, renew: false, updateCard: false },
    ...customerHubProjection(s, customer, undefined, scope),
    reports: s.serviceReports.filter(r => r.customerId === customer.id && jobIds.has(r.jobId) && siteIds.has(r.siteId)).map(r => ({ id: r.id, title: r.snapshot.job.title, completedAt: r.snapshot.visit.completedAt, summary: r.snapshot.summary })),
    equipment: s.equipment.filter(r => siteIds.has(r.siteId)).map(r => ({ id: r.id, siteId: r.siteId, type: r.type, make: r.make, model: r.model, installedOn: r.installedOn })),
    agreements: s.agreements.filter(r => r.customerId === customer.id && siteIds.has(r.siteId)).map(r => ({ id: r.id, name: r.plan.name, startDate: r.startDate, endDate: r.endDate, endedAt: r.endedAt })),
  }
  event(c, { jobId: null, subjectKind: 'customer', subjectId: customer.id, kind: 'hub.previewed', summary: 'Owner inspected proposed hub content; no customer access, payment or send enabled', data: { customerId: customer.id, mode: 'owner-preview' } })
  return result
}

function customerHubScope(s: State, customerId: string) {
  const siteIds = new Set(s.sites.filter(r => r.customerId === customerId && !r.erasedAt).map(s => s.id))
  const jobs = s.jobs.filter(r => r.customerId === customerId && siteIds.has(r.siteId) && !r.erasedAt)
  return { siteIds, jobs, jobIds: new Set(jobs.map(j => j.id)) }
}

export function customerHubProjection(s: State, customer: Row, upcomingFrom?: string, scope = customerHubScope(s, customer.id)) {
  const { siteIds, jobs, jobIds } = scope
  const quoteRows = s.quotes.filter(r => r.customerId === customer.id && !r.erasedAt && siteIds.has(r.siteId) && ['sent', 'accepted', 'declined'].includes(r.status) && r.revisions.at(-1)?.approval)
  const invoiceRows = s.invoices.filter(r => r.customerId === customer.id && !r.erasedAt && jobIds.has(r.jobId) && ['approved', 'exported'].includes(r.status))
  const line = (l: Row) => ({ description: l.description, customerDescription: l.customerDescription ?? s.services.find(item => item.id === l.serviceId)?.description ?? '', quantity: l.quantity, ...pricedOf(l) })
  const totals = (r: Row) => ({ currency: r.currency ?? s.business[0]?.currency, subtotal: r.subtotal, tax: r.gst, total: r.total })
  const quotes = quoteRows.map(q => {
    const r = q.revisions.at(-1)
    const option = (o: Record<string, any>) => ({ id: o.id, name: o.name, lines: (o.lines as Row[]).map(line), totals: totals(o.totals) })
    // A decided quote keeps the customer's actual choice, including add-ons.
    // Revision lines and totals otherwise describe only its first option.
    const accepted = q.status === 'accepted' ? q.acceptance : null
    return {
      id: q.id, number: q.number, title: q.title, revision: r.n, status: q.status,
      lines: ((accepted?.lines ?? r.lines) as Row[]).map(line), totals: totals(accepted?.totals ?? r.totals),
      options: optionsOf(r).map(option), addOns: ((r.addOns ?? []) as Row[]).map(option),
    }
  })
  const invoices = invoiceRows.flatMap(i => {
    const r = i.revisions.at(-1)
    return r?.approval ? [{ id: i.id, number: i.number, revision: r.n, status: i.status, dates: i.dates ?? null, lines: (r.lines as Row[]).map(line), totals: totals(r.totals) }] : []
  })
  const visibleInvoiceIds = new Set(invoices.map(i => i.id))
  const visits = s.visits.filter(v => jobIds.has(v.jobId) && v.status !== 'cancelled')
  const schedule = upcomingFrom === undefined ? visits : visits
    .filter(v => !v.erasedAt && v.status === 'booked' && v.startAt >= upcomingFrom)
    .sort((a, b) => a.startAt.localeCompare(b.startAt))
  return {
    customer: { id: customer.id, name: customer.name },
    quotes, invoices,
    visits: schedule.map(v => ({ id: v.id, jobId: v.jobId, title: jobs.find(j => j.id === v.jobId)!.title, status: v.status, date: v.local.date, start: v.local.start, end: v.local.end, timezone: v.local.timezone })),
    receipts: s.payments.filter(r => r.customerId === customer.id && !r.erasedAt && visibleInvoiceIds.has(r.invoiceId) && (!r.kind || r.kind === 'payment') && r.status === 'paid').map(r => ({ id: r.id, invoiceId: r.invoiceId, amount: r.amount, currency: r.currency, confirmedAt: r.confirmedAt })),
  }
}
