import { bump, business, event, expectVersion, fail, find, newId, oneOf, text } from './model'
import { authority, roleSql } from './access'
import { invoiceBalance } from './balances'
import { branchZone } from './branches'
import { customerMailConnected, deliverMail, isAddress, queueEmail, requireOutboundMail } from './mail'
import { quoteEmailFooter } from './email-preferences'
import { commit, load } from './storage'
import { instant, localParts } from './time'
import type { Handler } from './commands/types'
import type { Actor, Context, State, Row } from './model'
import type { Bindings } from '../auth.server'

const dayMs = 86_400_000
const inEmailHours = (time: string) => time >= '08:00' && time < '18:00'
const sendTimeFormat = /^(?:0[89]|1[0-7]):(?:00|15|30|45)$/
const jobInvoices = (s: State, job: Row) => s.invoices.filter(i => i.jobId === job.id && !i.erasedAt)
const jobVisits = (s: State, job: Row) => s.visits.filter(v => v.jobId === job.id && v.status !== 'cancelled')

export function reviewWorkReady(s: State, job: Row) {
  const invoices = jobInvoices(s, job), visits = jobVisits(s, job)
  return !job.erasedAt && ['completed', 'invoiced'].includes(job.status) &&
    visits.length > 0 && visits.every(v => v.status === 'completed') &&
    invoices.some(i => !i.progress || i.progress.final) && invoices.every(i => (invoiceBalance(s, i) ?? 1) <= 0)
}

function contactReason(customer: Row | undefined) {
  if (!customer || customer.erasedAt || customer.mergedInto || customer.doNotContact || customer.marketingOptOut || (customer.tags ?? []).some((t: string) => t.toLowerCase() === 'do not contact')) return 'opted out'
  const consent = customer.automaticEmail?.reviews
  return !consent?.enabled || consent.address !== customer.email || !isAddress(customer.email) ? 'no current review-email consent' : null
}

function reviewPeriodEnd(s: State, customerId: string, days: number, excluding?: string) {
  // Merging a duplicate moves its jobs but retains the original message records.
  const jobs = new Set(s.jobs.filter(job => job.customerId === customerId).map(job => job.id))
  let end = -Infinity
  for (const m of s.messages) {
    if (m.kind === 'reviewRequest' && m.id !== excluding && (m.customerId === customerId || jobs.has(m.jobId))) {
      end = Math.max(end, Date.parse(m.createdAt) + days * dayMs)
    }
  }
  return end
}

export function reviewReason(s: State, job: Row, now: string, excluding?: string) {
  const config = business(s).reviewRequests
  if (!config?.enabled) return 'disabled'
  const reason = contactReason(s.customers.find(customer => customer.id === job.customerId))
  if (reason) return reason
  if (!reviewWorkReady(s, job)) return 'job must be complete and paid'
  if (Date.parse(now) < reviewPeriodEnd(s, job.customerId, config.periodDays, excluding)) return 'period already requested'
  return inEmailHours(localParts(now, branchZone(s, job)).time) ? null : 'outside review email hours'
}

function queueReview(c: Context, job: Row, customer: Row) {
  const b = business(c.s), config = b.reviewRequests
  return queueEmail(c, { kind: 'reviewRequest', subjectKind: 'job', subjectId: job.id, jobId: job.id, customerId: customer.id, to: customer.email, subject: `${b.name}: review request`, label: 'review request', text: `${config.template}\n${config.url}` + quoteEmailFooter(c, customer.id, customer.email, 'reviews') })
}

