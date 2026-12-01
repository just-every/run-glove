import { useState } from 'react'
import type { Glove, Rec, Run } from './api'
import { Field, Problem, useAction } from './controls'
import { can } from './roles'

function canManageReminders(s: Glove, command: string) {
  return s.actor.role === 'owner' && !s.actor.branch && can(s.actor, command)
}

export function PaymentReminderConsent({ s, customer, run }: { s: Glove; customer: Rec; run: Run }) {
  const { error, act } = useAction()
  if (!canManageReminders(s, 'reminder.consent') || customer.mergedInto) return null

  const address = customer.apEmail || customer.email
  const consent = customer.automaticEmail?.payments
  const active = consent?.enabled === true && consent.address === address
  const save = (enabled: boolean, reference: string) => act(run('reminder.consent', {
    customerId: customer.id, version: customer.version, purpose: 'payments', enabled, reference,
  }))

  return <section className="panel" aria-label="Payment reminder consent">
    <h2>Payment reminder consent</h2>
    <p style={{ overflowWrap: 'anywhere' }}>{address ? <>Billing email <strong>{address}</strong></> : 'Add a billing email to record consent.'}</p>
    <p role="status">{active ? 'Consent recorded for the current billing email.' :
      consent?.enabled ? 'Consent was recorded for a different billing email.' :
      consent ? 'Consent withdrawn.' : 'No consent recorded.'}</p>
    {address && !active && <ConsentForm key="record" enable onSubmit={save} />}
    {consent?.enabled && <ConsentForm key="withdraw" enable={false} onSubmit={save} />}
    <Problem error={error} />
  </section>
}

function ConsentForm({ enable, onSubmit }: { enable: boolean; onSubmit: (enable: boolean, reference: string) => void }) {
  const [reference, setReference] = useState('')
  return <form onSubmit={e => { e.preventDefault(); if (reference.trim()) onSubmit(enable, reference.trim()) }}>
    <Field label={enable ? 'Consent reference' : 'Withdrawal reference'}>{p => <input {...p} value={reference} onChange={e => setReference(e.target.value)} maxLength={300} required />}</Field>
    <div className="actions"><button type="submit" disabled={!reference.trim()}>{enable ? 'Record consent' : 'Withdraw consent'}</button></div>
  </form>
}

export function InvoiceReminderDispute({ s, invoice, run }: { s: Glove; invoice: Rec; run: Run }) {
  const [reason, setReason] = useState('')
  const { error, act } = useAction()
  if (!canManageReminders(s, 'invoice.dispute') || invoice.erasedAt) return null
  if (!invoice.dispute && !invoice.dates && !invoice.revisions.some((revision: Rec) => revision.approval)) return null

  const dispute = invoice.dispute
  const active = dispute?.active === true
  return <section aria-label="Invoice dispute">
    <h3>Invoice dispute</h3>
    <p role="status">{active ? 'Payment reminders paused for this dispute.' : dispute ? 'Dispute resolved.' : 'No active dispute.'}</p>
    {dispute && <p style={{ overflowWrap: 'anywhere' }}>{dispute.reason}</p>}
    <form onSubmit={e => {
      e.preventDefault()
      void act(run('invoice.dispute', {
        invoiceId: invoice.id, version: invoice.version, disputed: !active, reason: reason.trim(),
      }))
    }}>
      <Field label={active ? 'Resolution reason' : 'Dispute reason'}>{p => <input {...p} value={reason} onChange={e => setReason(e.target.value)} maxLength={500} required />}</Field>
      <div className="actions"><button type="submit" disabled={!reason.trim()}>{active ? 'Resolve dispute' : 'Record dispute and pause reminders'}</button></div>
    </form>
    <Problem error={error} />
  </section>
}
