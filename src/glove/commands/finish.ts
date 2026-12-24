import { allow } from '../access'
import { branchZone } from '../branches'
import { bump, event, expectVersion, fail, find, text, type Context, type Row } from '../model'
import { generateRecurringBilling, visitBilling } from '../recurring-billing'
import { localParts } from '../time'
import { openChecklist } from './field'
import { prepare } from './invoices'
import { stopTimerOn } from './time'
import type { Handler } from './types'

// GLOVE-08, GLOVE-09: the office, or an agent working for it, marks work done and drafts its invoice in one step:
// job.finish the whole job with every visit that took place, visit.finish one visit and no other.
// The technician normally finishes a visit on their phone, with arrival, checklist and sign-off. This is for the work
// nobody finished there. It claims none of that evidence: the visit says who marked it done, no service report is made
// and the customer is told nothing. The technician may still record what they did; that then takes this one's place.

const who = (c: Context) => ({ id: c.actor.id, name: c.actor.name, role: c.actor.role })
const isOpen = (visit: Row) => ['booked', 'arrived'].includes(visit.status)
/** A visit from an old system may have nobody on it. */
const technicianOf = (c: Context, visit: Row) => visit.technicianId ? find(c.s, 'technicians', visit.technicianId) : null
const slotOf = ({ local }: Row) => `${local.date} ${local.start}`

/** Close the visits that already took place, or refuse when one is still to come. */
function closeVisits(c: Context, job: Row, note: string) {
  const today = localParts(c.now, branchZone(c.s, job)).date
  const open = c.s.visits.filter(v => v.jobId === job.id && isOpen(v))
  const later = open.filter(v => v.status === 'booked' && v.local.date > today)
  if (later.length) fail('VISITS_BOOKED', `${job.number} still has ${later.length === 1 ? 'a visit' : 'visits'} booked for ${later.map(v => v.local.date).join(', ')}. Cancel ${later.length === 1 ? 'it' : 'them'} if the work is done, then mark the job done.`, { visits: later.map(v => ({ visitId: v.id, date: v.local.date, start: v.local.start })) })
  return open.map(visit => {
    const tech = technicianOf(c, visit)
    const completion = { technicianId: tech?.id ?? null, deviceTime: c.now, receivedAt: c.now, summary: note, signoff: { customerPresent: false, absentReason: `Marked done at the office by ${c.actor.name}` }, jobComplete: true, office: who(c) }
    bump(c.s, 'visits', visit, { status: 'completed', completion })
    if (tech) stopTimerOn(c, tech, visit.id, c.now)
    event(c, { jobId: job.id, subjectKind: 'visit', subjectId: visit.id, kind: 'visit.markedDone', summary: `Visit ${slotOf(visit)}${tech ? ` for ${tech.name}` : ''} marked done at the office by ${c.actor.name}; no sign-off was recorded`, data: null })
    return visit.id as string
  })
}

function markDone(c: Context, job: Row, p: any) {
  const unrecorded = openChecklist(c.s, job).map(item => item.label as string)
  const reason = text(p.checklistReason, 'checklistReason', { optional: true, max: 500 })
  if (unrecorded.length && !reason) fail('CHECKLIST', 'Required checklist items are not recorded. Say in checklistReason why the job is done without them, such as who confirmed the work.', { open: unrecorded })
  const note = text(p.note, 'note', { optional: true, max: 4000 }) || `Marked done at the office by ${c.actor.name}`
  const visits = closeVisits(c, job, note)
  bump(c.s, 'jobs', job, { status: 'completed', completedAt: c.now, markedDone: { by: who(c), at: c.now, note, ...(unrecorded.length ? { unrecorded, reason } : {}) } })
  event(c, { jobId: job.id, subjectKind: 'job', subjectId: job.id, kind: 'job.completed', summary: `${job.number} marked done at the office by ${c.actor.name}; ready for invoice preparation${unrecorded.length ? `. Not recorded: ${unrecorded.join(', ')} (${reason})` : ''}`, data: { visits } })
}

