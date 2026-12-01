import { CustomerHubPreview } from './customer-hub-preview'
import { SourceNotes } from './source-notes'
import { CustomerSmsConsent } from './customer-sms'
import { CustomerPrivacy } from './privacy'
import { TaxExemption } from './tax-exemption'
import { TaxJurisdictionChoice, SiteTax } from './tax-settings'
import { BranchChoice, branchName } from './branches'
import { useState } from 'react'
import { byId, type Glove, type Rec, type Run } from './api'
import { Badge, Empty, Field, Problem, useAction } from './controls'
import { can } from './roles'
import { ExpiringWarranties, SiteEquipment } from './equipment'
import { PropertyHistory, matches } from './property-history'
import { ServiceCallForm } from './service-call'
import { CustomValues, CustomerTags, FieldSettings, MarketingConnect, Segments } from './custom-fields'
import { Duplicates } from './duplicates'
import { Conversation } from './conversation'
import { CustomerAgreements } from './agreements'

// Customers, the sites where the work happens and the equipment installed
// there; a business customer's billing contact and accounts-payable email
// stay apart from each site's contact (CUST-001).

const blank = { name: '', kind: 'residential', abn: '', contact: '', email: '', phone: '', billingAddress: '', billingContact: '', apEmail: '', requirePo: false }
type Form = typeof blank
const contactLines = (contacts: Rec[] = []) => contacts.map(c => [c.name, c.role ?? c.type, c.phone, c.email].map(v => v ?? '').join(', ').replace(/(, )+$/, '')).join('\n')
const parseContacts = (text: string) => text.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const [name = '', role = '', phone = '', email = ''] = l.split(',').map(v => v.trim()); return { name, role, phone, email } })

export function Customers({ s, run, focus }: { s: Glove; run: Run; focus?: string }) {
  const [open, setOpen] = useState<string | null>(focus || null)
  const [query, setQuery] = useState('')
  const customer = byId(s.customers, open)
  const found = s.customers.filter(c => !c.mergedInto && matches(s, c, query))
  return <div className="page">
    <section className="titlebar"><div><h1>Customers</h1><p className="subtitle">Who you work for and where</p></div>
      <div className="date-actions">{s.actor.reads.includes('export') && <a className="button" href="/api/glove/customers.csv" download>Export CSV</a>}{can(s.actor, 'customer.save') && <button className="primary" onClick={() => setOpen('new')}>New customer</button>}</div></section>
    <div className="two-col">
      <div><ExpiringWarranties s={s} /><section className="panel"><h2>Customers</h2>
        {s.customers.length > 0 && <Field label="Search customers" hint="Name, phone, email or address">{p => <input {...p} type="search" value={query} onChange={e => setQuery(e.target.value)} />}</Field>}
        {!s.customers.length ? <Empty title="No customers yet">Add your first customer, or bring them in from ServiceM8 or a CSV under More.</Empty> : !found.length ? <Empty title="No customer matches">Try part of a phone number, a street or a name.</Empty> :
          <table className="table"><thead><tr><th>Customer</th><th>Contact</th><th>Sites</th></tr></thead><tbody>
            {found.map(c => <tr key={c.id} className={open === c.id ? 'selected' : ''}><td><button className="link-button" onClick={() => setOpen(c.id)}>{c.name}</button>{c.archived && <> <Badge tone="grey">Archived</Badge></>}{c.source && <> <Badge tone="grey">{c.source.system}</Badge></>}</td><td>{c.contact || c.email}</td><td>{s.sites.filter(x => x.customerId === c.id).length}</td></tr>)}
          </tbody></table>}
      </section><Segments s={s} run={run} /><FieldSettings s={s} run={run} /><MarketingConnect s={s} run={run} /></div>
      <div>
        {open === 'new' && <CustomerForm key="new" s={s} run={run} done={id => setOpen(id)} />}
        {customer && <><CustomerHubPreview key={`preview-${customer.id}`} s={s} run={run} customer={customer} /><CustomerPrivacy s={s} run={run} customer={customer} />{!customer.erasedAt && <><CustomerForm key={customer.id + customer.version} s={s} run={run} customer={customer} done={() => {}} /><SourceNotes row={customer} />{s.actor.reads.includes('reports') && <StatementDownload key={customer.id} customerId={customer.id} />}<CustomerSmsConsent key={`sms-${customer.id}`} s={s} run={run} customer={customer} /><TaxExemption key={`tax-${customer.id}-${customer.version}`} s={s} run={run} customer={customer} /><CustomerTags key={`tags-${customer.id}-${customer.version}`} s={s} run={run} customer={customer} /><CustomValues key={`custom-${customer.id}-${customer.version}`} s={s} run={run} kind="customers" row={customer} title="Customer fields" /><Duplicates s={s} run={run} customer={customer} /><CustomerAgreements key={`plans-${customer.id}`} s={s} run={run} customer={customer} /><Conversation s={s} run={run} customerId={customer.id} /><Sites key={customer.id} s={s} run={run} customer={customer} /><ServiceCallForm key={`call-${customer.id}`} s={s} run={run} customerId={customer.id} /><SiteEquipment key={customer.id + s.sites.length} s={s} run={run} customer={customer} /></>}</>}
      </div>
    </div>
  </div>
}

