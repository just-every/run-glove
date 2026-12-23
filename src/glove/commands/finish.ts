import { allow } from '../access'
import { branchZone } from '../branches'
import { bump, event, expectVersion, fail, find, text, type Context, type Row } from '../model'
import { localParts } from '../time'
import { openChecklist } from './field'
import { prepare } from './invoices'
import { stopTimerOn } from './time'
import type { Handler } from './types'

// GLOVE-08, GLOVE-09: the office, or an agent working for it, marks a job done and drafts its invoice in one step.
// The technician normally finishes a visit on their phone, with arrival, checklist and sign-off. This is for the work
// nobody finished there. It claims none of that evidence: the visit says who marked it done, no service report is made
// and the customer is told nothing. The technician may still record what they did; that then takes this one's place.

const who = (c: Context) => ({ id: c.actor.id, name: c.actor.name, role: c.actor.role })

/** Close the visits that already took place, or refuse when one is still to come. */
function closeVisits(c: Context, job: Row, note: string) {
  const today = localParts(c.now, branchZone(c.s, job)).date
  const open = c.s.visits.filter(v => v.jobId === job.id && ['booked', 'arrived'].includes(v.status))
  const later = open.filter(v => v.status === 'booked' && v.local.date > today)
  if (later.length) fail('VISITS_BOOKED', `${job.number} still has ${later.length === 1 ? 'a visit' : 'visits'} booked for ${later.map(v => v.local.date).join(', ')}. Cancel ${later.length === 1 ? 'it' : 'them'} if the work is done, then mark the job done.`, { visits: later.map(v => ({ visitId: v.id, date: v.local.date, start: v.local.start })) })
  return open.map(visit => {
    // A visit from an old system may have nobody on it.
    const tech = visit.technicianId ? find(c.s, 'technicians', visit.technicianId) : null
    const completion = { technicianId: tech?.id ?? null, deviceTime: c.now, receivedAt: c.now, summary: note, signoff: { customerPresent: false, absentReason: `Marked done at the office by ${c.actor.name}` }, jobComplete: true, office: who(c) }
    bump(c.s, 'visits', visit, { status: 'completed', completion })
    if (tech) stopTimerOn(c, tech, visit.id, c.now)
    event(c, { jobId: job.id, subjectKind: 'visit', subjectId: visit.id, kind: 'visit.markedDone', summary: `Visit ${visit.local.date} ${visit.local.start}${tech ? ` for ${tech.name}` : ''} marked done at the office by ${c.actor.name}; no sign-off was recorded`, data: null })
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

export const finish: Handler = async (c, type, p) => {
  if (type !== 'job.finish') return undefined
  const job = find(c.s, 'jobs', p.jobId)
  expectVersion(job, p.version)
  if (p.invoice !== undefined && typeof p.invoice !== 'boolean') fail('INPUT', 'invoice is true or false.', { field: 'invoice' }, 400)
  const billing = p.invoice !== false
  if (billing) allow(c.actor, 'invoice.prepare')
  if (job.kind === 'assessment') fail('JOB_STATE', `${job.number} is an assessment. Its technician finishes it on their phone, and it becomes a quote, not an invoice.`)
  if (job.series) fail('JOB_STATE', `${job.number} repeats, so each visit is finished by its technician and billed on its own. Prepare a finished visit's invoice with its visitId, or end the series.`)
  if (job.status === 'completed' ? !billing : job.status !== 'open') fail('JOB_STATE', `${job.number} is already ${job.status}.`)
  if (job.status === 'open') {
    if (billing && c.s.invoices.some(i => i.jobId === job.id)) fail('DUPLICATE', `${job.number} is already billed in stages. Mark it done with invoice false, then prepare its last stage.`)
    markDone(c, job, p)
  }
  const invoice = billing ? prepare(c, { jobId: job.id, ...(p.lines === undefined ? {} : { lines: p.lines }), ...(p.discount === undefined ? {} : { discount: p.discount }) }) : null
  return { id: job.id, number: job.number, status: 'completed', invoice }
}
