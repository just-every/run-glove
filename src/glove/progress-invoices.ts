import { cents, dollars } from './money'
import { fail, find, text, type Context, type Row } from './model'

function progressSource(job: Row, firstStage?: Row): { sourceTotal: string; sourceJobVersion: number } {
  const change = job.changeOrders?.at(-1)?.progressReview
  return {
    sourceTotal: change?.revisedTotal ?? firstStage?.progress.sourceTotal ?? job.totals.total,
    sourceJobVersion: change?.jobVersion ?? firstStage?.progress.sourceJobVersion ?? job.version,
  }
}

const stageAmount = (stages: Row[]) => stages.reduce((sum, i) => sum + BigInt(cents(i.revisions.at(-1).totals.total, 'stage total')), 0n)

export function progressBalance(job: Row, stages: Row[]) {
  const { sourceTotal } = progressSource(job, stages[0])
  const reserved = stageAmount(stages)
  return { sourceTotal, reserved: dollars(reserved), remaining: dollars(BigInt(cents(sourceTotal, 'source amount')) - reserved) }
}

export function pendingProgressChanges(quotes: Row[], job: Row) {
  return quotes.filter(q => !q.erasedAt && q.fieldQuote?.kind === 'changeOrder' && q.fieldQuote.jobId === job.id && !q.jobId &&
    q.status === 'accepted' && q.revisions.at(-1)?.approval && q.acceptance?.revision === q.revisions.at(-1).n &&
    q.acceptance.signing?.signedCopy && q.acceptance.signing?.consent)
}

export function progressChangeReview(job: Row, stages: Row[], acceptedTotal: string) {
  const { sourceTotal, reserved } = progressBalance(job, stages)
  const revised = BigInt(cents(sourceTotal, 'source amount')) + BigInt(cents(acceptedTotal, 'accepted change'))
  return { sourceTotal, reserved, revisedTotal: dollars(revised), remaining: dollars(revised - BigInt(cents(reserved, 'reserved amount'))) }
}

/** Explicit, human-reviewed stages reserve part of the accepted contract.
 * No percentage, remaining materials or final charge is inferred. */
export function progressStage(c: Context, job: Row, value: any) {
  if (!job.quoteId || !job.totals || job.kind === 'assessment') fail('PROGRESS_SCOPE', 'Progress invoicing requires a job with an accepted quoted amount.')
  if (!value || typeof value !== 'object' || typeof value.final !== 'boolean') fail('INPUT', 'Name the stage and explicitly choose whether it is final.', null, 400)
  const name = text(value.name, 'progress.name', { max: 100 })
  const stages = c.s.invoices.filter(i => i.jobId === job.id)
  if (stages.some(i => !i.progress)) fail('DUPLICATE', 'This job already has a job-wide invoice; revise or correct it.')
  if (stages.some(i => i.progress.final)) fail('PROGRESS_FINAL', 'This job already has a final stage; revise or correct its invoice.')
  if (stages.length && pendingProgressChanges(c.s.quotes, job).length) fail('PROGRESS_REVIEW', 'The owner must reconcile the signed change order before preparing another stage.')
  if (stages.some(i => i.progress.name.toLocaleLowerCase('en-US') === name.toLocaleLowerCase('en-US'))) fail('DUPLICATE', 'This progress stage already has an invoice; revise or correct it.')
  if (stages.some(i => !['approved', 'exported'].includes(i.status))) fail('PROGRESS_APPROVAL', 'Approve each existing stage before preparing another.')
  if (value.final && job.status !== 'completed') fail('JOB_STATE', 'Complete the job before preparing its final stage.')
  return { name, final: value.final, sequence: stages.length + 1, ...progressSource(job, stages[0]) }
}

/** Every stage revision and approval respects the current reviewed contract cap.
 * Drafts reserve their current amounts, including correction drafts. */
export function checkProgress(c: Context, invoice: Row, total: string) {
  if (!invoice.progress) return
  const stages = c.s.invoices.filter(i => i.jobId === invoice.jobId && i.progress)
  const others = stages.filter(i => i.id !== invoice.id)
  const job = find(c.s, 'jobs', invoice.jobId)
  const { sourceTotal } = progressSource(job, stages[0] ?? invoice)
  const remaining = BigInt(cents(sourceTotal, 'source amount')) - stageAmount(others)
  const proposed = BigInt(cents(total, 'stage total'))
  if (proposed <= 0n || proposed > remaining) fail('PROGRESS_AMOUNT', `The stage must be above zero and at most the remaining contract amount of $${dollars(remaining < 0n ? 0n : remaining)}.`)
  if ((invoice.progress.final || others.some(i => i.progress?.final)) && proposed !== remaining) fail('PROGRESS_REMAINDER', `The final plan must account for exactly the remaining contract amount of $${dollars(remaining)}. Review the stage lines and tax.`)
}
