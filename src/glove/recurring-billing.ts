import { allow } from './access'
import { branchZone } from './branches'
import { gstRate } from './currency'
import { addCalendarDays, calendarDate } from './receivables'
import { lines, type Line } from './money'
import { automatically, bump, event, expectVersion, fail, find, newId, oneOf, Problem, put, text, type Context, type Row, type State } from './model'
import { ruleSetter } from './standing-rule'
import { localParts } from './time'
import { billableCaptures, invoices, prepareRecurringInvoice, suggested } from './commands/invoices'
import { expenseLines } from './commands/expenses'
import type { Handler } from './commands/types'

// PLAN-005, PLAN-012, PLAN-013's draft/reminder slice. Billing identity survives rule changes,
// retries and concurrent command/cron passes; storage's version guard commits
// that identity and its invoice/reminder together. This module never sends or charges.
export const billingModes = ['per-visit', 'fixed-monthly', 'fixed-after-visit', 'on-close', 'as-needed'] as const
/** Who sets a rule. The id is the owner's in either case: the scheduled pass checks that owner before it uses the rule. */
const setter = ({ actor }: Context) => actor.agentDoor
  ? { id: actor.id, name: actor.name, role: 'agent', agent: { id: actor.agentDoor.agentId, name: actor.agentDoor.agentName }, yes: actor.agentDoor.approvers.map(({ id, name }) => ({ id, name })) }
  : { id: actor.id, name: actor.name, role: actor.role }
