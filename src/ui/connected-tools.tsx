import { useEffect, useState } from 'react'
import { byId, when, type Glove, type Rec, type Run } from './api'
import { Badge, Field, Problem, useAction } from './controls'
import { can } from './roles'

// BOOK-018, COMM-029: the owner connects the company's website and review tool
// (Team); a request that came from the website shows what is still missing with
// what to ask (Quotes); a customer's open complaints are kept (Customers).

function useTools(s: Glove) {
  const [tools, setTools] = useState<any>(null), [again, setAgain] = useState(0)
  useEffect(() => {
    let live = true
    void fetch('/api/glove/tools', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.ok ? r.json() : null).then((body: any) => {
      if (!live) return
      setTools(body)
      // An event on its way settles moments after the command that caused it.
      if (again < 3 && body?.deliveries?.some((d: Rec) => d.state === 'waiting')) setTimeout(() => { if (live) setAgain(again + 1) }, 2000)
    }).catch(() => {})
    return () => { live = false }
  }, [s.version, again])
  return [tools, () => setAgain(0)] as const
}

export function ConnectedTools({ s, run }: { s: Glove; run: Run }) {
  const [tools, refresh] = useTools(s), zone = s.business[0]?.timezone ?? 'America/Chicago'
  if (!s.business.length || !tools || !can(s.actor, 'tool.connect')) return null
  return <section className="panel" aria-label="Connected tools" style={{ overflowWrap: 'anywhere' }}><h2>Connected tools</h2>
    <Website run={run} website={tools.website} zone={zone} />
    <Reviews s={s} run={run} reviews={tools.reviews} deliveries={tools.deliveries} zone={zone} refresh={refresh} />
  </section>
}

const tones = { waiting: 'grey', retrying: 'gold', delivered: 'green', failed: 'red' } as const

function Reviews({ s, run, reviews, deliveries, zone, refresh }: { s: Glove; run: Run; reviews: any; deliveries: Rec[]; zone: string; refresh: () => void }) {
  const [address, setAddress] = useState(reviews?.address ?? ''), [secret, setSecret] = useState(''), [since, setSince] = useState(''), [said, setSaid] = useState('')
  const { error, act } = useAction()
  const send = (type: string, payload: Record<string, unknown>,done?: (r: Rec) => void) => act(run(type, payload), (r: Rec) => { setSaid(''); done?.(r); refresh() })
  return <section aria-label="Review tool"><h3>Review tool</h3>
    <p className="muted">Each finished job, and each finished visit of a repeating series, is sent to your review tool with the customer’s name, email and phone, the service, the suburb or town, and whether the bill is open or paid. It is also told when a complaint, redo or dispute is open and when a person does not want to be contacted. Prices, notes, access details and photos are never sent.</p>
    {reviews && <p>Connected to {reviews.receiver} {when(reviews.connectedAt, zone)} by {reviews.connectedBy} · {reviews.counts.delivered} delivered, {reviews.counts.waiting} waiting, {reviews.counts.retrying} retrying, {reviews.counts.failed} failed · jobs finished since {when(reviews.sendsJobsFinishedSince, zone)}</p>}
    {reviews?.problem && <p role="alert" className="warning">{reviews.problem} {reviews.next}</p>}
    <form onSubmit={e => { e.preventDefault(); void send('tool.connect', { tool: 'reviews', address, secret }, () => setSecret('')) }}>
      <Field label="Address from your review tool">{p => <input {...p} type="url" value={address} onChange={e => setAddress(e.target.value)} required autoComplete="off" />}</Field>
      <Field label="Signing secret from your review tool" hint="Stored encrypted and never shown again. Enter it again after restoring to a new installation.">{p => <input {...p} type="password" value={secret} onChange={e => setSecret(e.target.value)} required autoComplete="off" />}</Field>
      <div className="actions"><button type="submit">{reviews ? 'Save address and secret' : 'Connect the review tool'}</button>
        {reviews && <button type="button" className="quiet" onClick={() => void send('tool.connect', { tool: 'reviews', disconnect: true }, () => setAddress(''))}>Disconnect the review tool</button>}</div>
    </form>
    {reviews && <form className="inline-form" onSubmit={e => { e.preventDefault(); void send('tool.sendEarlier', { since }, r => setSaid(`${r.jobs} earlier finished job${r.jobs === 1 ? '' : 's'} will be sent.`)) }}>
      <Field label="Also send jobs finished since" hint="Jobs finished before you connected are sent only if you ask here.">{p => <input {...p} type="date" value={since} onChange={e => setSince(e.target.value)} required />}</Field>
      <button type="submit">Send earlier jobs</button></form>}
    {said && <p role="status">{said}</p>}
    <Problem error={error} />
    {deliveries?.length > 0 && <ul className="rows" aria-label="Sent to the review tool">{deliveries.map(d => <li key={d.eventId}><div>
      <strong>{byId(s.customers, d.customerId)?.name ?? 'Customer'}</strong> <Badge tone={tones[d.state as keyof typeof tones]}>{d.state}</Badge>
      <p className="muted">{d.type === 'job.finished' ? `Finished ${byId(s.jobs, d.jobId)?.number ?? 'job'}` : d.undone ? 'Finished job undone' : 'Customer changed'} {when(d.occurredAt, zone)}{d.openProblem ? ' · problem open' : ''}{d.doNotContact ? ' · do not contact' : ''}{d.at ? ` · ${d.state === 'delivered' ? 'taken' : 'last tried'} ${when(d.at, zone)}` : ''}</p>
      {(d.reason || d.state !== 'delivered') && <p>{d.reason} {d.next}</p>}
      {['failed', 'retrying'].includes(d.state) && reviews && can(s.actor, 'tool.send') && <button type="button" onClick={() => void send('tool.send', { eventId: d.eventId })}>Send again</button>}</div></li>)}</ul>}
  </section>
}