/** Why this visit cannot be marked done here, before anything changes. */
function checkVisit(c: Context, job: Row, visit: Row, date: string) {
  const which = `The visit ${slotOf(visit)} on ${job.number}`
  if (visit.status === 'cancelled') fail('VISIT_STATE', `${which} was canceled: ${visit.cancelled?.reason || 'no reason was given'}. Nothing was recorded.`, { status: visit.status })
  if (visit.status === 'completed') {
    const { completion } = visit, invoice = visitBilling(c.s, job, visit, c.now).invoice
    fail('VISIT_FINISHED', `${which} is already finished${completion?.office ? `, marked done at the office by ${completion.office.name}` : ''}. Nothing was recorded now.`, { completedAt: completion?.receivedAt ?? null, ...(completion?.office ? { reported: completion.summary } : {}), invoice: invoice ? { id: invoice.id, number: invoice.number, status: invoice.status } : null })
  }
  if (!isOpen(visit)) fail('VISIT_STATE', `${which} is ${visit.status}. Nothing was recorded.`, { status: visit.status })
  if (job.kind === 'assessment') fail('JOB_STATE', `${job.number} is an assessment. Its technician finishes it on their phone, and it becomes a quote, not an invoice.`)
  if (date !== visit.local.date) fail('VISIT_DATE', `This visit on ${job.number} is booked for ${slotOf(visit)}, not ${date}. Nothing was recorded.`, { date: visit.local.date, start: visit.local.start, ...(visit.series ? { occurrence: visit.series.occurrence } : {}) })
  if (visit.local.date > localParts(c.now, branchZone(c.s, job)).date) fail('VISIT_AHEAD', `${which} is still ahead. Nothing was recorded.`, { date: visit.local.date, start: visit.local.start })
  // When the work ended is the technician's to say. Marking the visit done would have to make that time up.
  if (c.s.times.some(t => t.visitId === visit.id && t.kind !== 'shift' && !t.endAt)) fail('TIMER_RUNNING', `${technicianOf(c, visit)?.name ?? 'The technician'}'s timer is still running on this visit, so the work may not be over. They stop it, or finish the visit, on their phone. Nothing was recorded.`)
}

type VisitBill = { state: 'drafted' | 'billed' | 'later' | 'needs price' | 'left' | 'with the job'; by?: string; mode?: string; on?: string; reason?: string; invoice: Row | null }
/** What bills the visit just marked done: the job's own invoicing rule, or without one a draft from this call. */
async function billVisit(c: Context, jobId: string, visitId: string, p: any): Promise<VisitBill> {
  const priced = p.lines !== undefined || p.discount !== undefined, had = new Set(c.s.invoices.map(i => i.id))
  await generateRecurringBilling(c, jobId)
  const job = find(c.s, 'jobs', jobId), visit = find(c.s, 'visits', visitId), found = visitBilling(c.s, job, visit, c.now)
  const contradicts = (why: string) => fail('BILLING_RULE', `${why} Nothing was recorded.`, { billing: job.series.billing?.revisions.at(-1)?.mode ?? null })
  const draft = (): VisitBill => {
    allow(c.actor, 'invoice.prepare')
    return { state: 'drafted', by: 'this call', invoice: prepare(c, { jobId, visitId, ...(p.lines === undefined ? {} : { lines: p.lines }), ...(p.discount === undefined ? {} : { discount: p.discount }) }) }
  }
  if (found.invoice) {
    const { invoice } = found, drafted = !had.has(invoice.id)
    if (drafted && (priced || p.invoice === false)) contradicts(`${job.number}'s own invoicing rule bills this visit, so its price, and whether it is billed, are set there and not in this call.`)
    if (priced) contradicts(`${invoice.number} already bills this visit, so this call takes no price.`)
    return drafted ? { state: 'drafted', by: 'the invoicing rule', mode: invoice.recurring.mode, invoice } : { state: 'billed', reason: `${invoice.number} already bills this visit.`, invoice }
  }
  if (found.mode === 'fixed-monthly' || found.mode === 'on-close') {
    if (priced) contradicts(`${job.number}'s own invoicing rule bills this visit, at the price set there.`)
    const when = found.on ? `The fixed monthly invoice for the month ending ${found.on} covers this visit.` : 'One invoice covers every visit when the job closes.'
    return { state: 'later', mode: found.mode, ...(found.on ? { on: found.on } : {}), reason: found.missed ? `${when} It needs the office: ${found.missed}` : when, invoice: null }
  }
  // Its own per-visit rule tried and could not price it: exact lines finish that same bill.
  if (found.mode) {
    const why = `${job.number}'s own invoicing rule could not price this visit${found.missed ? `: ${found.missed}` : '.'}`
    if (p.lines !== undefined && p.invoice !== false) return draft()
    if (priced) contradicts(`${why} Give the lines to bill, without invoice false.`)
    return { state: 'needs price', mode: found.mode, reason: why, invoice: null }
  }
  if (found.unruled && p.invoice !== false) return draft()
  if (priced && found.unruled) fail('INPUT', 'Give lines or a discount only when this call drafts the invoice, not with invoice false.', { field: 'invoice' }, 400)
  if (priced) contradicts(`${job.number}'s own invoicing rule leaves this visit to the office: ${found.left}`)
  return { state: 'left', reason: found.unruled ? 'No invoice was drafted, as asked.' : found.left, invoice: null }
}