const day = (c: Context, job: Row) => localParts(c.now, branchZone(c.s, job)).date
const monthStart = (date: string) => `${date.slice(0, 7)}-01`
const nextMonth = (date: string) => { const d = new Date(`${monthStart(date)}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10) }
const monthEnd = (date: string) => addCalendarDays(nextMonth(date), -1)
const revisions = (job: Row): Row[] => job.series?.billing?.revisions ?? []
const effective = (job: Row, date: string): Row | undefined => revisions(job).filter(r => r.from <= date).at(-1)

/** Owner pricing is explicit; dispatcher scheduling never grants money authority. */
export function configureBilling(c: Context, job: Row, input: any, from: string, reason = '') {
  if (c.actor.role !== 'owner' || c.actor.token) fail('FORBIDDEN', 'A signed-in owner sets recurring prices, pauses and auto-approval.', null, 403)
  if (!job.series) fail('NOT_SERIES', 'Make this job repeat before setting its invoicing rule.')
  calendarDate(from)
  if (from < day(c, job) || from < job.series.revisions[0].from || (revisions(job).at(-1)?.from ?? '') > from) fail('BILLING_DATE', 'Choose today or a later date, on or after the series start and its last billing change. Past billing is kept.')
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INPUT', 'Give a billing rule.', null, 400)
  const mode = oneOf(input.mode, billingModes, 'billing.mode'), fixed = mode.startsWith('fixed-')
  for (const flag of ['paused', 'autoApprove']) if (input[flag] !== undefined && typeof input[flag] !== 'boolean') fail('INPUT', `billing.${flag} is true or false.`, null, 400)
  if (input.autoApprove && !fixed) fail('INPUT', 'Only fixed invoices may have owner auto-approval.', null, 400)
  const sourceLines = input.lines ?? job.lines
  const priceLines = mode === 'as-needed' || (!fixed && Array.isArray(sourceLines) && !sourceLines.length) ? [] : lines(sourceLines, 'billing.lines', gstRate(c.s.business[0]?.currency))
  if (priceLines.some(l => l.discount)) fail('INPUT', 'Use non-negative recurring price lines.', null, 400)
  const rule = { n: (revisions(job).at(-1)?.n ?? 0) + 1, from, mode, lines: priceLines, discount: fixed ? null : structuredClone(job.discount ?? null), paused: input.paused === true, autoApprove: input.autoApprove === true, by: setter(c), at: c.now }
  const row = bump(c.s, 'jobs', job, { series: { ...job.series, billing: { ...job.series.billing, revisions: [...revisions(job), rule], missed: job.series.billing?.missed ?? [] } } })
  event(c, { jobId: job.id, subjectKind: 'job', subjectId: job.id, kind: 'series.billingChanged', summary: `${c.actor.name} set ${job.number} billing to ${mode} from ${from}${rule.paused ? ', paused' : ''}${rule.autoApprove ? ', with automatic approval of its fixed invoices' : ', drafts require approval'}${reason ? `: ${reason}` : ''}`, data: { ruleRevision: rule.n, from, mode, paused: rule.paused, autoApprove: rule.autoApprove, reason } })
  return row
}

type Due = { jobId: string; number: string; key: string; dueDate: string; mode: string; rule: Row; visitId?: string; periodStart?: string; periodEnd?: string }

const visitModes = ['per-visit', 'fixed-after-visit'], monthModes = ['fixed-monthly', 'as-needed']
const finishedVisits = (s: State, job: Row) => s.visits.filter(v => v.jobId === job.id && v.status === 'completed' && !v.completion?.imported)
/** The branch-local date a finished visit is billed under. */
export const finishedOn = (s: State, job: Row, visit: Row) => localParts(visit.completion.receivedAt, branchZone(s, job)).date
/** The on-close rule in force when the job closed, or now while it is open. */
const closingRule = (s: State, job: Row, at: string) => {
  const rule = effective(job, localParts(job.completedAt ?? at, branchZone(s, job)).date)
  return rule?.mode === 'on-close' && !(job.completedAt < rule.at) ? rule : undefined
}
const billedDate = (visit: Row): string => visit.series?.occurrence ?? visit.local.date
/** The rule that bills a finished visit. Rules apply forward, never to a visit finished before its rule. A paused or
 * as-needed rule, and a monthly or on-close one replaced or paused before its month or its job closed, bills nothing,
 * so its visits are left to a person. */
const visitRule = (s: State, job: Row, visit: Row, at: string) => {
  const date = billedDate(visit), rule = effective(job, date)
  if (!rule || rule.paused || rule.mode === 'as-needed') return undefined
  if (visitModes.includes(rule.mode)) return visit.completion?.receivedAt >= rule.at ? rule : undefined
  if (rule.mode === 'on-close') { const closing = closingRule(s, job, at); return closing && !(closing.paused && job.completedAt) ? rule : undefined }
  const month = effective(job, monthEnd(date))!
  return month.mode === 'fixed-monthly' && !month.paused && !(job.series.until && monthStart(date) > job.series.until) ? rule : undefined
}
/** A monthly or closing invoice already carries the visit, whatever rule was set after it. */
const carried = (job: Row, visit: Row, invoice: Row) => {
  const { visitId, periodStart, periodEnd, ruleRevision } = invoice.recurring, date = billedDate(visit)
  if (visitId) return false
  if (periodEnd) return periodStart <= date && date <= periodEnd
  return revisions(job).some(r => r.mode === 'on-close' && !r.paused && r.from <= date && r.n <= ruleRevision)
}
export const visitBillingKey = (job: Row, visit: Row) => `${job.id}:visit:${visit.id}`
/** One of the job's invoices bills this visit: its own, a monthly or closing one that carries it, or one for the whole job. */
export const billsVisit = (job: Row, visit: Row, invoice: Row) => !invoice.openingBalance && (!invoice.recurring || invoice.recurring.key === visitBillingKey(job, visit) || carried(job, visit, invoice))

/** Finished visits of a repeating job that no invoice carries, with the rule that will bill each, if one does. */
function openVisits(s: State, job: Row, at: string): { visit: Row; rule: Row | undefined }[] {
  const invoices = s.invoices.filter(i => i.jobId === job.id && !i.openingBalance)
  // A job-wide invoice or a contract billed in stages already covers every visit.
  if (!job.series || job.erasedAt || invoices.some(i => !i.recurring)) return []
  return finishedVisits(s, job).filter(v => !invoices.some(i => i.recurring.key === visitBillingKey(job, v) || carried(job, v, i))).map(visit => ({ visit, rule: visitRule(s, job, visit, at) }))
}
/** Those that no rule bills. Each is billed once, by invoice.prepare with its visitId. */
const unbilledVisits = (s: State, job: Row, at: string): Row[] => openVisits(s, job, at).filter(open => !open.rule).map(open => open.visit)

/** Whether a person may bill this finished visit now: no rule bills it, or its own per-visit rule tried and could not.
 * That draft and this one share the visit's key, so only one is ever made. */
export function visitToBill(s: State, job: Row, visit: Row, at: string): { missed: string | null } | undefined {
  const open = openVisits(s, job, at).find(o => o.visit.id === visit.id)
  if (!open) return undefined
  if (!open.rule) return { missed: null }
  const missed = (job.series.billing.missed ?? []).find((m: Row) => m.key === visitBillingKey(job, visit))
  return missed && visitModes.includes(open.rule.mode) ? { missed: missed.reason } : undefined
}

/** Why no rule bills the visit, so whoever reads the list can choose whether to bill it. */
const leftToPerson = (job: Row, visit: Row) => {
  const rule = effective(job, billedDate(visit))
  if (!revisions(job).length) return 'This job has no invoicing rule.'
  if (!rule || visitModes.includes(rule.mode) && visit.completion.receivedAt < rule.at) return 'Finished before the invoicing rule applied.'
  if (rule.paused) return 'Invoicing was paused.'
  return rule.mode === 'as-needed' ? 'The office bills this job as needed.' : 'Its invoicing rule stopped before it billed.'
}
/** How one finished visit is billed now. `invoice` already carries it. `mode` is the rule that bills it, with `on` the day a
 * monthly rule does and `missed` why the rule could not price it. Otherwise nothing bills it and `left` says why;
 * `unruled` is a visit no rule was ever set for, rather than one the owner's rule leaves to the office. */
export type VisitBilling = { invoice?: Row; mode?: string; on?: string; missed?: string; left?: string; unruled?: boolean }
export function visitBilling(s: State, job: Row, visit: Row, at: string): VisitBilling {
  const invoice = s.invoices.find(i => i.jobId === job.id && billsVisit(job, visit, i))
  if (invoice) return { invoice }
  const rule = visitRule(s, job, visit, at), date = billedDate(visit)
  if (!rule) return { left: leftToPerson(job, visit), unruled: !effective(job, date) }
  const on = rule.mode === 'fixed-monthly' ? monthEnd(date) : undefined
  const key = visitModes.includes(rule.mode) ? visitBillingKey(job, visit) : `${job.id}:${on ? `month:${on}` : 'close'}`
  return { mode: rule.mode, on, missed: (job.series.billing.missed ?? []).find((m: Row) => m.key === key)?.reason }
}
/** The finished visits of one job for a person or agent to bill, or not. */
export const visitsToBill = (s: State, job: Row, at: string) => unbilledVisits(s, job, at).map(v => ({ visitId: v.id as string, date: v.local.date as string, why: leftToPerson(job, v) }))

/** The same visits across jobs, also once the last one completed its job: a job-wide invoice prices the job's lines once, however many visits ran. */
export function unbilledVisitList(s: State, at: string) {
  return s.jobs.flatMap(job => visitsToBill(s, job, at).map(v => ({ jobId: job.id as string, number: job.number as string, title: job.title as string, customerId: job.customerId as string, ...v })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number))
}

/** All due occurrences, including ones already fulfilled; no reads write data. */
function occurrences(s: State, job: Row, at: string): Due[] {
  const rules = revisions(job)
  if (!rules.length || job.erasedAt) return []
  const today = localParts(at, branchZone(s, job)).date, out: Due[] = []
  const add = (rule: Row | undefined, key: string, dueDate: string, detail: Partial<Due> = {}) => {
    if (!rule || rule.paused || dueDate > today) return
    out.push({ jobId: job.id, number: job.number, key: `${job.id}:${key}`, dueDate, mode: rule.mode, rule, ...detail })
  }
  // Monthly fixed prices and as-needed office reminders have an explicit
  // month-end schedule, independent of whether a visit took place.
  for (let first = monthStart(rules[0].from); first <= today; first = nextMonth(first)) {
    if (job.series.until && first > job.series.until) break
    const end = monthEnd(first), rule = effective(job, end)
    if (rule && monthModes.includes(rule.mode)) add(rule, `month:${end}`, end, { periodStart: first < rule.from ? rule.from : first, periodEnd: end })
  }
  for (const visit of finishedVisits(s, job)) {
    const rule = visitRule(s, job, visit, at)
    if (rule && visitModes.includes(rule.mode)) add(rule, `visit:${visit.id}`, finishedOn(s, job, visit), { visitId: visit.id })
  }
  if (job.completedAt && ['completed', 'invoiced'].includes(job.status)) {
    add(closingRule(s, job, at), 'close', localParts(job.completedAt, branchZone(s, job)).date)
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.key.localeCompare(b.key))
}

/** Captures the job's invoices already carry: a recurring draft names its own; an ordinary invoice prepared with default lines names the captures it priced. Explicit-line invoices, progress stages among them, claim none. */
export const claimedCaptures = (s: State, job: Row): string[] => s.invoices.filter(i => i.jobId === job.id).flatMap(i => [...(i.recurring?.captureIds ?? []), ...(i.capturesPriced ?? [])])

const fulfilled = (s: State, due: Due) => s.invoices.some(i => i.recurring?.key === due.key) || s.notices.some(n => n.recurringBillingKey === due.key)

/** Missed dates remain visible even if a scheduled pass has not run yet. */
export function recurringBillingDue(s: State, at: string) {
  return s.jobs.flatMap(job => occurrences(s, job, at).filter(due => !fulfilled(s, due)).map(({ rule: _rule, ...due }) => ({ ...due, reason: (job.series.billing.missed ?? []).find((m: Row) => m.key === due.key)?.reason ?? 'Billing date passed without an invoice or office reminder' })))
}

async function autoApprove(c: Context, invoice: Row, rule: Row) {
  // An agent works as its sponsor, who may be this very owner. Its call only drafts: the rule approves in the
  // scheduled pass, while the owner it is bound to still is one, so no approval is ever recorded as part of what an agent did.
  if (c.actor.agentDoor) return
  if (!rule.autoApprove || !invoice.recurring?.mode.startsWith('fixed-') || invoice.recurring.ruleRevision !== rule.n || c.actor.role !== 'owner' || c.actor.token || c.actor.id !== rule.by.id || invoice.status !== 'draft' || invoice.revisions.length !== 1) return
  // Nobody decides about this one invoice, so it does not carry a person's name as its approver: Glove follows the
  // standing rule, and the approval names that rule and who set it.
  const follow = () => followRule(c, invoice, rule)
  await (c.automatic ? follow() : automatically(c, follow))
}

async function followRule(c: Context, invoice: Row, rule: Row) {
  try {
    const approved = await invoices(c, 'invoice.approve', { invoiceId: invoice.id, version: invoice.version, revision: 1 }, undefined as never) as Row
    const approval = { ...approved.revisions.at(-1).approval, autoRule: { jobId: invoice.jobId, revision: rule.n, grantedBy: rule.by, grantedAt: rule.at } }
    bump(c.s, 'invoices', approved, { approvalAt: approval, autoApprovalRefused: null, revisions: [{ ...approved.revisions[0], approval }] })
    event(c, { jobId: invoice.jobId, subjectKind: 'invoice', subjectId: approved.id, kind: 'invoice.autoApproved', summary: `${approved.number} approved automatically under billing rule ${rule.n}, set by ${ruleSetter(rule.by)}`, data: { key: invoice.recurring.key, ruleRevision: rule.n, grantedBy: rule.by, grantedAt: rule.at } })
  } catch (error) {
    if (!(error instanceof Problem)) throw error
    if (invoice.autoApprovalRefused?.code === error.code) return
    bump(c.s, 'invoices', invoice, { autoApprovalRefused: { code: error.code, message: error.message, at: c.now } })
    event(c, { jobId: invoice.jobId, subjectKind: 'invoice', subjectId: invoice.id, kind: 'invoice.autoApprovalRefused', summary: `${invoice.number} remains proposed: ${error.message}`, data: { code: error.code, ruleRevision: rule.n } })
  }
}

/** Called inside the existing command/cron atomic context. No payment/send path. With `jobId`, only that job's billing. */
export async function generateRecurringBilling(c: Context, jobId?: string) {
  let prepared = 0, reminders = 0
  for (const job of c.s.jobs.filter(j => j.series?.billing && !j.erasedAt && (!jobId || j.id === jobId))) {
    for (const due of occurrences(c.s, job, c.now)) {
      if (fulfilled(c.s, due)) {
        const invoice = c.s.invoices.find(i => i.recurring?.key === due.key)
        if (invoice) await autoApprove(c, invoice, due.rule)
        continue
      }
      // A failed price/PO must not leave half an invoice or consume a number.
      const item: Context = { ...c, s: structuredClone(c.s), events: [...c.events], files: [...c.files], sql: [...c.sql] }
      try {
        const currentJob = find(item.s, 'jobs', job.id), rule = due.rule
        if (due.mode === 'as-needed') {
          put(item.s, 'notices', { id: newId(), version: 1, createdAt: c.now, to: ['owner', 'office'], jobId: job.id, recurringBillingKey: due.key, billingDate: due.dueDate, message: `${job.number}: review billing due ${due.dueDate}; as-needed rule, no invoice prepared` })
          event(item, { jobId: job.id, subjectKind: 'job', subjectId: job.id, kind: 'series.billingReminder', summary: `${job.number}: office billing reminder for ${due.dueDate}; no invoice prepared`, data: { key: due.key, ruleRevision: rule.n } })
          reminders++
        } else {
          const scoped = due.visitId ? { ...item, s: { ...item.s, expenses: item.s.expenses.filter(e => e.visitId === due.visitId) } } : item
          const extras = due.mode === 'per-visit' || due.mode === 'on-close' ? expenseLines(scoped, currentJob) : []
          const billedCaptures = claimedCaptures(item.s, currentJob)
          const captureIds = due.mode.startsWith('fixed-') ? [] : billableCaptures(item, currentJob, due.visitId, billedCaptures).map(x => x.id)
          const priced: Line[] = due.mode.startsWith('fixed-') ? rule.lines : lines([...suggested(item, currentJob, due.visitId, rule.lines, billedCaptures), ...extras.map(e => e.line)], 'lines', gstRate(item.s.business[0]?.currency))
          const metadata = { key: due.key, mode: due.mode, dueDate: due.dueDate, ruleRevision: rule.n, ruleBy: rule.by, captureIds, ...(due.visitId ? { visitId: due.visitId } : {}), ...(due.periodEnd ? { periodStart: due.periodStart, periodEnd: due.periodEnd, proposedIssuedOn: due.periodEnd } : {}) }
          const invoice = prepareRecurringInvoice(item, currentJob, priced, metadata, rule.discount)
          for (const extra of extras) bump(item.s, 'expenses', find(item.s, 'expenses', extra.expense.id), { invoiceId: invoice.id })
          await autoApprove(item, invoice, rule)
          prepared++
        }
        Object.assign(c, item)
      } catch (error) {
        if (!(error instanceof Problem)) throw error
        const currentJob = find(c.s, 'jobs', job.id), missed: Row[] = currentJob.series.billing.missed ?? []
        if (!missed.some(m => m.key === due.key && m.reason === error.message)) {
          bump(c.s, 'jobs', currentJob, { series: { ...currentJob.series, billing: { ...currentJob.series.billing, missed: [...missed.filter(m => m.key !== due.key), { key: due.key, dueDate: due.dueDate, reason: error.message, code: error.code, at: c.now }] } } })
          event(c, { jobId: job.id, subjectKind: 'job', subjectId: job.id, kind: 'series.billingMissed', summary: `${job.number}: billing due ${due.dueDate} needs office review: ${error.message}`, data: { key: due.key, code: error.code } })
        }
      }
    }
  }
  return { prepared, reminders, missed: recurringBillingDue(c.s, c.now) }
}

export const recurringBilling: Handler = async (c, type, p) => {
  if (type === 'series.billing') {
    allow(c.actor, type)
    const job = find(c.s, 'jobs', p.jobId); expectVersion(job, p.version)
    const reason = text(p.reason, 'reason', { max: 500 })
    return configureBilling(c, job, p.billing, calendarDate(p.from), reason)
  }
  if (type === 'series.billingRun') {
    allow(c.actor, type)
    const result = await generateRecurringBilling(c)
    event(c, { jobId: null, subjectKind: 'business', subjectId: c.s.business[0].id, kind: 'series.billingRun', summary: `${c.actor.name} checked recurring billing: ${result.prepared} drafts, ${result.reminders} office reminders`, data: { prepared: result.prepared, reminders: result.reminders, missed: result.missed.length } })
    return result
  }
}