const kinds = { complaint: 'Complaint', redo: 'Redo', dispute: 'Dispute' } as const

/** COMM-029: what this customer is unhappy about, until the desk settles it. */
export function CustomerProblems({ s, run, customer }: { s: Glove; run: Run; customer: Rec }) {
  const [form, setForm] = useState({ kind: 'complaint', jobId: '', note: '' }), [outcome, setOutcome] = useState<Record<string, string>>({}), { error, act } = useAction()
  const problems: Rec[] = customer.problems ?? [], zone = s.business[0]?.timezone ?? 'America/Chicago', note = can(s.actor, 'customer.problem'), settle = can(s.actor, 'customer.problemClose')
  if (!problems.length && !note) return null
  return <section className="panel" aria-label="Complaints and disputes"><h2>Complaints and disputes</h2>
    {problems.length > 0 && <ul className="rows">{problems.map(p => <li key={p.id}><div><strong>{kinds[p.kind as keyof typeof kinds]}</strong> <Badge tone={p.closedAt ? 'green' : 'red'}>{p.closedAt ? 'settled' : 'open'}</Badge>
      <p>{p.note}</p><p className="muted">{p.jobId ? `${byId(s.jobs, p.jobId)?.number ?? 'Job'} · ` : ''}noted {when(p.openedAt, zone)} by {p.openedBy.name}{p.closedAt ? ` · settled ${when(p.closedAt, zone)} by ${p.closedBy.name}: ${p.outcome}` : ''}</p>
      {!p.closedAt && settle && <form className="inline-form" onSubmit={e => { e.preventDefault(); void act(run('customer.problemClose', { customerId: customer.id, version: customer.version, problemId: p.id, outcome: outcome[p.id] ?? '' })) }}>
        <Field label="How it was settled">{f => <input {...f} value={outcome[p.id] ?? ''} onChange={e => setOutcome({ ...outcome, [p.id]: e.target.value })} required maxLength={1000} />}</Field><button type="submit">Mark settled</button></form>}</div></li>)}</ul>}
    {note && <form onSubmit={e => { e.preventDefault(); void act(run('customer.problem', { customerId: customer.id, version: customer.version, kind: form.kind, ...(form.jobId ? { jobId: form.jobId } : {}), note: form.note }), () => setForm({ kind: 'complaint', jobId: '', note: '' })) }}>
      <div className="form-grid">
        <Field label="What it is">{p => <select {...p} value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })}>{Object.entries(kinds).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>}</Field>
        <Field label="About which job (optional)">{p => <select {...p} value={form.jobId} onChange={e => setForm({ ...form, jobId: e.target.value })}><option value="">Not one job</option>{s.jobs.filter(j => j.customerId === customer.id).map(j => <option key={j.id} value={j.id}>{j.number} {j.title}</option>)}</select>}</Field>
        <Field label="What the customer said">{p => <input {...p} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} required maxLength={1000} />}</Field>
      </div><div className="actions"><button type="submit">Note it</button></div></form>}
    <Problem error={error} />
  </section>
}

