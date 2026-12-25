import { useState } from 'react'
import type { Failure, Glove, MissedCall, Outcome, Run } from './api'
import { fieldError } from './calls/setup'
import { Confirm } from './confirm'
import { Field, Problem, useAction } from './controls'
import { reachedAs } from './phone-number'
import { can } from './roles'
import { ServiceCallForm } from './service-call'

// COMM-009: what opens under one missed call: a note, whose call it was, the
// job that came of it, or why nobody needs to call back.

type Send = (type: string, payload?: object) => Promise<Outcome>

export function CallNote({ note, setNote, send, error, mayClose }: { note: string; setNote: (note: string) => void; send: Send; error: Failure | null; mayClose: boolean }) {
  return <form className="call-panel" aria-label="Note on this call" onSubmit={e => { e.preventDefault(); void send('call.note', { note }) }}>
    <Field label="Note" error={fieldError(error, 'note')}>{p => <textarea {...p} value={note} onChange={e => setNote(e.target.value)} maxLength={2000} required />}</Field>
    <div className="actions"><button type="submit">Save note</button>{mayClose && <button type="button" disabled={!note.trim()} onClick={() => void send('call.close', { how: 'calledBack', note })}>Save note and mark called back</button>}</div>
  </form>
}

export function CallLink({ s, line, send }: { s: Glove; line: MissedCall; send: Send }) {
  const [customerId, setCustomerId] = useState('')
  const same = new Set((line.candidates ?? []).map(c => c.id))
  const others = s.customers.filter(c => !c.mergedInto && !c.erasedAt && !c.archived && !same.has(c.id) && c.id !== line.customer?.id).sort((a, b) => a.name.localeCompare(b.name))
  return <form className="call-panel" aria-label="Link to customer" onSubmit={e => { e.preventDefault(); void send('call.link', { customerId }) }}>
    <Field label="Who called">{p => <select {...p} value={customerId} onChange={e => setCustomerId(e.target.value)} required><option value="">Choose the customer</option>
      {same.size > 0 && <optgroup label="Have this number">{line.candidates!.map(c => <option key={c.id} value={c.id}>{reachedAs(c)}</option>)}</optgroup>}
      <optgroup label={same.size ? 'Other customers' : 'Customers'}>{others.map(c => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ''}</option>)}</optgroup>
    </select>}</Field>
    <div className="actions"><button type="submit">Link this call</button></div>
  </form>
}

export function CallCustomer({ line, send, error, mayLink }: { line: MissedCall; send: Send; error: Failure | null; mayLink: boolean }) {
  const [form, setForm] = useState({ name: '', address: '', email: '', phone: '' })
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value })
  const known = error?.code === 'DUPLICATE' && error.details?.name ? error.details as { customerId: string; name: string } : null
  const save = (another = false) => send('call.customer', { name: form.name, ...(form.address ? { address: form.address } : {}), ...(form.email ? { email: form.email } : {}), ...(!line.caller && form.phone ? { phone: form.phone } : {}), ...(another ? { another: true } : {}) })
  return <form className="call-panel" aria-label="New customer from this call" onSubmit={e => { e.preventDefault(); void save() }}>
    <div className="form-grid">
      <Field label="Name" error={fieldError(error, 'name')}>{p => <input {...p} value={form.name} onChange={set('name')} autoComplete="off" required />}</Field>
      <Field label="Address of the work (optional)" error={fieldError(error, 'address')}>{p => <input {...p} value={form.address} onChange={set('address')} autoComplete="off" />}</Field>
      <Field label="Email (optional)" error={fieldError(error, 'email')}>{p => <input {...p} type="email" value={form.email} onChange={set('email')} autoComplete="off" />}</Field>
      {!line.caller && <Field label="Phone (optional)" hint={line.passedOn ? 'Your main number was passed on instead of the caller’s.' : 'The caller withheld their number.'} error={fieldError(error, 'phone')}>{p => <input {...p} type="tel" value={form.phone} onChange={set('phone')} autoComplete="off" />}</Field>}
    </div>
    {!error?.details?.field && <Problem error={error} />}
    <div className="actions">{known ? <>
      {mayLink && <button type="button" className="primary" onClick={() => void send('call.link', { customerId: known.customerId })}>Link to {known.name}</button>}
      <button type="button" onClick={() => void save(true)}>Add another customer</button>
    </> : <button type="submit">Save customer</button>}</div>
  </form>
}

/** The desk's own service-call form, named after the latest note. A customer without an address needs one first. */
export function CallJob({ s, run, callId, about, customer, done }: { s: Glove; run: Run; callId: string; about: string; customer: { id: string; name: string }; done: () => void }) {
  const [address, setAddress] = useState('')
  const { error, act } = useAction()
  if (s.sites.some(x => x.customerId === customer.id)) return <ServiceCallForm s={s} run={run} customerId={customer.id} call={{ id: callId, text: about }} done={done} />
  if (!can(s.actor, 'site.save')) return <p className="call-panel">{customer.name} has no address yet. Add one under <a href={`#customers/${customer.id}`}>Customers</a> first.</p>
  return <form className="call-panel" aria-label="Address for the new job" onSubmit={e => { e.preventDefault(); void act(run('site.save', { customerId: customer.id, address })) }}>
    <Field label="Address of the work" hint={`${customer.name} has no address yet. The job needs one.`} error={fieldError(error, 'address')}>{p => <input {...p} value={address} onChange={e => setAddress(e.target.value)} autoComplete="off" required maxLength={500} />}</Field>
    {!error?.details?.field && <Problem error={error} />}
    <div className="actions"><button type="submit">Save address</button></div>
  </form>
}

export function CloseCall({ line, send, mayBlock }: { line: MissedCall; send: Send; mayBlock: boolean }) {
  return <div className="call-panel" role="group" aria-label="Close without calling back">
    <p>Close without calling back:</p>
    <div className="actions"><button type="button" onClick={() => void send('call.close', { how: 'noNeed' })}>No need to call back</button><button type="button" onClick={() => void send('call.close', { how: 'unwanted' })}>Unwanted call</button>
      {mayBlock && line.caller && <Confirm ask="Block this number" danger yes="Block it" no="Do not block" question="This blocks the number for the whole company: the caller hears a busy tone, no phone rings and the call is not listed. The owner can undo it under Calls." onYes={() => void send('call.block')} />}</div>
  </div>
}
