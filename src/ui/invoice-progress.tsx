import { useState } from 'react'
import { pendingProgressChanges, progressBalance, progressChangeReview } from '../glove/progress-invoices'
import { byId, type Glove, type Rec, type Run } from './api'
import { Field, Problem, money, useAction } from './controls'
import { LinesEditor, blankLine, payloadLines } from './lines'
import { can } from './roles'

/** A stage is an explicit invoice draft, never an inferred charge. */
export function ProgressInvoices({ s, run }: { s: Glove; run: Run }) {
  const jobs = s.jobs.filter(j => j.quoteId && j.totals && !j.erasedAt && !j.series?.billing && ['open', 'completed'].includes(j.status) && !s.invoices.some(i => i.jobId === j.id && (!i.progress || i.progress.final)))
  const [jobId, setJobId] = useState(''), [name, setName] = useState(''), [final, setFinal] = useState(false)
  const [lines, setLines] = useState([blankLine()])
  const { error, act } = useAction()
  const job = byId(jobs, jobId)
  if (!can(s.actor, 'invoice.prepare')) return null
  const stages = s.invoices.filter(i => i.jobId === jobId)
  const balance = job && progressBalance(job, stages)
  const changes = job && stages.length ? pendingProgressChanges(s.quotes, job) : []
  return <section className="panel"><h2>Progress invoices</h2>
    <p>Bill an accepted long job in named stages. Enter only this stage’s lines, with any agreed discount reflected in its prices. Each draft needs office approval. The final stage must equal the remaining contract amount including tax.</p>
    {!jobs.length ? <p className="muted">Open quoted jobs and unfinished staged invoices appear here.</p> : <form aria-label="Prepare progress invoice" onSubmit={e => { e.preventDefault(); if (job) void act(run('invoice.prepare', { jobId: job.id, progress: { name, final }, lines: payloadLines(lines) }), () => { setName(''); setLines([blankLine()]); setFinal(false) }) }}>
      <Field label="Progress job">{p => <select {...p} value={jobId} required onChange={e => { setJobId(e.target.value); setFinal(false) }}><option value="">Choose a quoted job</option>{jobs.map(j => <option value={j.id} key={j.id}>{j.number} · {j.title}</option>)}</select>}</Field>
      {job && balance && <><p>Contract {money(balance.sourceTotal)} · Remaining {money(balance.remaining)} including tax</p><ProgressTrail s={s} jobId={job.id} /></>}
      {job && changes.length === 0 && <>
        <p className="muted">Materials and expenses are not added automatically. Reconcile this stage’s lines against the accepted contract and prior stages.</p>
        <Field label="Stage name">{p => <input {...p} value={name} onChange={e => setName(e.target.value)} maxLength={100} required />}</Field>
        <LinesEditor s={s} lines={lines} setLines={setLines} />
        <label className="check-line"><input type="checkbox" checked={final} disabled={job.status !== 'completed'} onChange={e => setFinal(e.target.checked)} /> Final stage{job.status !== 'completed' ? ' · complete the job first' : ''}</label>
        <button type="submit">Prepare stage draft</button></>}
      <Problem error={error} />
    </form>}
    {job && changes.length > 0 && <>
      <p>The owner must review {changes.length === 1 ? 'the signed change order' : 'the signed change orders'} before another stage can be prepared.</p>
      {can(s.actor, 'fieldQuote.apply') && changes.map(quote => <ProgressChange key={quote.id} job={job} quote={quote} stages={stages} run={run} />)}
    </>}
  </section>
}

function ProgressChange({ job, quote, stages, run }: { job: Rec; quote: Rec; stages: Rec[]; run: Run }) {
  const { error, act } = useAction()
  const change = quote.acceptance
  let progressReview
  try {
    progressReview = progressChangeReview(job, stages, change.totals.total)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Review amounts are unavailable.'
    return <p role="alert">{quote.number} · {quote.title}. {message}</p>
  }
  return <section aria-label={`Review signed change order ${quote.number}`}>
    <h3>{quote.number} · {quote.title}</h3>
    <ul className="plain">{change.lines.map((line: Rec, index: number) => <li key={index}>{line.quantity} × {line.description}</li>)}</ul>
    <p>Signed change {money(change.totals.total)} · Stages reserved {money(progressReview.reserved)}</p>
    <p>Revised contract {money(progressReview.revisedTotal)} · Revised remaining {money(progressReview.remaining)} including tax</p>
    <p>Existing invoice stages keep their amounts and approvals.{job.status === 'completed' ? ' Approving this change reopens the job for the added work.' : ''}</p>
    <button type="button" onClick={() => void act(run('fieldQuote.apply', { quoteId: quote.id, version: quote.version, jobVersion: job.version, progressReview }))}>Approve and apply change order</button>
    <Problem error={error} />
  </section>
}

export function ProgressTrail({ s, jobId }: { s: Glove; jobId: string }) {
  const stages = s.invoices.filter(i => i.jobId === jobId && i.progress)
  return stages.length ? <ol className="timeline-list plain" aria-label="Progress invoice stages">{stages.map(i => <li key={i.id}><a href={`#invoices/${i.id}`}>{i.number}</a> · {i.progress.name}{i.progress.final ? ' · final' : ''} · {money(i.revisions.at(-1).totals.total)} · {i.status}</li>)}</ol> : null
}