/** One visit is done, as somebody reported to the office. Every other visit stays as it is. */
async function finishVisit(c: Context, p: any) {
  const visit = find(c.s, 'visits', p.visitId), job = find(c.s, 'jobs', visit.jobId)
  if (typeof p.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.date)) fail('INPUT', 'date is the day of the visit that was reported done (YYYY-MM-DD).', { field: 'date' }, 400)
  const note = text(p.note, 'note', { max: 4000 }), reason = text(p.checklistReason, 'checklistReason', { optional: true, max: 500 })
  if (p.invoice !== undefined && typeof p.invoice !== 'boolean') fail('INPUT', 'invoice is true or false.', { field: 'invoice' }, 400)
  checkVisit(c, job, visit, p.date)
  expectVersion(visit, p.version)
  const others = c.s.visits.filter(v => v.jobId === job.id && v.id !== visit.id && isOpen(v)).sort((a, b) => slotOf(a).localeCompare(slotOf(b)))
  if (!job.series) {
    // Left open with nothing booked, finished work would sit unbilled and out of sight.
    if (job.status === 'open' && !others.length) fail('LAST_VISIT', `This is the only visit left on ${job.number}, which does not repeat. Mark the whole job done, or book its next visit first if more work is to come. Nothing was recorded.`, { jobId: job.id })
    if (p.lines !== undefined || p.discount !== undefined) fail('INPUT', `${job.number} does not repeat, so it is billed once as a whole job and not by visit. Leave out lines and discount.`, { field: 'lines' }, 400)
  }
  // A round's visit is work of its own, so it answers for its own checklist. An ordinary job is asked once it is marked done.
  const unrecorded = job.series ? openChecklist(c.s, job, visit.id).map(item => item.label as string) : []
  if (unrecorded.length && !reason) fail('CHECKLIST', 'Required checklist items are not recorded on this visit. Say in checklistReason why it is done without them, such as who confirmed the work.', { open: unrecorded })
  // PLAN-001, PLAN-006: as with the technician's own finish, the last visit of an ended series completes its job.
  const last = !!job.series?.until && job.series.through === job.series.until && !others.length
  const tech = technicianOf(c, visit), agent = c.actor.agentDoor, missing = unrecorded.length ? { unrecorded, reason } : {}
  const office = { ...who(c), ...(agent ? { role: 'agent', agent: { id: agent.agentId, name: agent.agentName }, for: { id: c.actor.id, name: agent.sponsorName } } : {}) }
  // deviceTime is a phone's own clock, and no phone recorded this.
  const completion = { technicianId: tech?.id ?? null, deviceTime: null, receivedAt: c.now, summary: note, signoff: { customerPresent: false, absentReason: `No sign-off was recorded: marked done at the office by ${c.actor.name}` }, jobComplete: last, office, ...missing }
  bump(c.s, 'visits', visit, { status: 'completed', completion })
  event(c, { jobId: job.id, subjectKind: 'visit', subjectId: visit.id, kind: 'visit.markedDone', summary: `Visit ${slotOf(visit)}${tech ? ` for ${tech.name}` : ''} marked done at the office by ${c.actor.name}. Reported: ${note}${/[.!?]$/.test(note) ? '' : '.'} No arrival, time or sign-off was recorded with this${unrecorded.length ? `. Checklist not recorded: ${unrecorded.join(', ')} (${reason})` : ''}`, data: { visitId: visit.id, date: visit.local.date, start: visit.local.start, technicianId: tech?.id ?? null, reported: note, ...missing } })
  if (last && job.status === 'open') {
    bump(c.s, 'jobs', job, { status: 'completed', completedAt: c.now })
    event(c, { jobId: job.id, subjectKind: 'job', subjectId: job.id, kind: 'job.completed', summary: `${job.number} completed: its last visit was marked done at the office by ${c.actor.name}; ready for invoice preparation`, data: null })
  }
  const { invoice, ...billing }: VisitBill = job.series ? await billVisit(c, job.id, visit.id, p)
    : { state: 'with the job', reason: job.status === 'open' ? `${job.number} does not repeat, so it is billed once, when the whole job is marked done.` : `${job.number} was already ${job.status}. This visit adds nothing to its bill.`, invoice: null }
  // An earlier visit nobody finished is not the next one: somebody has to say whether it took place.
  const today = localParts(c.now, branchZone(c.s, job)).date, brief = (v: Row) => ({ id: v.id, date: v.local.date, start: v.local.start })
  const earlier = others.filter(v => v.local.date < today), next = others.find(v => v.local.date >= today)
  return { id: visit.id, status: 'completed', job: { id: job.id, number: job.number, status: find(c.s, 'jobs', job.id).status, visitsLeft: others.length, ...(next ? { nextVisit: brief(next) } : {}), ...(earlier.length ? { earlierNotFinished: earlier.map(brief) } : {}) }, billing, invoice }
}