function CustomerForm({ s, run, customer, done }: { s: Glove; run: Run; customer?: Rec; done: (id: string) => void }) {
  const [form, setForm] = useState<Form>(customer ? { name: customer.name, kind: customer.kind ?? 'residential', abn: customer.abn ?? '', contact: customer.contact ?? '', email: customer.email ?? '', phone: customer.phone ?? '', billingAddress: customer.billingAddress ?? '', billingContact: customer.billingContact ?? '', apEmail: customer.apEmail ?? '', requirePo: customer.requirePo === true } : blank)
  // Other contacts are sent only once edited, so moved-in contacts keep their source details.
  const [others, setOthers] = useState<string | null>(null)
  const { error, act } = useAction()
  const set = (key: keyof Form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value })
  const editable = can(s.actor, 'customer.save') && !customer?.erasedAt
  const payload = { ...form, ...(others !== null ? { contacts: parseContacts(others) } : {}) }
  return <form className="panel" onSubmit={e => { e.preventDefault(); void act(run('customer.save', customer ? { ...payload, id: customer.id, version: customer.version } : payload), c => done(c.id)) }}>
    <h2>{customer ? customer.name : 'New customer'}</h2>
    {customer && s.emailWarnings?.[customer.id] && <p role="alert" className="warning">{s.emailWarnings[customer.id].text}. {s.emailWarnings[customer.id].next}</p>}
    <fieldset disabled={!editable} className="form-grid">
      <Field label="Name">{p => <input {...p} value={form.name} onChange={set('name')} required />}</Field>
      <Field label="Tax ID (optional)">{p => <input {...p} value={form.abn} onChange={set('abn')} />}</Field>
      <Field label="Contact person">{p => <input {...p} value={form.contact} onChange={set('contact')} />}</Field>
      <Field label="Email for quotes and invoices">{p => <input {...p} type="email" value={form.email} onChange={set('email')} />}</Field>
      <Field label="Phone">{p => <input {...p} value={form.phone} onChange={set('phone')} />}</Field>
      <Field label="Billing address">{p => <input {...p} value={form.billingAddress} onChange={set('billingAddress')} />}</Field>
      <Field label="Customer type">{p => <select {...p} value={form.kind} onChange={set('kind')}><option value="residential">Residential</option><option value="business">Business</option></select>}</Field>
      {form.kind === 'business' && <>
        <Field label="Billing contact">{p => <input {...p} value={form.billingContact} onChange={set('billingContact')} />}</Field>
        <Field label="Accounts-payable email">{p => <input {...p} type="email" value={form.apEmail} onChange={set('apEmail')} />}</Field>
        <label className="check-line"><input type="checkbox" checked={form.requirePo} onChange={e => setForm({ ...form, requirePo: e.target.checked })} /> Requires a purchase-order number on invoices</label>
      </>}
      <Field label="Other contacts" hint="One per line: name, role, phone, email">{p => <textarea {...p} value={others ?? contactLines(customer?.contacts)} onChange={e => setOthers(e.target.value)} />}</Field>
    </fieldset>
    {customer?.source && <p className="muted">Moved in from {customer.source.system} (ID {customer.source.id})</p>}
    <Problem error={error} />
    {editable && <div className="actions"><button className="primary" type="submit">{customer ? 'Save changes' : 'Add customer'}</button></div>}
  </form>
}

const blankSite = { address: '', accessNotes: '', contact: '', contactPhone: '', contactEmail: '' }

