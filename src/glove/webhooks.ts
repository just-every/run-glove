import { createHmac } from 'node:crypto'
import { allow } from './access'
import { invoiceBalance } from './balances'
import { invoicePaid } from './payments'
import { recordBranch } from './branch-access'
import { event, fail, newId, oneOf, text, type Actor, type Context, type Row, type State } from './model'
import { postWebhook, resolveWebhook, webhookDestination } from './webhook-egress'
import type { Handler } from './commands/types'

const webhookTypes = ['visit.booked', 'invoice.paid'] as const
export type WebhookType = typeof webhookTypes[number]
export type WebhookState = Awaited<ReturnType<typeof webhookState>>

const maxAttempts = 6
const retryMinutes = [15, 30, 60, 120, 240]
const afterMinutes = (at: string, minutes: number) => new Date(Date.parse(at) + minutes * 60_000).toISOString()

export const webhookOwner = (actor: Actor) => actor.role === 'owner' && !!actor.sessionId && !actor.branch && !actor.token

export const webhookCommands: Handler = async (c, type, p, db) => {
  if (type !== 'webhook.subscribe' && type !== 'webhook.disable') return
  allow(c.actor, type)
  if (!webhookOwner(c.actor)) fail('FORBIDDEN', 'An Owner without branch limits must sign in to manage webhooks.', null, 403)

  if (type === 'webhook.disable') {
    const id = text(p.subscriptionId, 'subscriptionId', { max: 100 })
    if (!(await db.prepare('SELECT 1 FROM glove_webhook_subscriptions WHERE id=? AND disabled_at IS NULL').bind(id).first())) fail('NOT_FOUND', 'Choose an active webhook subscription.', null, 404)
    c.sql.push(
      { sql: "UPDATE glove_webhook_subscriptions SET disabled_at=?,signing_secret=NULL,endpoint=origin WHERE id=?", params: [c.now, id] },
      { sql: "UPDATE glove_webhook_attempts SET outcome='unconfirmed' WHERE outcome='sending' AND delivery_id IN (SELECT id FROM glove_webhook_deliveries WHERE subscription_id=?)", params: [id] },
      { sql: "UPDATE glove_webhook_deliveries SET state='disabled',due_at=NULL,lease_id=NULL WHERE subscription_id=? AND due_at IS NOT NULL", params: [id] },
    )
    event(c, { jobId: null, subjectKind: 'webhook', subjectId: id, kind: 'webhook.disabled', summary: `${c.actor.name} disabled a webhook subscription`, data: null })
    return { id, disabledAt: c.now }
  }

  const name = text(p.name, 'name', { max: 80 })
  const url = webhookDestination(text(p.endpoint, 'endpoint', { max: 2048 })) ??
    fail('INPUT', 'Use a public HTTPS hostname on port 443 without URL credentials or a fragment.', { field: 'endpoint' }, 400)
  if (!Array.isArray(p.events) || !p.events.length || p.events.length > webhookTypes.length) fail('INPUT', 'Choose at least one webhook event.', { field: 'events' }, 400)
  const events = [...new Set((p.events as unknown[]).map(value => oneOf(value, webhookTypes, 'events')))]
  const branchId = p.branchId ?? null
  if (branchId !== null && branchId !== 'main' && !c.s.branches.some(branch => branch.id === branchId)) fail('INPUT', 'Choose one of your branches or every branch.', { field: 'branchId' }, 400)
  const active = await db.prepare('SELECT COUNT(*) AS n FROM glove_webhook_subscriptions WHERE disabled_at IS NULL').first<number>('n')
  if ((active ?? 0) >= 25) fail('WEBHOOK_LIMIT', 'Disable an existing subscription before adding another.')

  const id = newId()
  const random = crypto.getRandomValues(new Uint8Array(32))
  const signingSecret = 'whsec_' + btoa(String.fromCharCode(...random)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  c.sql.push({ sql: 'INSERT INTO glove_webhook_subscriptions(id,name,endpoint,origin,event_types,branch_id,signing_secret,created_at) VALUES(?,?,?,?,?,?,?,?)', params: [id, name, url.href, url.origin, JSON.stringify(events), branchId, signingSecret, c.now] })
  event(c, { jobId: null, subjectKind: 'webhook', subjectId: id, kind: 'webhook.subscribed', summary: `${c.actor.name} added a webhook subscription`, data: { events, branchId } })
  c.reveal = { signingSecret }
  return { id, name, origin: url.origin, events, branchId, createdAt: c.now }
}

type Subscription = { id: string; name: string; origin: string; branchId: string | null; eventTypes: string; createdAt: string; disabledAt: string | null }
type Attempt = { attempt: number; at: string; outcome: string; httpStatus: number | null }
type LogRow = { id: number; subscriptionId: string; name: string; eventId: string; type: WebhookType; at: string; state: string; nextAttemptAt: string | null; history: string }

/** Owner projection. Neither the endpoint path/query nor secret enters state. */
export async function webhookState(db: D1Database) {
  const [subscriptions, deliveries] = await db.batch([
    db.prepare('SELECT id,name,origin,branch_id AS branchId,event_types AS eventTypes,created_at AS createdAt,disabled_at AS disabledAt FROM glove_webhook_subscriptions ORDER BY disabled_at IS NOT NULL,created_at DESC,id LIMIT 100'),
    db.prepare(`SELECT d.id,s.name,d.subscription_id AS subscriptionId,d.event_id AS eventId,d.event_type AS type,d.created_at AS at,d.state,
      CASE WHEN d.state='retrying' THEN d.due_at END AS nextAttemptAt,
      (SELECT json_group_array(json_object('attempt',attempt,'at',started_at,'outcome',outcome,'httpStatus',http_status))
        FROM (SELECT * FROM glove_webhook_attempts WHERE delivery_id=d.id ORDER BY attempt DESC)) AS history
      FROM glove_webhook_deliveries d JOIN glove_webhook_subscriptions s ON s.id=d.subscription_id ORDER BY d.id DESC LIMIT 50`),
  ])
  return {
    webhookSubscriptions: (subscriptions.results as Subscription[]).map(({ eventTypes, ...row }) => ({ ...row, events: JSON.parse(eventTypes) as WebhookType[] })),
    webhookDeliveries: (deliveries.results as LogRow[]).map(({ history, ...row }) => ({ ...row, attempts: JSON.parse(history) as Attempt[] })),
  }
}

function enqueue(c: Context, type: WebhookType, row: Row, data: Record<string, unknown>) {
  const id = newId(), branchId = recordBranch(c.s, row) ?? 'main'
  const body = JSON.stringify({ id, type, occurredAt: c.now, data })
  return {
    sql: `INSERT INTO glove_webhook_deliveries(subscription_id,event_id,event_type,body,created_at,due_at)
      SELECT s.id,?,?,?,?,? FROM glove_webhook_subscriptions s
      WHERE s.disabled_at IS NULL AND (s.branch_id IS NULL OR s.branch_id=?)
      AND EXISTS (SELECT 1 FROM json_each(s.event_types) WHERE value=?)`,
    params: [id, type, body, c.now, c.now, branchId, type],
  }
}

/** Commit events in the same D1 transaction as the operational changes. */
export function webhookWrites(c: Context, before: State, type: string): Context['sql'] {
  if (c.privacy) return [{
    sql: `UPDATE glove_webhook_deliveries SET body='{}',state=CASE WHEN due_at IS NULL THEN state ELSE 'withdrawn' END,due_at=NULL,lease_id=NULL
      WHERE EXISTS (SELECT 1 FROM json_each(?) WHERE value IN (json_extract(body,'$.data.visitId'),json_extract(body,'$.data.invoiceId'),json_extract(body,'$.data.jobId')))`,
    params: [JSON.stringify(c.privacy.ids)],
  }, {
    sql: `UPDATE glove_webhook_attempts SET outcome='unconfirmed' WHERE outcome='sending' AND delivery_id IN
      (SELECT id FROM glove_webhook_deliveries WHERE state='withdrawn')`,
    params: [],
  }]
  if (type.startsWith('import.')) return []
  const writes: Context['sql'] = []
  const previousVisits = new Set(before.visits.map(visit => visit.id))
  for (const visit of c.s.visits) {
    if (visit.status !== 'booked' || previousVisits.has(visit.id)) continue
    writes.push(enqueue(c, 'visit.booked', visit, { visitId: visit.id, jobId: visit.jobId, startAt: visit.startAt, endAt: visit.endAt }))
  }

  const previousInvoices = new Map(before.invoices.map(invoice => [invoice.id, invoice]))
  const affected = new Set(c.s.invoices.filter(invoice => previousInvoices.get(invoice.id)?.version !== invoice.version).map(invoice => invoice.id))
  const previousPayments = new Map(before.payments.map(payment => [payment.id, payment]))
  const noteEffects = (payment: Row) => {
    for (const effect of payment.effects ?? []) {
      const id = effect.invoiceId ?? payment.invoiceId
      if (typeof id === 'string') affected.add(id)
    }
  }
  for (const payment of c.s.payments) {
    const previous = previousPayments.get(payment.id)
    if (previous?.version === payment.version) continue
    noteEffects(payment)
    if (previous) noteEffects(previous)
  }
  for (const invoice of c.s.invoices) {
    if (invoice.erasedAt || !affected.has(invoice.id)) continue
    const previous = previousInvoices.get(invoice.id)
    const wasDue = previous ? invoiceBalance(before, previous) : null
    const isDue = invoiceBalance(c.s, invoice)
    // A previously unpaid invoice can settle at approval if it already holds a deposit.
    if ((wasDue === null || wasDue > 0) && isDue !== null && isDue <= 0 && invoicePaid(c.s, invoice.id) > 0) {
      writes.push(enqueue(c, 'invoice.paid', invoice, { invoiceId: invoice.id, jobId: invoice.jobId ?? null }))
    }
  }
  return writes
}

type Work = { id: number; body: string; attempts: number }
type Result = { outcome: 'delivered' | 'dns' | 'http' | 'network' | 'refused'; httpStatus?: number }
type Target = { endpoint: string; signing_secret: string }

async function deliver(db: D1Database, work: Work, lease: string): Promise<Result | null> {
  const currentTarget = () => db.prepare(`SELECT s.endpoint,s.signing_secret FROM glove_webhook_deliveries d
    JOIN glove_webhook_subscriptions s ON s.id=d.subscription_id WHERE d.id=? AND d.lease_id=? AND s.disabled_at IS NULL`).bind(work.id, lease).first<Target>()
  const target = await currentTarget()
  if (!target) return null
  const url = webhookDestination(target.endpoint)
  if (!url) return { outcome: 'refused' }
  const resolution = await resolveWebhook(url.hostname)
  if (resolution.status !== 'resolved') return { outcome: resolution.status }
  if (!await currentTarget()) return null
  const timestamp = String(Math.floor(Date.now() / 1_000))
  const signature = createHmac('sha256', target.signing_secret).update(`${timestamp}.${work.body}`).digest('hex')
  const address = resolution.addresses[work.attempts % resolution.addresses.length]
  try {
    const httpStatus = await postWebhook(url, address, work.body, timestamp, signature)
    return { outcome: httpStatus < 300 ? 'delivered' : 'http', httpStatus }
  } catch { return { outcome: 'network' } }
}

export async function deliverWebhooks(db: D1Database, at: string) {
  // A worker that stopped mid-send leaves an unknown outcome. A later claim
  // can recover it, with the same body and id and within the attempt budget.
  await db.batch([
    db.prepare(`UPDATE glove_webhook_attempts SET outcome='unconfirmed' WHERE outcome='sending' AND delivery_id IN
      (SELECT id FROM glove_webhook_deliveries WHERE state='sending' AND due_at<=? AND attempts>=?)`).bind(at, maxAttempts),
    db.prepare("UPDATE glove_webhook_deliveries SET state='failed',due_at=NULL,lease_id=NULL WHERE state='sending' AND due_at<=? AND attempts>=?").bind(at, maxAttempts),
  ])
  const pending = (await db.prepare('SELECT id,body,attempts FROM glove_webhook_deliveries WHERE due_at<=? ORDER BY due_at,id LIMIT 12').bind(at).all<Work>()).results
  for (const work of pending) {
    const lease = newId(), attempt = work.attempts + 1
    const [claim] = await db.batch([
      db.prepare(`UPDATE glove_webhook_deliveries SET state='sending',due_at=?,lease_id=?,attempts=?
        WHERE id=? AND due_at<=? AND attempts=? AND attempts<?`).bind(afterMinutes(at, 2), lease, attempt, work.id, at, work.attempts, maxAttempts),
      db.prepare(`UPDATE glove_webhook_attempts SET outcome='unconfirmed' WHERE delivery_id=? AND outcome='sending'
        AND EXISTS (SELECT 1 FROM glove_webhook_deliveries WHERE id=? AND lease_id=?)`).bind(work.id, work.id, lease),
      db.prepare(`INSERT INTO glove_webhook_attempts(delivery_id,attempt,started_at,outcome)
        SELECT id,attempts,?,'sending' FROM glove_webhook_deliveries WHERE id=? AND lease_id=?`).bind(at, work.id, lease),
    ])
    if (!claim.meta.changes) continue
    const result = await deliver(db, work, lease)
    if (!result) continue
    const { outcome, httpStatus } = result
    const state = outcome === 'delivered' || outcome === 'refused' ? outcome : attempt < maxAttempts ? 'retrying' : 'failed'
    await db.batch([
      db.prepare(`UPDATE glove_webhook_attempts SET outcome=?,http_status=? WHERE delivery_id=? AND attempt=?
        AND EXISTS (SELECT 1 FROM glove_webhook_deliveries WHERE id=? AND lease_id=?)`).bind(outcome, httpStatus ?? null, work.id, attempt, work.id, lease),
      db.prepare('UPDATE glove_webhook_deliveries SET state=?,due_at=?,lease_id=NULL WHERE id=? AND lease_id=?')
        .bind(state, state === 'retrying' ? afterMinutes(at, retryMinutes[attempt - 1]) : null, work.id, lease),
    ])
  }
}