export const finish: Handler = async (c, type, p) => {
  if (type === 'visit.finish') return finishVisit(c, p)
  if (type !== 'job.finish') return undefined
  const job = find(c.s, 'jobs', p.jobId)
  expectVersion(job, p.version)
  if (p.invoice !== undefined && typeof p.invoice !== 'boolean') fail('INPUT', 'invoice is true or false.', { field: 'invoice' }, 400)
  const billing = p.invoice !== false
  if (billing) allow(c.actor, 'invoice.prepare')
  if (job.kind === 'assessment') fail('JOB_STATE', `${job.number} is an assessment. Its technician finishes it on their phone, and it becomes a quote, not an invoice.`)
  if (job.series) fail('JOB_STATE', `${job.number} repeats, so its visits are finished and billed one by one: by the technician on their phone, or as one visit reported done to the office. Prepare a finished visit's invoice with its visitId, or end the series.`)
  if (job.status === 'completed' ? !billing : job.status !== 'open') fail('JOB_STATE', `${job.number} is already ${job.status}.`)
  if (job.status === 'open') {
    if (billing && c.s.invoices.some(i => i.jobId === job.id)) fail('DUPLICATE', `${job.number} is already billed in stages. Mark it done with invoice false, then prepare its last stage.`)
    markDone(c, job, p)
  }
  const invoice = billing ? prepare(c, { jobId: job.id, ...(p.lines === undefined ? {} : { lines: p.lines }), ...(p.discount === undefined ? {} : { discount: p.discount }) }) : null
  return { id: job.id, number: job.number, status: 'completed', invoice }
}
