import { ProgressInvoices, ProgressTrail } from './invoice-progress'
import { QuickBooksInvoice } from './quickbooks'
import { SourceNotes } from './source-notes'
import { PayoutReview } from './payouts'
import { InvoicePayments } from './invoice-payments'
import { DocumentPhotos } from './documents'
import { InvoiceBatch } from './invoice-batch'
import { DocumentEmail } from './document-email'
import { InvoiceReminderDispute } from './payment-reminders'
import { QuickBooksPayload } from './quickbooks-payload'
import { TaxTotalRows } from './tax-totals'
import { useEffect, useState } from 'react'
import { byId, roleName, when, type Glove, type Rec, type Run } from './api'
import { Badge, Empty, Field, Problem, useMoney, useAction } from './controls'
import { defaultTaxCode, shownTotal, shownUnit, subtotalLabel, unitLabel } from '../glove/currency'
import { LinesEditor, blankLine, enteredPrice, lineDraft, payloadLines, type LineDraft } from './lines'
import { DiscountFields, DiscountRows, discountDraft, discountPayload } from './discount'
import { can } from './roles'
import { onBillTwice } from '../glove/on-bill-twice'

// Invoice preparation for the business's own accounting system: draft from a
// completed job, approve one exact revision, export each approved revision
// once, and correct an exported invoice with a revision that names what it
// corrects.

const tone = { imported: 'grey', draft: 'gold', approved: 'blue', exported: 'green' } as const

export function Invoices({ s, run, focus = '' }: { s: Glove; run: Run; focus?: string }) {
  const money = useMoney()
  const [open, setOpen] = useState<string | null>(focus || null)
  const { error, act } = useAction()
  const invoice = byId(s.invoices, open)
  // A finished repeating job waits visit by visit below; one invoice for all of it stays on the job.
  const ready = s.jobs.filter(j => j.status === 'completed' && !j.series?.billing && !s.invoices.some(i => i.jobId === j.id) && !(j.series && s.visits.some(v => v.jobId === j.id && v.status === 'completed' && !v.completion?.imported)))
  const approved = s.invoices.filter(i => i.status === 'approved')
  const zone = s.business[0]?.timezone ?? 'America/Chicago'
  return <div className="page">
    <section className="titlebar"><div><h1>Invoices</h1><p className="subtitle">Prepared here, exported to your accounting system</p></div>
      <div className="date-actions">{can(s.actor, 'invoice.export') && approved.length > 0 && <button className="primary" onClick={() => act(run('invoice.export', {}))}>Export {approved.length} approved</button>}</div></section>
    <Problem error={error} />
    <div className="two-col">
      <div>
        <section className="panel"><h2>Completed jobs to invoice</h2>
          <InvoiceBatch s={s} run={run} jobs={ready} />
          {!ready.length ? <Empty title="Nothing waiting">Completed jobs appear here until an invoice is prepared.</Empty> : <ul className="rows">{ready.map(j => <ReadyJob key={j.id} s={s} job={j} run={run} />)}</ul>}
        </section>
        <VisitsToBill s={s} run={run} />
        <ProgressInvoices s={s} run={run} />
        <section className="panel"><h2>Invoices</h2>
          {!s.invoices.length ? <Empty title="No invoices yet" /> : <table className="table"><thead><tr><th>Invoice</th><th>Customer</th><th>Total incl. tax</th><th>Status</th></tr></thead><tbody>
            {[...s.invoices].reverse().map(i => { const rev = i.revisions.at(-1); return <tr key={i.id} className={open === i.id ? 'selected' : ''}><td><button className="link-button" onClick={() => setOpen(i.id)}><span className="nowrap">{i.number}</span>{rev.corrects ? ` (correction ${rev.n})` : ''}</button></td><td>{byId(s.customers, i.customerId)?.name}</td><td>{money(rev.totals.total, rev.totals.currency)}</td><td><Badge tone={tone[i.status as keyof typeof tone]}>{i.status[0].toUpperCase() + i.status.slice(1)}</Badge></td></tr> })}
          </tbody></table>}
        </section>
        <PayoutReview s={s} run={run} />
        <section className="panel"><h2>Exports</h2>
          {!s.exports.length ? <Empty title="No exports yet">Approved invoices go out together as one CSV for your accounting system.</Empty> : <ul className="rows">{[...s.exports].reverse().map(x => <li key={x.id}><div><strong>{x.number}</strong> · {x.invoices.length} invoice{x.invoices.length === 1 ? '' : 's'} · {money(x.total)} · {when(x.createdAt, zone)} by {x.by.name}<p className="muted">{x.invoices.map((i: Rec) => i.invoiceNumber).join(', ')}</p></div>{can(s.actor, 'invoice.export') && <a className="button" href={`/api/glove/exports/${x.id}.csv`} download>Download CSV</a>}</li>)}</ul>}
          <p className="muted">USD CSVs carry the approved jurisdiction, taxable basis and document tax. AUD and NZD documents use Xero sales-invoice columns. Inspect the export against your accounting settings before importing.</p>
        </section>
      </div>
      <div>{invoice ? <InvoiceDetail key={invoice.id + invoice.version} s={s} invoice={invoice} run={run} /> : <Empty title="Choose an invoice" />}</div>
    </div>
  </div>
}

