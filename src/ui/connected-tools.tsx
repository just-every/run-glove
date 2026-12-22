import { useEffect, useState } from 'react'
import { byId, when, type Glove, type Rec, type Run } from './api'
import { Field, Problem, useAction } from './controls'
import { can } from './roles'

// BOOK-018: the owner connects the company's website (Team); a request that came
// from it shows what is still missing with what to ask (Quotes).

function useTools(s: Glove) {
  const [tools, setTools] = useState<any>(null)
  useEffect(() => {
    let live = true
    void fetch('/api/glove/tools', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(body => { if (live) setTools(body) }).catch(() => {})
    return () => { live = false }
  }, [s.version])
  return tools
}

export function ConnectedTools({ s, run }: { s: Glove; run: Run }) {
  const tools = useTools(s), zone = s.business[0]?.timezone ?? 'America/Chicago'
  if (!s.business.length || !tools || !can(s.actor, 'tool.connect')) return null
  return <section className="panel" aria-label="Connected tools" style={{ overflowWrap: 'anywhere' }}><h2>Connected tools</h2>
    <Website run={run} website={tools.website} zone={zone} />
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
