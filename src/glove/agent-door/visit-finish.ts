import type { Bindings } from '../../auth.server'
import type { Row, State } from '../model'
import { ruleSetter } from '../standing-rule'
import { link } from '../tool-links'
import { shown } from './office-reads'

// What an agent hears about one visit it marked done as reported (glove.visits.finish):
// the draft, what still waits for a person, and everything else the finish set going.

const change = 'Read it again with glove.visits.read'

/** What an agent does about each refusal. Every one of them left the records as they were. */
export const visitRefusals: Record<string, string> = {
  visit_finished: 'Do not finish it again: what was recorded stands. If invoice is null and the visit is in unbilled in glove.work.read, bill it with glove.invoices.prepare.',
  visit_state: 'Do not book another visit to stand in for it. If the work did take place, tell an office person what was reported.',
  visit_date: `${change} and check which visit was reported. Call again with the date it is booked for only if this is the one.`,
  visit_ahead: 'Finish the visit that was reported, not a later one. If this very visit was done early, first move it to that day with glove.visits.change.',
  timer_running: 'Tell the office person. Call again once the technician has stopped the timer, if they have not finished the visit themselves.',
  checklist: 'Ask who reported the work about the items in open. Call again with what they said in checklistReason. Never say an item was done when nobody said so.',
  last_visit: 'If all the work is done, call glove.jobs.finish with this jobId: it also drafts the invoice. If more is to come, book it with glove.visits.book, then call again.',
  billing_rule: 'Call again without lines, discount and invoice. Correct a draft afterwards with glove.invoices.revise. The rule is changed for later visits with glove.rounds.billing.',
  no_lines: 'Call again with lines, or with invoice false to finish the visit without a bill.',
  unpriced_materials: 'Call again with lines that price them, or with invoice false to finish the visit without a bill.',
  stale: `${change}: somebody changed it meanwhile.`,
}

const billNext: Record<string, string> = {
  'needs price': 'Ask what to charge, then bill this visit with glove.invoices.prepare: jobId, visitId and lines.',
  left: 'Ask the office whether to bill this visit. If so, use glove.invoices.prepare with jobId and visitId.',
  'with the job': 'When all of the job is done, call glove.jobs.finish. It drafts the one invoice.',
}

/** The rest of the answer, beside the visit in record. */
export async function visitFinished(result: Row, saved: State, env: Bindings): Promise<Row> {
  const invoice = result.invoice && shown('invoices', saved, result.invoice.id, new Date().toISOString()), job = saved.jobs.find(item => item.id === result.job.id)
  const draft = invoice?.status === 'draft', rule = job?.series?.billing?.revisions.find((item: Row) => item.n === saved.invoices.find(item => item.id === invoice?.id)?.recurring?.ruleRevision)
  const reviews = job?.series ? await link(env.DB, 'reviews') : null
  const next = billNext[result.billing.state]
  // Glove books a round's next dates after any command, so the visits left are counted as they stand now.
  const open = saved.visits.filter(visit => visit.jobId === result.job.id && ['booked', 'arrived'].includes(visit.status)).sort((a, b) => a.local.date.localeCompare(b.local.date))
  const added = open.slice(result.job.visitsLeft).map(visit => visit.local.date), earlier: Row[] = result.job.earlierNotFinished ?? []
  return { job: { ...result.job, visitsLeft: open.length }, billing: { ...result.billing, ...(next ? { next } : {}) }, invoice: invoice ?? null,
    waiting: [...(earlier.length ? [`Still not finished on ${result.job.number}, from before today: ${earlier.map(visit => visit.date).join(', ')}. Ask whether that work was done. Finish only what is reported.`] : []), ...(draft ? [rule?.autoApprove ? `${invoice.number} is a draft. The round’s standing billing rule, set by ${ruleSetter(rule.by)}, approves it at Glove’s next scheduled check, within about 15 minutes. This call did not, and nobody looks at it first.` : `${invoice.number} is a draft. Somebody the owner allows has to approve it, and then it has to be sent.`] : [])],
    alsoHappened: [
      'Glove told the customer nothing and made no service report.',
      ...(added.length ? [`Glove booked the round’s next dates, as it does after any change: ${added.join(', ')}. The history names Glove for that, not you.`] : []),
      ...(saved.technicians.find(item => item.id === saved.visits.find(visit => visit.id === result.id)?.technicianId)?.calendarSync ? ['The visit in the technician’s own connected calendar is updated.'] : []),
      ...(reviews ? [`The review tool the owner connected (${reviews.address ? new URL(reviews.address).hostname : 'reviews'}) is told that this visit is finished. By its own settings it may then ask the customer for a review.`] : []),
    ] } as unknown as Row
}
