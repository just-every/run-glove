import { useId, useState } from 'react'
import { addWayToPay, howToPay, invoiceSaysHowToPay, noWayToPay } from '../glove/way-to-pay'
import type { Glove, Rec, Run } from './api'
import { Field, Problem, useAction, useMoney } from './controls'
import { can } from './roles'

// Approving a draft: what is missing from the bill, what the button does, and the button.

export function ApproveInvoice({ s, invoice, customer, run }: { s: Glove; invoice: Rec; customer?: Rec; run: Run }) {
  const rev = invoice.revisions.at(-1), money = useMoney(rev.totals.currency), told = useId()
  const [po, setPo] = useState(invoice.poNumber ?? '')
  const { error, act } = useAction()
  if (invoice.status !== 'draft' || invoice.openingBalance) return null
  const to = customer?.apEmail || customer?.email
  const later = !to ? `${customer?.name ?? 'The customer'} has no email address; once approved, print it or save it as a PDF.`
    : s.mailConnected ? `Once approved, email it to ${to} from this page.` : `Once approved, print it or save it as a PDF; customer email is not connected yet.`
  return <>
    {!invoiceSaysHowToPay(s.business[0]) && <WayToPay s={s} run={run} />}
    {can(s.actor, 'invoice.approve') && <>
      {customer?.requirePo && !invoice.poNumber && <Field label="Purchase-order number" hint={`${customer.name} requires one on its invoices`}>{p => <input {...p} value={po} onChange={e => setPo(e.target.value)} />}</Field>}
      <button className="primary" aria-describedby={told} onClick={() => act(run('invoice.approve', { invoiceId: invoice.id, version: invoice.version, revision: rev.n, ...(po ? { poNumber: po } : {}) }))}>Approve revision {rev.n} at {money(rev.totals.total)} · emails nobody</button>
      <p className="muted" id={told}>It stays {invoice.number}, gets its issue and due dates, and is frozen: a later change is a new revision with its own approval. {later}</p>
      <Problem error={error} />
    </>}
  </>
}

/** The bill does not say how to pay. The owner can put that right here, for this and every later invoice. */
function WayToPay({ s, run }: { s: Glove; run: Run }) {
  const { error, act } = useAction(), [words, setWords] = useState('')
  const b = s.business[0], template = b?.documentTemplates?.invoice ?? { heading: 'Invoice', terms: '', footer: '' }
  if (!b || !can(s.actor, 'document.template')) return <p className="problem late" role="status">{noWayToPay} {addWayToPay}</p>
  const save = () => act(run('document.template', { kind: 'invoice', version: b.version, heading: template.heading, footer: template.footer, terms: [template.terms, `${howToPay} ${words.trim()}`].filter(Boolean).join('\n\n') }))
  return <form className="problem late way-to-pay" aria-label="How to pay" onSubmit={e => { e.preventDefault(); void save() }}>
    <strong>{noWayToPay}</strong>
    <Field label="Bank account or payment link" hint="Shown on this and every later invoice. Change it under Team → Document templates.">{p => <input {...p} value={words} onChange={e => setWords(e.target.value)} maxLength={500} required />}</Field>
    <button type="submit">Add to invoices</button>
    <p>You can also approve without it.</p>
    <Problem error={error} />
  </form>
}
