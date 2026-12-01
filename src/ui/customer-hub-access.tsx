import { useState } from 'react'
import { when, type Glove, type Rec, type Run } from './api'
import { Field, Problem, useAction } from './controls'
import { can } from './roles'

export function CustomerHubAccess({ s, customer, run }: { s: Glove; customer: Rec; run: Run }) {
  const action = useAction()
  const [issued, setIssued] = useState<{ id: string; url: string } | null>(null)
  const [notice, setNotice] = useState('')
  if (!can(s.actor, 'customer.hubLink') || customer.archived || customer.mergedInto) return null
  const link = s.customerHubLinks?.find(link => link.customerId === customer.id)
  const url = issued && issued.id === link?.id ? issued.url : ''
  async function create() {
    setIssued(null)
    setNotice('')
    const result = await action.act(run('customer.hubLink', { customerId: customer.id }))
    if (!result.ok) return
    const { id, token } = result.result
    if (token) setIssued({ id, url: `${location.origin}/customer-hub#token=${token}` })
    else setNotice('Create a new link to get a shareable address.')
  }
  return <section className="panel" aria-label={`Customer hub access for ${customer.name}`}>
    <h2>Customer hub access</h2>
    <p>{customer.name}</p>
    <p>Share this seven-day link privately with the customer. Anyone who opens it can read their quotes, upcoming visits, invoices and receipts.</p>
    <div className="actions">
      <button type="button" onClick={() => void create()}>{link ? 'Replace hub link' : 'Create hub link'}</button>
      {link && <button type="button" onClick={() => void action.act(run('customer.hubLinkRevoke', { customerId: customer.id, linkId: link.id }), () => { setIssued(null); setNotice('Hub link revoked.') })}>Revoke hub link</button>}
    </div>
    {link && <p>Link expiration · {when(link.expiresAt, s.business[0]?.timezone ?? 'UTC')}</p>}
    {url && <Field label="Customer hub link (shown once)">{props => <textarea {...props} value={url} readOnly onFocus={e => e.target.select()} />}</Field>}
    {notice && <p role="status">{notice}</p>}
    <Problem error={action.error} />
  </section>
}