function Sites({ s, run, customer }: { s: Glove; run: Run; customer: Rec }) {
  const [history, setHistory] = useState<string | null>(null)
  // Hold the record the editor opened even if app state refreshes behind it.
  const [editing, setEditing] = useState<Rec | null>(null)
  const editable = can(s.actor, 'site.save')
  const sites = s.sites.filter(x => x.customerId === customer.id)
  const shown = byId(sites, history)
  return <section className="panel"><h2>Sites</h2>
    {!sites.length ? <Empty title="No sites yet">Add the address where the work happens.</Empty> : <ul className="rows">{sites.map(site => {
      const contact = [site.contact, site.contactPhone, site.contactEmail].filter(Boolean).join(' · ')
      return <li key={site.id}>
        <div>
          <strong>{site.address}</strong>
          {s.branches.length > 0 && <p className="muted">{branchName(s, site.branchId)}</p>}
          {contact && <p className="muted">Site contact: {contact}</p>}
          {site.accessNotes && <p className="muted">Access: {site.accessNotes}</p>}
          <CustomValues key={site.id + site.version} s={s} run={run} kind="sites" row={site} title={`Site fields for ${site.address}`} />
          <SiteTax key={site.id + site.version} s={s} run={run} site={site} />
        </div>
        <div className="actions">
          {editable && <button type="button" aria-expanded={editing?.id === site.id} aria-label={`Edit site at ${site.address}`} onClick={() => setEditing(editing?.id === site.id ? null : site)}>Edit site</button>}
          <button type="button" aria-expanded={history === site.id} aria-label={`History at ${site.address}`} onClick={() => setHistory(history === site.id ? null : site.id)}>History</button>
        </div>
      </li>
    })}</ul>}
    {editable && <SiteForm key={editing?.id ?? 'new'} s={s} run={run} customerId={customer.id} site={editing} close={() => setEditing(current => current === editing ? null : current)} />}
    {shown && <PropertyHistory s={s} site={shown} />}
  </section>
}

function SiteForm({ s, run, customerId, site, close }: { s: Glove; run: Run; customerId: string; site: Rec | null; close: () => void }) {
  const [form, setForm] = useState(site ? {
    address: site.address, accessNotes: site.accessNotes ?? '', contact: site.contact ?? '',
    contactPhone: site.contactPhone ?? '', contactEmail: site.contactEmail ?? '',
  } : blankSite)
  const [branchId, setBranchId] = useState('')
  const [taxJurisdictionId, setTaxJurisdictionId] = useState('')
  const { error, act } = useAction()
  const set = (key: keyof typeof blankSite) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value })
  function save() {
    const target = site ? {
      id: site.id, version: site.version,
      // Keep an explicit routing ZIP when only the site's contact or notes change.
      ...(form.address.trim() === site.address && /^\d{5}$/.test(site.zip ?? '') ? { zip: site.zip } : {}),
    } : { branchId, taxJurisdictionId }
    void act(run('site.save', { customerId, ...form, ...target }), () => {
      if (site) close()
      else {
        setForm(blankSite)
        setBranchId('')
        setTaxJurisdictionId('')
      }
    })
  }
  return <form aria-label={site ? `Edit site at ${site.address}` : 'Add site'} onSubmit={e => { e.preventDefault(); save() }}>
    {site && <h3>Edit site at {site.address}</h3>}
    <div className="form-grid">
      {!site && <BranchChoice s={s} value={branchId} onChange={value => { setBranchId(value); setTaxJurisdictionId('') }} />}
      <Field label="Site address">{p => <textarea {...p} rows={2} value={form.address} onChange={set('address')} required autoFocus={Boolean(site)} />}</Field>
      {!site && <TaxJurisdictionChoice s={s} branchId={branchId} value={taxJurisdictionId} onChange={setTaxJurisdictionId} />}
      <Field label="Access notes (optional)">{p => <textarea {...p} value={form.accessNotes} onChange={set('accessNotes')} />}</Field>
      <Field label="Site contact (optional)">{p => <input {...p} value={form.contact} onChange={set('contact')} />}</Field>
      <Field label="Site contact phone (optional)">{p => <input {...p} type="tel" value={form.contactPhone} onChange={set('contactPhone')} />}</Field>
      <Field label="Site contact email (optional)">{p => <input {...p} inputMode="email" value={form.contactEmail} onChange={set('contactEmail')} />}</Field>
    </div>
    <Problem error={error} />
    {error?.code === 'STALE' && <p>Cancel and reopen the site to review the latest details before editing again.</p>}
    <div className="actions">
      <button type="submit" className={site ? 'primary' : undefined}>{site ? 'Save site changes' : 'Add site'}</button>
      {site && <button type="button" onClick={close}>Cancel</button>}
    </div>
  </form>
}

function StatementDownload({ customerId }: { customerId: string }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function download() {
    setBusy(true); setError('')
    try {
      const response = await fetch(`/api/glove/customers/${customerId}/statement.csv`, { credentials: 'same-origin', cache: 'no-store' })
      if (!response.ok) throw new Error('The statement could not load. Check your access and try again.')
      const url = URL.createObjectURL(await response.blob())
      const a = document.createElement('a'); a.href = url; a.download = 'glove-customer-statement.csv'; a.click(); URL.revokeObjectURL(url)
    } catch (e) { setError(e instanceof Error ? e.message : 'The statement could not load.') }
    finally { setBusy(false) }
  }
  return <div><p><button className="link-button" disabled={busy} onClick={() => void download()}>{busy ? 'Preparing statement…' : 'Download customer statement'}</button></p>{error && <p className="problem" role="alert">{error}</p>}</div>
}