/** Finished visits of repeating jobs that no invoicing rule bills, or that a rule could not price; each is billed once. */
function VisitsToBill({ s, run }: { s: Glove; run: Run }) {
  const [visits, setVisits] = useState<Rec[]>([]), [problem, setProblem] = useState('')
  const reads = ['owner', 'office'].includes(s.actor.role)
  useEffect(() => {
    if (!reads) return
    let live = true
    fetch('/api/glove/recurring-billing', { credentials: 'same-origin', cache: 'no-store' })
      .then(async response => { const body: any = await response.json(); if (!response.ok) throw new Error(body?.error?.message ?? 'Finished visits to invoice could not load.'); return [...body.unbilledVisits, ...body.missed.filter((m: Rec) => m.visitId).map((m: Rec) => ({ ...m, date: m.dueDate, unpriced: true }))] as Rec[] })
      .then(rows => { if (live) { setVisits(rows); setProblem('') } }, (error: Error) => { if (live) setProblem(error.message) })
    return () => { live = false }
  }, [s.version, reads])
  if (!problem && !visits.length) return null
  return <section className="panel"><h2>Finished visits to invoice</h2>
    {problem ? <p role="alert" className="problem">{problem}</p> : <p className="muted">Visits of repeating jobs that no invoicing rule billed. Choose which to invoice; nothing goes to a customer until an invoice is approved and sent.</p>}
    <ul className="rows">{visits.map(v => { const job = byId(s.jobs, v.jobId); return job && <ReadyJob key={v.visitId} s={s} job={job} visit={v} run={run} /> })}</ul>
  </section>
}

function ReadyJob({ s, job, visit, run }: { s: Glove; job: Rec; visit?: Rec; run: Run }) {
  const target = { jobId: job.id, ...(visit ? { visitId: visit.visitId } : {}) }
  const money = useMoney()
  const { error, act } = useAction()
  const [lines, setLines] = useState<LineDraft[] | null>(null)
  // Materials recorded without a price-book entry need a price from the office. These lines become the whole
  // bill, so work added on site and billable expenses stand here at the price the server would have given them.
  const billable = s.expenses.filter(e => e.jobId === job.id && e.billable && !e.invoiceId && (!visit || e.visitId === visit.visitId))
  const marked = (e: Rec) => (Math.floor((Math.round(Number(e.amount) * 100) * (10000 + e.markupBasisPoints) + 5000) / 10000) / 100).toFixed(2)
  const draft = (): LineDraft[] => [
    ...(job.lines ?? []).map(lineDraft),
    ...s.captures.filter(x => x.jobId === job.id && (!visit || x.visitId === visit.visitId) && x.kind === 'line').map(a => { const service = s.services.find(x => x.id === a.serviceId); return { description: `${a.description} (added on site, approved by ${a.approval.customerName})`, quantity: a.quantity, ...enteredPrice(service), tax: service?.tax ?? defaultTaxCode(s.business[0]?.currency), serviceId: service?.id ?? '' } }),
    ...billable.map(e => ({ ...blankLine(s.business[0]?.currency), description: [e.vendor, e.description].filter(Boolean).join(': '), unitPrice: marked(e), tax: e.tax ?? defaultTaxCode(s.business[0]?.currency) })),
    ...s.captures.filter(x => x.jobId === job.id && (!visit || x.visitId === visit.visitId) && x.kind === 'material').map(m => { const service = s.services.find(x => x.id === m.serviceId); return { description: `${m.description} (used on site)`, quantity: m.quantity, ...enteredPrice(service), tax: service?.tax ?? 'GST', serviceId: service?.id ?? '' } }),
  ]
  const prepare = async () => { if (visit?.unpriced) return setLines(draft()); const outcome = await act(run('invoice.prepare', target)); if (!outcome.ok && outcome.error.code === 'UNPRICED_MATERIALS') setLines(draft()) }
  return <li><div><strong>{job.number} · {job.title}{visit ? ` · visit on ${visit.date}` : ''}</strong><p className="muted">{byId(s.customers, job.customerId)?.name}{job.totals ? ` · accepted ${money(job.totals.total, job.totals.currency)}` : ''}</p>{visit && <p className="muted">{visit.why ?? visit.reason}</p>}
    {lines ? <form onSubmit={e => { e.preventDefault(); void act(run('invoice.prepare', { ...target, lines: payloadLines(lines) })) }}>
      <p>Price the materials recorded on site that are not in the price book.</p>
      <LinesEditor s={s} lines={lines} setLines={setLines} />
      <div className="actions"><button className="primary" type="submit">Prepare invoice with these lines</button></div>
    </form> : <Problem error={error} />}</div>
    {!lines && can(s.actor, 'invoice.prepare') && <button onClick={() => void prepare()}>Prepare invoice</button>}</li>
}

