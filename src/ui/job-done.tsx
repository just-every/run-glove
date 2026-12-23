import { useState } from 'react'
import { today, type Glove, type Rec, type Run } from './api'
import { BillLines, draftedLines, needsLines } from './bill-lines'
import { recordZone } from './branches'
import { Field, Problem, useAction } from './controls'
import type { LineDraft } from './lines'
import { can } from './roles'

// From a finished job to its draft invoice, on the job's own page. An open job
// is marked done and billed in one action; one already completed is only billed.

export function JobDone({ s, job, run }: { s: Glove; job: Rec; run: Run }) {
  const { error, act } = useAction()
  const [note, setNote] = useState(''), [reason, setReason] = useState('')
  const [lines, setLines] = useState<LineDraft[] | null>(null)
  const invoiced = s.invoices.some(i => i.jobId === job.id), bills = can(s.actor, 'invoice.prepare')
  const finishes = job.status === 'open' && job.kind !== 'assessment' && !job.series && can(s.actor, 'job.finish')
  if (!finishes && !(job.status === 'completed' && !job.series?.billing && !invoiced && bills)) return null

  const recorded = new Set(s.captures.filter(x => x.jobId === job.id && x.kind === 'checklist').map(x => x.itemId))
  const unrecorded: string[] = job.checklist.filter((item: Rec) => item.required && !recorded.has(item.id)).map((item: Rec) => item.label)
  const later = s.visits.filter(v => v.jobId === job.id && v.status === 'booked' && v.local.date > today(recordZone(s, job)))
  const billing = bills && !invoiced
  const send = async (given?: Record<string, unknown>[]) => {
    const priced = given ? { lines: given } : {}
    const outcome = finishes
      ? await act(run('job.finish', { jobId: job.id, version: job.version, note, ...(unrecorded.length ? { checklistReason: reason } : {}), ...(billing ? priced : { invoice: false }) }), ({ invoice }) => { if (invoice) window.location.hash = `invoices/${invoice.id}` })
      : await act(run('invoice.prepare', { jobId: job.id, ...priced }), invoice => { window.location.hash = `invoices/${invoice.id}` })
    if (!outcome.ok && needsLines(outcome.error)) setLines(draftedLines(s, job))
  }

  const details = finishes && <>
    <Field label="What was done (optional)">{p => <input {...p} value={note} onChange={e => setNote(e.target.value)} maxLength={4000} />}</Field>
    {unrecorded.length > 0 && <Field label="Why it is done without the checklist" hint={`Not recorded: ${unrecorded.join(', ')}`}>{p => <input {...p} value={reason} onChange={e => setReason(e.target.value)} maxLength={500} required />}</Field>}
  </>
  if (lines) return <div className="job-done">{details}<BillLines s={s} lines={lines} setLines={setLines} send={given => void send(given)} /><Problem error={error && !needsLines(error) ? error : null} /></div>
  if (!finishes) return <div><button className="primary" onClick={() => void send()}>{job.series ? 'Prepare one invoice for the whole job' : 'Prepare invoice'}</button><Problem error={error} /></div>
  return <form className="job-done" aria-label="Job done" onSubmit={e => { e.preventDefault(); void send() }}>
    {details}
    <button className="primary" type="submit">{billing ? 'Job done: prepare invoice' : 'Mark job done'}</button>
    <p className="muted">{billing ? 'Marks the job done and drafts its invoice from the agreed lines and what was recorded on site.' : 'Marks the job done, ready to invoice.'} Nothing is sent to the customer.{later.length > 0 && ` A visit is still booked for ${later.map(v => v.local.date).join(', ')}: cancel it on the board first.`}</p>
    <Problem error={error} />
  </form>
}