function Website({ run, website, zone }: { run: Run; website: any; zone: string }) {
  const [shown, setShown] = useState<{ address: string; secret: string } | null>(null), { error, act } = useAction()
  const connect = () => act(run('tool.connect', { tool: 'website' }), (r: Rec) => { if (r.secret) setShown({ address: r.address, secret: r.secret }) })
  return <section aria-label="Company website"><h3>Company website</h3>
    <p className="muted">A form sent on your website becomes a request with its customer. Someone already here is matched only by the same email or phone. Whatever the form left out is listed on the request. Nobody is written to automatically.</p>
    {website && <p>Connected {when(website.connectedAt, zone)} by {website.connectedBy} · {website.requests} request{website.requests === 1 ? '' : 's'}{website.lastRequestAt ? `, last ${when(website.lastRequestAt, zone)}` : ' so far'}</p>}
    {website?.problem && <p role="alert" className="warning">{website.problem} {website.next}</p>}
    {shown && <div className="notice prepared" role="status"><p>In your website tool, enter the address <code>{shown.address}</code> and the signing secret <code>{shown.secret}</code>. The secret is shown only now. In Pane this is under Inquiries → Sales tool.</p><button type="button" onClick={() => setShown(null)}>I saved it</button></div>}
    <div className="actions"><button type="button" onClick={() => void connect()}>{website ? 'Make a new secret' : 'Connect the website'}</button>
      {website && <button type="button" className="quiet" onClick={() => void act(run('tool.connect', { tool: 'website', disconnect: true }), () => setShown(null))}>Disconnect the website</button>}</div>
    {website && <p className="muted">A new secret stops the earlier one at once. Save it in the website tool straight away.</p>}
    <Problem error={error} />
  </section>
}

/** What a website request said beside its message, and what is still missing. */
export function WebsiteDetails({ s, e }: { s: Glove; e: Rec }) {
  const w = e.website, customer = byId(s.customers, e.customerId)
  if (!w) return null
  const other = w.joined === 'existing' && w.contact.name && w.contact.name.toLowerCase() !== customer?.name?.toLowerCase()
  const possible = (w.possible ?? []).map((id: string) => byId(s.customers, id)?.name).filter(Boolean)
  return <section aria-label="Website request details">
    {e.missing?.length > 0 && <div className="notice"><strong>Still missing</strong><ul>{e.missing.map((m: Rec) => <li key={m.field}><strong>{m.field[0].toUpperCase() + m.field.slice(1)}.</strong> {m.ask}</li>)}</ul></div>}
    {w.joined === 'existing' && <p className="muted">Matched to this customer by email or phone.{other ? ` The form was sent by ${w.contact.name}.` : ''}</p>}
    {possible.length > 0 && <p>Possibly one of these customers, who share the phone or email given: {possible.join(', ')}. Review them under Customers.</p>}
    {w.preferredTimes && <p>Preferred time: {w.preferredTimes}</p>}
    {(w.page || w.source) && <p className="muted">{[w.page && `From page ${w.page}`, w.source && `came from ${[w.source, w.medium, w.campaign].filter(Boolean).join(' / ')}`].filter(Boolean).join(' · ')}</p>}
    {w.consent && <details><summary>What the person agreed to</summary><p style={{ whiteSpace: 'pre-line' }}>{w.consent.text}</p></details>}
    {w.text && <details><summary>Whole message</summary><p style={{ whiteSpace: 'pre-line' }}>{w.text}</p></details>}
  </section>
}

/** Puts an address learned later on a request that has none. */
export function RequestSite({ s, run, e }: { s: Glove; run: Run; e: Rec }) {
  const [address, setAddress] = useState(''), { error, act } = useAction()
  if (!e.website || e.siteId || !can(s.actor, 'enquiry.site')) return null
  const sites = s.sites.filter(x => x.customerId === e.customerId)
  const use = (siteId: string) => act(run('enquiry.site', { enquiryId: e.id, version: e.version, siteId }))
  return <form className="inline-form" aria-label="Street address for this request" onSubmit={ev => { ev.preventDefault(); void run('site.save', { customerId: e.customerId, address }).then(saved => saved.ok ? use(saved.result.id) : act(Promise.resolve(saved))) }}>
    {sites.map(x => <button type="button" key={x.id} onClick={() => void use(x.id)}>It is at {x.address}</button>)}
    {can(s.actor, 'site.save') && <><Field label="Street address they gave you">{p => <input {...p} value={address} onChange={ev => setAddress(ev.target.value)} required maxLength={500} />}</Field><button type="submit">Record the address</button></>}
    <Problem error={error} />
  </form>
}