function InvoiceDetail({ s, invoice, run }: { s: Glove; invoice: Rec; run: Run }) {
  const rev = invoice.revisions.at(-1)
  const money = useMoney(rev.totals.currency)
  const [editing, setEditing] = useState(false)
  const [reason, setReason] = useState(''), [discount, setDiscount] = useState(discountDraft(rev.discount))
  const [lines, setLines] = useState<LineDraft[]>(rev.lines.map(lineDraft))
  const { error, act } = useAction()
  const exported = invoice.status === 'exported', type = exported ? 'invoice.correct' : 'invoice.revise'
  const customer = byId(s.customers, invoice.customerId), [po, setPo] = useState(invoice.poNumber ?? '')
  return <section className="panel" aria-labelledby="invoice-title">
    {invoice.recurring && <p role="status">{invoice.status === 'draft' ? 'Proposed — not approved, not sent' : 'Recurring invoice'}{invoice.recurring.periodStart ? ` · ${invoice.recurring.periodStart} to ${invoice.recurring.periodEnd} · proposed issue ${invoice.recurring.proposedIssuedOn}` : ` · billing date ${invoice.recurring.dueDate}`}</p>}
    {invoice.progress && <p>Stage {invoice.progress.sequence} · {invoice.progress.name}{invoice.progress.final ? ' · final' : ''} · contract {money(invoice.progress.sourceTotal)}</p>}
    <h2 id="invoice-title">{invoice.number} · {byId(s.customers, invoice.customerId)?.name}</h2>
    {invoice.dates?.approvedAfterPeriodEnd && <p>Approved after period end on {invoice.dates.approvedOn}; payment terms start on that approval date.</p>}
    <p className="muted">Job {invoice.importedJobIds?.length ? invoice.importedJobIds.map((id: string) => byId(s.jobs, id)?.number).join(', ') : byId(s.jobs, invoice.jobId)?.number} · revision {rev.n} prepared by {rev.preparedBy.name} ({roleName(rev.preparedBy.role, s.roles)}){rev.approval ? ` · approved by ${rev.approval.name}` : ''}</p>
    {invoice.dates && <p className="muted">Issued {invoice.dates.issuedOn} · Due {invoice.dates.dueOn} · {invoice.dates.termsDays} days ({invoice.dates.basis})</p>}
    {invoice.poNumber && <p className="muted">Purchase order {invoice.poNumber}</p>}
    {rev.corrects && <p><Badge tone="gold">Correction</Badge> Corrects revision {rev.corrects.revision} ({money(rev.corrects.total)}) exported in {rev.corrects.exportNumber}: {rev.reason}</p>}
    {s.crewNotes?.[invoice.id] && <section aria-labelledby="crew-notes-title"><h3 id="crew-notes-title">What the crew wrote</h3><p className="muted">Check this against the lines before you send. The customer's invoice does not show it.</p>
      <ul className="plain">{s.crewNotes[invoice.id].map(v => <li key={v.visitId}><strong>{v.date}</strong>{v.notes.map((note, i) => <p key={i}>{note}</p>)}</li>)}</ul></section>}
    <table className="table"><thead><tr><th>Item</th><th>Qty</th><th>{unitLabel(rev.lines)}</th><th>Line</th></tr></thead><tbody>{rev.lines.map((l: Rec, i: number) => <tr key={i}><td>{l.description}</td><td data-label="Qty">{l.quantity}</td><td data-label={unitLabel(rev.lines)}>{shownUnit(l, money)}</td><td>{shownTotal(l, money)}</td></tr>)}</tbody>
      <tfoot><tr><td colSpan={3}>{subtotalLabel(rev.lines)}</td><td>{money(rev.totals.subtotal)}</td></tr><DiscountRows totals={rev.totals} lines={rev.lines} /><TaxTotalRows totals={rev.totals} /><tr><td colSpan={3}><strong>Total incl. tax</strong></td><td><strong>{money(rev.totals.total)}</strong></td></tr></tfoot></table>
    {invoice.status === 'draft' && onBillTwice(rev.lines).map(twice => <p key={twice} role="status">{twice}</p>)}
    {invoice.openingBalance && <p>Opening balance {money(invoice.openingBalance.amount)} as of {invoice.openingBalance.asOf}. Imported from {invoice.source.system}; this is source history, not a new Glove sale or accounting posting.</p>}
    {!invoice.openingBalance && <><p><a href={`/document?kind=invoice&id=${invoice.id}`}>Open customer document</a></p><DocumentPhotos s={s} run={run} kind="invoice" record={invoice} /><DocumentEmail s={s} run={run} record={invoice} kind="invoice" to={customer?.apEmail || customer?.email} ready={['approved', 'exported'].includes(invoice.status)} />
    <QuickBooksPayload s={s} invoice={invoice} /></>}
    <InvoiceReminderDispute s={s} invoice={invoice} run={run} />
    <QuickBooksInvoice s={s} invoice={invoice} run={run} />
    {invoice.progress && <ProgressTrail s={s} jobId={invoice.jobId} />}
    <SourceNotes row={invoice} />
    <InvoicePayments s={s} invoice={invoice} run={run} />
    <h3>Correction trail</h3>
    <ol className="timeline-list plain">{invoice.revisions.map((r: Rec) => <li key={r.n}>Revision {r.n}: {money(r.totals.total)}{r.reason ? ` — ${r.reason}` : ''}{r.approval ? ` · approved by ${r.approval.name}` : ' · not approved'}{r.export ? ` · exported in ${r.export.number}` : ''}</li>)}</ol>
    <Problem error={error} />
    <div className="actions">
      {invoice.status === 'draft' && can(s.actor, 'invoice.approve') && customer?.requirePo && !invoice.poNumber && <Field label="Purchase-order number" hint={`${customer.name} requires one on its invoices`}>{p => <input {...p} value={po} onChange={e => setPo(e.target.value)} />}</Field>}
      {invoice.status === 'draft' && can(s.actor, 'invoice.approve') && <button className="primary" onClick={() => act(run('invoice.approve', { invoiceId: invoice.id, version: invoice.version, revision: rev.n, ...(po ? { poNumber: po } : {}) }))}>Approve revision {rev.n} at {money(rev.totals.total)}</button>}
      {!invoice.openingBalance && can(s.actor, type) && <button onClick={() => setEditing(!editing)}>{editing ? 'Stop editing' : exported ? 'Record a correction' : 'Revise lines'}</button>}
    </div>
    {editing && <form onSubmit={e => { e.preventDefault(); void act(run(type, { invoiceId: invoice.id, version: invoice.version, reason, lines: payloadLines(lines), discount: discountPayload(discount) }), () => setEditing(false)) }}>
      <LinesEditor s={s} lines={lines} setLines={setLines} />
      <DiscountFields currency={rev.totals.currency ?? s.business[0]?.currency} value={discount} onChange={setDiscount} />
      <Field label={exported ? 'What this correction fixes' : 'Why the lines changed'}>{p => <input {...p} value={reason} onChange={e => setReason(e.target.value)} required />}</Field>
      {exported && <p className="muted">The exported revision stays as it was; the correction is approved and exported on its own.</p>}
      <div className="actions"><button className="primary" type="submit">Save revision {rev.n + 1}</button></div>
    </form>}
  </section>
}
