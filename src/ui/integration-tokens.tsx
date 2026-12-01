import { useState } from 'react'
import { roleName, when, type Glove, type Rec, type Run } from './api'
import { Badge, Empty, Field, Problem, useAction } from './controls'
import { roleOptions } from './custom-roles'
import { branchName } from './branches'
import type { WebhookType } from '../glove/webhooks'

// API-002 and API-006: the owner issues a named integration token acting
// as one role (optionally for one branch), sees it once, and revokes it.

const blank = { name: '', role: 'dispatcher', branchId: '' }
const fieldRoles = new Set(['owner', 'technician', 'subcontractor'])

export function IntegrationTokens({ s, run }: { s: Glove; run: Run }) {
  const [form, setForm] = useState(blank)
  const [issued, setIssued] = useState<{ name: string; token: string } | null>(null)
  const { error, act } = useAction()
  const zone = s.business[0]?.timezone ?? 'UTC'
  const issue = () => act(run('token.issue', { name: form.name, role: form.role, ...(form.branchId ? { branchId: form.branchId } : {}) }), r => { setIssued({ name: r.name, token: r.token }); setForm(blank) })
  const tokens = s.integrationTokens ?? []
  return <><section className="panel"><h2>Integration tokens</h2>
    <p className="muted">A token lets another system call Glove's documented doors as one role. Glove keeps only a fingerprint of it.</p>
    {issued && <div className="notice" role="status"><strong>Copy the token for {issued.name} now; Glove never shows it again.</strong><p><code className="secret">{issued.token}</code></p><button onClick={() => setIssued(null)}>I have copied it</button></div>}
    {!tokens.length ? <Empty title="No tokens yet">Issue one for each system that connects, so you can revoke it alone.</Empty> : <ul className="rows">{[...tokens].reverse().map((t: Rec) => <li key={t.id}><div><strong>{t.name}</strong> {t.revokedAt ? <Badge tone="grey">Revoked</Badge> : <Badge tone="green">Active</Badge>}
      <p className="muted">{[`Acts as ${roleName(t.role, s.roles)}`, t.branchId === null ? 'every branch' : t.branchId === 'main' ? 'Main business only' : `${branchName(s, t.branchId)} only`, `issued ${when(t.createdAt, zone)}`, t.lastUsedAt ? `last used ${when(t.lastUsedAt, zone)}` : 'never used', t.revokedAt && `revoked ${when(t.revokedAt, zone)}`].filter(Boolean).join(' · ')}</p></div>
      {!t.revokedAt && <button onClick={() => act(run('token.revoke', { tokenId: t.id }))}>Revoke</button>}</li>)}</ul>}
    <form onSubmit={e => { e.preventDefault(); void issue() }}>
      <h3>Issue a token</h3>
      <div className="form-grid">
        <Field label="Name">{p => <input {...p} value={form.name} maxLength={80} onChange={e => setForm({ ...form, name: e.target.value })} required />}</Field>
        <Field label="Acts as">{p => <select {...p} value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}>{roleOptions(s).filter(o => !fieldRoles.has(String(o.props.value)))}</select>}</Field>
        {!!s.branches?.length && <Field label="Branch">{p => <select {...p} value={form.branchId} onChange={e => setForm({ ...form, branchId: e.target.value })}><option value="">Every branch</option><option value="main">Main business only</option>{s.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}</Field>}
      </div>
      <div className="actions"><button type="submit">Issue token</button></div>
    </form>
    <Problem error={error} />
  </section>{s.webhookSubscriptions && <SignedWebhooks s={s} run={run} zone={zone} />}</>
}

const webhookLabels: Record<WebhookType, string> = { 'visit.booked': 'Visit booked', 'invoice.paid': 'Invoice paid' }
const webhookEvents = Object.keys(webhookLabels) as WebhookType[]
const webhookBlank = { name: '', endpoint: '', branchId: '', events: webhookEvents }
const outcomes: Record<string, string> = {
  delivered: 'Accepted', refused: 'Private or disallowed destination', dns: 'DNS lookup failed',
  network: 'No response confirmed', http: 'Receiver did not accept', unconfirmed: 'Outcome unknown', sending: 'Sending',
}

