import { useState } from 'react'
import type { Glove, Rec, Run } from './api'
import { Field, Problem, useMoney, useAction } from './controls'
import { can } from './roles'
import { overpayment } from '../glove/overpayment'
import { SavedCardPayment } from './saved-card-payment'

const amountCents = (value: string) => Math.round(Number(value) * 100)
const paid = (s: Glove, id: string) => s.payments.reduce((n, p) => n + (p.effects ?? []).filter((e: Rec) => (e.invoiceId ?? p.invoiceId) === id).reduce((sum: number, e: Rec) => sum + e.amountCents, 0), 0)
export function InvoicePayments({ s, invoice, run }: { s: Glove; invoice: Rec; run: Run }) {
  const money = useMoney()
  const { error, act } = useAction(), [amount, setAmount] = useState(''), [method, setMethod] = useState('check'), [reference, setReference] = useState('')
  const [refundAmount, setRefundAmount] = useState(''), [refundTip, setRefundTip] = useState('0.00'), [reason, setReason] = useState(''), [balance, setBalance] = useState('owed'), [selected, setSelected] = useState('')
  const [sourceId, setSourceId] = useState(''), [creditAmount, setCreditAmount] = useState('')
  const [checkout, setCheckout] = useState<string | null>(null)
  const [moving, setMoving] = useState(''), [moveTo, setMoveTo] = useState(''), [moveReason, setMoveReason] = useState('')
  const rev = invoice.revisions.findLast((r: Rec) => r.approval), total = invoice.openingBalance?.amount ?? rev?.totals.total
  if (total === undefined) return null
  const net = amountCents(total) - paid(s, invoice.id), rows = s.payments.filter(p => p.invoiceId === invoice.id || (p.qboImported || p.xeroImported) && p.effects?.some((e: Rec) => e.invoiceId === invoice.id))
  const originals = rows.filter(p => p.status === 'paid' && !(p.qboImported || p.xeroImported) && (!p.kind || p.kind === 'payment' || p.kind === 'deposit' || p.kind === 'financing'))
  const movable = rows.filter(p => p.status === 'paid' && p.kind === 'payment' && ['cash', 'check', 'bank transfer', 'card elsewhere'].includes(p.method) && !p.qboImported && !p.xeroImported)
  const moves = s.payments.flatMap(p => (p.moves ?? []).filter((m: Rec) => [m.from.invoiceId, m.to.invoiceId].includes(invoice.id)).map((move: Rec) => ({ p, move })))
  const source = s.invoices.find(i => i.id === sourceId), extra = overpayment(net, amountCents(amount), money)
  const sources = s.invoices.filter(i => i.id !== invoice.id && i.customerId === invoice.customerId && (i.branchId ?? null) === (invoice.branchId ?? null) && i.revisions.some((r: Rec) => r.approval) && paid(s, i.id) > amountCents(i.revisions.findLast((r: Rec) => r.approval).totals.total))
  return <section aria-labelledby="invoice-payments-title">
    <h3 id="invoice-payments-title">Payments and balance</h3>
    <p><strong>Amount due {money((Math.max(0, net) / 100).toFixed(2))}</strong> · Credit {money((Math.max(0, -net) / 100).toFixed(2))}</p>
    <CheckoutEnrollment s={s} invoice={invoice} run={run} />
    <p className="muted">Cash, checks, bank transfers and cards taken elsewhere are office records. Stripe is test mode only; a pending or unknown provider response never means paid.</p>
    <Problem error={error} />
    <SavedCardPayment s={s} invoice={invoice} amountDue={net} run={run} />
    {can(s.actor, 'payment.record') && <form onSubmit={e => { e.preventDefault(); void act(run('payment.record', { invoiceId: invoice.id, version: invoice.version, amount, method, reference })) }}>
      <div className="form-grid"><Field label="Payment amount">{p => <input {...p} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} required />}</Field>
      <Field label="Payment method">{p => <select {...p} value={method} onChange={e => setMethod(e.target.value)}><option value="check">Check</option><option value="cash">Cash</option><option value="bank transfer">Bank transfer</option><option value="card elsewhere">Card taken elsewhere</option></select>}</Field>
      <Field label={method === 'bank transfer' ? 'Transfer reference' : method === 'card elsewhere' ? 'Card slip reference' : 'Receipt or check reference'}>{p => <input {...p} value={reference} onChange={e => setReference(e.target.value)} required maxLength={200} />}</Field></div>
      {extra && <p role="status">{extra}</p>}
      <button type="submit">Record payment</button>
    </form>}
    {can(s.actor, 'payment.checkout') && s.business[0]?.stripe && net > 0 && <div className="actions">
      {['card', 'ach'].map(method => <button key={method} onClick={async () => { const outcome = await act(run('payment.checkout', { invoiceId: invoice.id, version: invoice.version, method, ...(amount ? { amount } : {}) })); if (outcome.ok) setCheckout(outcome.result.checkoutUrl ?? null) }}>Prepare test {method === 'card' ? 'card' : 'ACH'} Checkout</button>)}
      {checkout && <div role="status"><a href={checkout} target="_blank" rel="noreferrer">Open Stripe test Checkout</a><button onClick={() => setCheckout(null)}>Dismiss Checkout link</button><p>This link is shown once in this tab. Inspect Stripe before requesting another payment.</p></div>}
    </div>}
    {sources.length > 0 && can(s.actor, 'payment.allocate') && <form onSubmit={e => { e.preventDefault(); if (source) void act(run('payment.allocate', { invoiceId: invoice.id, version: invoice.version, sourceInvoiceId: source.id, sourceVersion: source.version, amount: creditAmount })) }}>
      <Field label="Credit from invoice">{p => <select {...p} value={sourceId} onChange={e => setSourceId(e.target.value)} required><option value="">Choose credit</option>{sources.map(i => <option key={i.id} value={i.id}>{i.number}</option>)}</select>}</Field>
      <Field label="Credit to apply">{p => <input {...p} value={creditAmount} onChange={e => setCreditAmount(e.target.value)} inputMode="decimal" required />}</Field><button>Apply customer credit</button>
    </form>}
    {can(s.actor, 'payment.refund') && originals.length > 0 && <form onSubmit={e => { e.preventDefault(); const p = originals.find(p => p.id === selected); if (p) void act(run('payment.refund', { invoiceId: invoice.id, version: invoice.version, paymentId: p.id, paymentVersion: p.version, amount: refundAmount, tip: refundTip, reason, balance })) }}>
      <Field label="Original payment">{p => <select {...p} value={selected} onChange={e => setSelected(e.target.value)} required><option value="">Choose payment</option>{originals.map(p => <option key={p.id} value={p.id}>{p.method} · {money((p.qboImported || p.xeroImported) ? ((p.effects ?? []).filter((e: Rec) => e.invoiceId === invoice.id).reduce((n: number, e: Rec) => n + e.amountCents, 0) / 100).toFixed(2) : p.kind === 'allocation' ? p.allocatedAmount : p.amount)} · {p.id.slice(0, 8)}</option>)}</select>}</Field>
      <Field label="Refund amount">{p => <input {...p} value={refundAmount} onChange={e => setRefundAmount(e.target.value)} inputMode="decimal" required />}</Field>
      {Number(originals.find(p => p.id === selected)?.tip ?? 0) > 0 && <Field label="Tip to refund">{p => <input {...p} value={refundTip} onChange={e => setRefundTip(e.target.value)} inputMode="decimal" required />}</Field>}
      <Field label="Refund reason">{p => <input {...p} value={reason} onChange={e => setReason(e.target.value)} required maxLength={200} />}</Field>
      <Field label="After the refund">{p => <select {...p} value={balance} onChange={e => setBalance(e.target.value)}><option value="owed">The customer owes this amount again</option><option value="credited">The invoice is reduced by this amount</option></select>}</Field>
      <button>Refund through original method</button><p className="muted">For cash, check, bank transfer or a card taken elsewhere, record only a refund already returned through that method. Stripe refunds require provider confirmation.</p>
    </form>}
    {can(s.actor, 'payment.move') && movable.length > 0 && <form onSubmit={e => { e.preventDefault(); const p = movable.find(p => p.id === moving); if (p) void act(run('payment.move', { paymentId: p.id, version: p.version, to: moveTo.trim(), reason: moveReason })) }}>
      <Field label="Payment on the wrong invoice">{p => <select {...p} value={moving} onChange={e => setMoving(e.target.value)} required><option value="">Choose payment</option>{movable.map(p => <option key={p.id} value={p.id}>{p.method} · {money(p.amount)} · {p.reference}</option>)}</select>}</Field>
      <Field label="Right invoice number">{p => <input {...p} value={moveTo} onChange={e => setMoveTo(e.target.value)} required />}</Field>
      <Field label="Why it moves">{p => <input {...p} value={moveReason} onChange={e => setMoveReason(e.target.value)} required maxLength={200} />}</Field>
      <button>Move payment</button><p className="muted">This invoice is owed again and keeps a note of the move. No money leaves the bank.</p>
    </form>}
    {moves.length > 0 && <ul className="rows" aria-label="Moved payments">{moves.map(({ p, move }) => <li key={`${p.id}:${move.at}`}><p>{money((move.amountCents / 100).toFixed(2))} moved {move.from.invoiceId === invoice.id ? `away to ${move.to.invoiceNumber}` : `here from ${move.from.invoiceNumber}`} by {move.by.name} on {move.at.slice(0, 10)}. {move.reason}</p></li>)}</ul>}
    <ul className="rows">{rows.map(p => <li key={p.id}><div><strong>{p.kind === 'refund' ? 'Refund' : p.kind === 'allocation' ? 'Credit transfer' : p.kind === 'credit' ? 'Credit' : 'Payment'} · {p.method} · {money((p.qboImported || p.xeroImported) ? ((p.effects ?? []).filter((e: Rec) => e.invoiceId === invoice.id).reduce((n: number, e: Rec) => n + e.amountCents, 0) / 100).toFixed(2) : p.kind === 'allocation' ? p.allocatedAmount : p.amount)}</strong><p>{p.kind === 'refund' && Number(p.tip ?? 0) > 0 ? `Tip refunded ${money(p.tip)} · ` : ''}{p.status}{p.providerReference ? ` · ${p.providerReference}` : ''}{p.reference ? ` · ${p.reference}` : ''}</p>{p.kind === 'refund' && p.status === 'reserved' && <p>Outcome unknown. Inspect Stripe; do not send another refund.</p>}
      {p.kind === 'refund' && p.status === 'pending' && can(s.actor, 'payment.refundRefresh') && <button onClick={() => act(run('payment.refundRefresh', { refundId: p.id, version: p.version }))}>Refresh refund status</button>}
      {p.status === 'paid' && !p.xeroImported && !['allocation', 'credit'].includes(p.kind) && can(s.actor, 'payment.receipt') && <button onClick={() => act(run('payment.receipt', { paymentId: p.id, version: p.version }))}>Email {p.kind === 'refund' ? 'refund' : 'payment'} receipt</button>}</div></li>)}</ul>
  </section>
}