export const reviewRequests: Handler = async (c, type, p, db) => {
  if (!['review.configure', 'review.consent', 'review.request'].includes(type)) return
  if (c.actor.role !== 'owner' || c.actor.branch || c.actor.token) fail('FORBIDDEN', 'Only the unscoped signed-in owner manages review requests.', null, 403)
  const b = business(c.s)
  if (type === 'review.configure') {
    expectVersion(b, p.version)
    if (typeof p.enabled !== 'boolean') fail('INPUT', 'Choose whether review requests are enabled.', null, 400)
    if (!p.enabled) {
      event(c, { jobId: null, subjectKind: 'business', subjectId: b.id, kind: type, summary: 'Owner disabled review requests', data: null })
      return bump(c.s, 'business', b, { reviewRequests: { ...b.reviewRequests, enabled: false, automatic: null } })
    }
    if (p.approved !== true) fail('CONSENT', 'Explicitly approve the same request for every customer.', null, 400)
    if (!Number.isInteger(p.periodDays) || p.periodDays < 1 || p.periodDays > 3650) fail('INPUT', 'Choose a period from 1 to 3650 days.', null, 400)
    const trigger = oneOf(p.trigger, ['completion', 'payment'], 'Review trigger')
    if (p.automatic !== undefined && typeof p.automatic !== 'boolean') fail('INPUT', 'Choose whether review email sends automatically.', null, 400)
    if (p.automatic && (typeof p.sendTime !== 'string' || !sendTimeFormat.test(p.sendTime))) fail('INPUT', 'Choose a review send time from 08:00 to 17:45 in 15-minute steps.', null, 400)
    let url: URL
    try { url = new URL(text(p.url, 'url', { max: 1000 })) } catch { return fail('INPUT', 'Use a valid Google review link.', null, 400) }
    if (url.protocol !== 'https:' || !['search.google.com', 'g.page'].includes(url.hostname) || url.username || url.password || url.hash) fail('INPUT', 'Use the Google review link without credentials or a fragment.', null, 400)
    const template = text(p.template, 'template', { max: 2000 })
    if (/https?:|www\.|[<>{}]/i.test(template)) fail('INPUT', 'Use one plain-text request, without links or merge fields.', null, 400)
    const address = p.postalAddress === undefined ? b.address?.trim() : text(p.postalAddress, 'postalAddress', { max: 1000 })
    if (!address) fail('POSTAL_ADDRESS', 'Record the business postal address first.', null, 409)
    const previous = b.reviewRequests
    const automatic = p.automatic === true ? {
      sendTime: p.sendTime,
      since: previous?.enabled && previous.trigger === trigger ? previous.automatic?.since ?? c.now : c.now,
      by: c.actor.id,
    } : null
    event(c, { jobId: null, subjectKind: 'business', subjectId: b.id, kind: type, summary: automatic ? 'Owner approved automatic review email' : 'Owner approved manual review email', data: { trigger, periodDays: p.periodDays, sendTime: automatic?.sendTime ?? null } })
    return bump(c.s, 'business', b, { address, reviewRequests: { enabled: true, periodDays: p.periodDays, trigger, url: url.toString(), template, automatic } })
  }
  if (type === 'review.consent') {
    const customer = find(c.s, 'customers', p.customerId); expectVersion(customer, p.version)
    if (typeof p.enabled !== 'boolean') fail('INPUT', 'Choose whether this customer permits review email.', null, 400)
    if (p.enabled && p.address !== undefined && p.address !== customer.email) fail('STALE', 'The customer email changed. Confirm permission for the current address before recording it.', null, 409)
    const reference = text(p.reference, 'reference', { max: 500 })
    event(c, { jobId: null, subjectKind: 'customer', subjectId: customer.id, kind: type, summary: 'Owner recorded review-email consent or withdrawal', data: { enabled: p.enabled } })
    return bump(c.s, 'customers', customer, { automaticEmail: { ...customer.automaticEmail, reviews: { enabled: p.enabled, address: customer.email, reference, at: c.now } } })
  }
  requireOutboundMail(c)
  const job = find(c.s, 'jobs', p.jobId), customer = find(c.s, 'customers', job.customerId)
  const confirmation = p.confirmation
  if (!confirmation || confirmation.businessVersion !== b.version || confirmation.customerVersion !== customer.version || confirmation.address !== customer.email) {
    fail('STALE', 'Review settings or customer details changed. Reload and confirm the current review request before sending.', null, 409)
  }
  const reason = reviewReason(c.s, job, c.now)
  if (reason) {
    event(c, { jobId: job.id, subjectKind: 'customer', subjectId: customer.id, kind: 'review.skipped', summary: `Review request not sent: ${reason}`, data: { reason } })
    return { sent: false, reason }
  }
  if (!await customerMailConnected(db, c.s)) fail('MAIL', 'The owner connects customer email before requesting a review.')
  const message = queueReview(c, job, customer)
  return { sent: true, messageId: message.id }
}

/** A trigger must occur after the owner enables it. The other milestone
 * can come first or later, but both must hold at the chosen send slot. */