function SignedWebhooks({ s, run, zone }: { s: Glove; run: Run; zone: string }) {
  const [form, setForm] = useState(webhookBlank)
  const [issued, setIssued] = useState<{ name: string; secret: string } | null>(null)
  const { error, act } = useAction()
  const subscribe = () => act(run('webhook.subscribe', { ...form, branchId: form.branchId || null }), result => {
    setIssued({ name: result.name, secret: result.signingSecret })
    setForm(webhookBlank)
  })
  const subscriptions = s.webhookSubscriptions ?? []
  const deliveries = s.webhookDeliveries ?? []
  return <section className="panel">
    <h2>Signed webhooks</h2>
    <p className="muted">Send booking and paid-invoice events to a public HTTPS endpoint.</p>
    {issued && <div className="notice" role="status"><strong>Copy the signing secret for {issued.name} now. Glove shows it once.</strong>
      <p><code className="secret">{issued.secret}</code></p><button onClick={() => setIssued(null)}>I have copied it</button></div>}
    {subscriptions.length ? <ul className="rows">{subscriptions.map(subscription => <li key={subscription.id}>
      <div><strong>{subscription.name}</strong> <Badge tone={subscription.disabledAt ? 'grey' : 'green'}>{subscription.disabledAt ? 'Disabled' : 'Active'}</Badge>
        <p className="muted">{subscription.origin} · {subscription.branchId === null ? 'Every branch' : branchName(s, subscription.branchId)} · {subscription.events.map(type => webhookLabels[type]).join(', ')}</p></div>
      {!subscription.disabledAt && <button onClick={() => act(run('webhook.disable', { subscriptionId: subscription.id }), () => setIssued(null))}>Disable</button>}
    </li>)}</ul> : <Empty title="No subscriptions" />}
    <form onSubmit={e => { e.preventDefault(); void subscribe() }}>
      <h3>Add a subscription</h3>
      <div className="form-grid">
        <Field label="Subscription name">{p => <input {...p} value={form.name} maxLength={80} onChange={e => setForm({ ...form, name: e.target.value })} required />}</Field>
        <Field label="HTTPS endpoint">{p => <input {...p} type="url" value={form.endpoint} maxLength={2048} onChange={e => setForm({ ...form, endpoint: e.target.value })} required />}</Field>
        {!!s.branches?.length && <Field label="Subscription branch">{p => <select {...p} value={form.branchId} onChange={e => setForm({ ...form, branchId: e.target.value })}>
          <option value="">Every branch</option><option value="main">Main business only</option>
          {s.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>}</Field>}
        {webhookEvents.map(type => <label key={type}><input type="checkbox" checked={form.events.includes(type)} onChange={e => setForm({
          ...form, events: e.target.checked ? [...form.events, type] : form.events.filter(value => value !== type),
        })} /> {webhookLabels[type]}</label>)}
      </div>
      <div className="actions"><button type="submit" disabled={!form.events.length}>Add subscription</button></div>
    </form>
    <Problem error={error} />
    <h3>Delivery log</h3>
    {deliveries.length ? <ul className="rows">{deliveries.map(delivery => <li key={delivery.id}>
      <div><strong>{webhookLabels[delivery.type]}</strong> <Badge tone={delivery.state === 'delivered' ? 'green' : ['refused', 'failed'].includes(delivery.state) ? 'red' : 'grey'}>{delivery.state}</Badge>
        <p className="muted">{delivery.name} · {when(delivery.at, zone)}</p>
        <p className="muted">Event <code>{delivery.eventId}</code></p>
        {delivery.nextAttemptAt && <p>Next attempt {when(delivery.nextAttemptAt, zone)}</p>}
        {delivery.attempts.map(attempt => <p key={attempt.attempt} className="muted">Attempt {attempt.attempt} · {when(attempt.at, zone)} · {outcomes[attempt.outcome] ?? attempt.outcome}{attempt.httpStatus !== null ? ` (HTTP ${attempt.httpStatus})` : ''}</p>)}</div>
    </li>)}</ul> : <Empty title="No deliveries yet" />}
  </section>
}