function CheckoutEnrollment({ s, invoice, run }: { s: Glove; invoice: Rec; run: Run }) {
  const money = useMoney()
  const { error, act, setError } = useAction()
  const [planId, setPlanId] = useState(''), [confirmedTerms, setConfirmedTerms] = useState('')
  const [declined, setDeclined] = useState(false)
  const enrolled = s.agreements?.find(a => a.invoiceId === invoice.id)
  if (enrolled) return <>
    <Problem error={error} />
    <p role="status">Maintenance agreement recorded · <a href={`/document?kind=agreement&id=${enrolled.id}`}>{enrolled.plan.name}</a> · {money(enrolled.plan.price)}</p>
  </>

  const job = s.jobs.find(j => j.id === invoice.jobId)
  const site = s.sites.find(x => x.id === job?.siteId && x.customerId === invoice.customerId)
  const plans = (s.plans ?? []).filter(p => !p.archived)
  if (!can(s.actor, 'agreement.enrollCheckout') || !['approved', 'exported'].includes(invoice.status) || invoice.openingBalance || !site || !plans.length) return null

  const plan = plans.find(p => p.id === planId)
  const terms = plan ? `${plan.id}/${plan.version}` : ''
  const accepted = !!plan && confirmedTerms === terms
  return <section aria-label="Maintenance plan enrollment">
    <h4>Maintenance plan enrollment</h4>
    {declined ? <><p role="status">Continuing without a maintenance plan.</p><button type="button" onClick={() => setDeclined(false)}>Offer a plan again</button></> : <form onSubmit={e => {
      e.preventDefault()
      if (plan && accepted) void act(run('agreement.enrollCheckout', { invoiceId: invoice.id, invoiceVersion: invoice.version, planId: plan.id, planVersion: plan.version, accepted }))
    }}>
      <p>Service site · {site.address}</p>
      <Field label="Maintenance plan">{p => <select {...p} value={planId} onChange={e => { setPlanId(e.target.value); setConfirmedTerms(''); setError(null) }} required><option value="">Choose a plan</option>{plans.map(p => <option key={p.id} value={p.id}>{p.name} · {money(p.price)}</option>)}</select>}</Field>
      {plan && <><p>{money(plan.price)} for {plan.termMonths} months · {plan.includedVisits} included {plan.includedVisits === 1 ? 'visit' : 'visits'} ({plan.visitServiceName}) · {plan.repairDiscountPercent}% off repairs{plan.priorityBooking ? ' · Priority booking' : ''}</p>
        <label className="check-line"><input type="checkbox" checked={accepted} onChange={e => setConfirmedTerms(e.target.checked ? terms : '')} required /> Customer accepted this plan</label></>}
      <p className="muted">Record the agreement here and collect the invoice payment separately.</p>
      <Problem error={error} />
      <div className="actions">
        <button type="submit" disabled={!accepted}>Record plan acceptance</button>
        <button type="button" onClick={() => { setDeclined(true); setConfirmedTerms(''); setError(null) }}>Continue without a plan</button>
      </div>
    </form>}
  </section>
}