function dueAt(s: State, job: Row, at: string, excluding?: string) {
  const b = business(s), config = b.reviewRequests, automatic = config?.automatic
  if (!config?.enabled || !automatic || !sendTimeFormat.test(automatic.sendTime) || !b.mail || !b.address?.trim()) return null
  if (contactReason(s.customers.find(c => c.id === job.customerId))) return null
  if (s.messages.some(m => m.kind === 'reviewRequest' && m.jobId === job.id && m.id !== excluding) || !reviewWorkReady(s, job)) return null

  const zone = branchZone(s, job), { date, time } = localParts(at, zone)
  if (time < automatic.sendTime || !inEmailHours(time)) return null
  const completedAt = [job.completedAt, ...jobVisits(s, job).map(v => v.completion?.receivedAt)].filter(Boolean).sort().at(-1)
  const invoices = jobInvoices(s, job), invoiceIds = new Set(invoices.map(i => i.id))
  const paidAt = [
    ...invoices.map(i => i.revisions.findLast((r: Row) => r.approval)?.approval.at),
    ...s.payments.filter(p => !p.erasedAt).flatMap(p => (p.effects ?? [])
      .filter((e: Row) => e.amountCents > 0 && invoiceIds.has(e.invoiceId ?? p.invoiceId)).map((e: Row) => e.at)),
  ].filter(Boolean).sort().at(-1)
  const triggeredAt = config.trigger === 'completion' ? completedAt : paidAt
  if (!triggeredAt || triggeredAt < automatic.since || !completedAt || !paidAt) return null
  const readyAt = completedAt > paidAt ? completedAt : paidAt
  if (readyAt > instant(date, automatic.sendTime, zone, 'Review send time')) return null
  // Jobs that qualified in an already-used customer period do not pile up
  // for a later send. A new job can qualify again once the period has elapsed.
  return Date.parse(readyAt) < reviewPeriodEnd(s, job.customerId, config.periodDays, excluding) ? null : readyAt
}

export function reviewDeliveryCheck(db: D1Database, c: Context) {
  return async (message: Row) => {
    if (message.kind !== 'reviewRequest') return true
    const current = await load(db), job = current.jobs.find(j => j.id === message.jobId)
    if (!job || job.customerId !== message.customerId ||
        current.business[0]?.version !== c.s.business[0]?.version ||
        current.customers.find(r => r.id === message.customerId)?.email !== message.to ||
        !current.messages.some(m => m.id === message.id && m.to === message.to)) return false
    const now = new Date().toISOString()
    const eligible = c.actor.reminderRun ? dueAt(current, job, now, message.id) !== null : reviewReason(current, job, now, message.id) === null
    if (!eligible || !await customerMailConnected(db, current)) return false
    const a = authority(c.actor)
    return !!await db.prepare(`SELECT 1 WHERE (${a.sql}) AND (SELECT version FROM glove_meta WHERE id=1)=?`).bind(...a.params, current.version).first()
  }
}

/** Reserve through the versioned command store, then send through customer mail once. */
export async function runReviewRequests(env: Bindings, at: string) {
  if (env.MAIL_PROVIDER === 'none') return
  const db = env.DB
  for (let count = 0; count < 50; count++) {
    const before = await load(db), b = before.business[0], id = b?.reviewRequests?.automatic?.by
    if (!b?.reviewRequests?.enabled || !id || !await customerMailConnected(db, before)) return
    const owner = await db.prepare(`SELECT display_name AS name,version,${roleSql('?')} AS role FROM oa_operators WHERE id=? AND status='active'`).bind(id, id, id).first<{ name: string; version: number; role: string }>()
    const limit = before.branchAccess.find(r => r.id === id)
    if (!owner || owner.role !== 'owner' || (limit && limit.limited !== false)) return
    const candidate = before.jobs.map(job => ({ job, readyAt: dueAt(before, job, at) }))
      .filter(({ readyAt }) => readyAt !== null).sort((a, z) => a.readyAt!.localeCompare(z.readyAt!))[0]
    if (!candidate) return
    const { job } = candidate, customer = find(before, 'customers', job.customerId)
    const actor: Actor = { id, name: owner.name, role: 'owner', sessionId: '', operatorVersion: owner.version, branchRevision: limit?.version ?? 0, reminderRun: true }
    const c: Context = { s: structuredClone(before), actor, now: new Date().toISOString(), commandId: newId(), events: [], files: [], sql: [], origin: new URL(env.AUTH_ORIGIN).origin }
    if (!dueAt(before, job, c.now)) return
    const message = queueReview(c, job, customer)
    event(c, { jobId: job.id, subjectKind: 'message', subjectId: message.id, kind: 'review.automatic', summary: 'Scheduled review email reserved under the owner’s settings', data: { trigger: b.reviewRequests.trigger, sendTime: b.reviewRequests.automatic.sendTime } })
    try { await commit(db, c, before, 'review.automatic', c.commandId, { messageId: message.id }) }
    catch (error) { if ((await load(db)).version !== before.version) continue; throw error }
    await deliverMail(db, c, reviewDeliveryCheck(db, c))
  }
}
