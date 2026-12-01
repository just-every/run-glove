import { useState } from 'react'
import { today, timeRange, type Glove, type Rec, type Run } from './api'
import { recordZone } from './branches'
import { Field, Problem, useAction } from './controls'
import { can } from './roles'

type SuggestedSlot = { technicianId: string; date: string; start: string; end: string; timezone: string }

/** PLAN-004, PLAN-007, PLAN-008, PLAN-009, PLAN-010, PLAN-011 uses the existing desk controls and ordinary command runner. */
export function BookingOffers({ s, run, visit }: { s: Glove; run: Run; visit: Rec }) {
  const action = useAction(), [url, setUrl] = useState(''), [notice, setNotice] = useState(''), [method, setMethod] = useState('email')
  const zone = recordZone(s, visit)
  const [tech, setTech] = useState(''), [date, setDate] = useState(() => today(zone))
  const [slots, setSlots] = useState([{ start: '09:00', end: '09:30' }])
  const [suggestions, setSuggestions] = useState<SuggestedSlot[] | null>(null)
  const [included, setIncluded] = useState<string[]>([])
  const [suggesting, setSuggesting] = useState(false)
  const links = (s.bookingOffers ?? []).filter(o => o.agreementId === visit.agreementId && o.index === visit.index)
  if (!can(s.actor, 'agreement.offer')) return null
  const customer = s.customers.find(c => c.id === visit.customerId)
  const suggest = async () => {
    setSuggesting(true)
    action.setError(null)
    try {
      const query = new URLSearchParams({ agreementId: visit.agreementId, index: String(visit.index), date })
      const response = await fetch(`/api/glove/due-visits/suggestions?${query}`, { credentials: 'same-origin', cache: 'no-store' })
      const body = await response.json() as { slots: SuggestedSlot[]; error?: { message: string } }
      if (!response.ok) throw new Error(body.error?.message ?? 'Available times could not load.')
      setSuggestions(body.slots)
      setIncluded(body.slots.map(slot => slot.start))
    } catch (error) {
      action.setError({ code: 'SUGGESTIONS', message: error instanceof Error ? error.message : 'Available times could not load.' })
    } finally { setSuggesting(false) }
  }
  const create = async (email = false) => {
    setUrl(''); setNotice('')
    const choices = suggestions ? suggestions.filter(slot => included.includes(slot.start)) : slots.map(slot => ({ ...slot, date, technicianId: tech }))
    const answer = await action.act(run('agreement.offer', { agreementId: visit.agreementId, index: visit.index, slots: choices, ...(email ? { email: true } : {}) }))
    if (!answer.ok) return
    if (email) { setNotice(`Booking link emailed to ${answer.result.emailed?.to}; its delivery shows below.`); return }
    if (!answer.result.token) { setNotice('The secret is shown once. Create a new offer to copy a link.'); return }
    const value = `${window.location.origin}/book#token=${answer.result.token}`
    setUrl(value)
    try { await navigator.clipboard.writeText(value); setNotice('Booking link copied. Share it outside Glove; it expires in 14 days.') }
    catch { setNotice('Copy the booking link below and share it outside Glove; it expires in 14 days.') }
  }
  return <section aria-label={`Booking offers for ${visit.customer} visit ${visit.index + 1}`} style={{ minWidth: 0 }}>
    {!visit.booked && <details><summary>Offer customer times</summary>
      <form onSubmit={e => { e.preventDefault(); void create() }} aria-label={`Offer times to ${visit.customer}`}>
        <p>Offer open slots for this included visit. The customer chooses one; each choice rechecks the schedule. {s.mailConnected ? 'Glove can email the link to the customer and shows the provider\'s delivery report; a link you share yourself is not verified.' : 'Glove does not send this link or verify delivery.'}</p>
        <Field label="Offer date">{p => <input {...p} type="date" value={date} disabled={suggesting} onChange={e => { setDate(e.target.value); setSuggestions(null) }} required />}</Field>
        <div className="actions">
          <button type="button" disabled={suggesting || !date} onClick={() => void suggest()}>{suggesting ? 'Checking available times…' : 'Suggest available times'}</button>
          {suggestions && <button type="button" disabled={suggesting} onClick={() => setSuggestions(null)}>Enter times manually</button>}
        </div>
        {suggestions ? <fieldset disabled={suggesting}>
          <legend>Suggested times</legend>
          {!suggestions.length && <p role="status">No open times found on this date. Choose another date or enter times manually.</p>}
          {suggestions.map(slot => <p key={slot.start}><label>
            <input type="checkbox" checked={included.includes(slot.start)} onChange={e => setIncluded(e.target.checked ? [...included, slot.start] : included.filter(start => start !== slot.start))} />
            {' '}{timeRange(slot.start, slot.end)} ({slot.timezone}) · {s.technicians.find(t => t.id === slot.technicianId)?.name}
          </label></p>)}
        </fieldset> : <>
          <Field label="Offer technician">{p => <select {...p} value={tech} onChange={e => setTech(e.target.value)} required><option value="">Choose</option>{s.technicians.filter(t => t.active).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}</Field>
          {slots.map((slot, i) => <div key={i} className="form-grid">
            <Field label={`Option ${i + 1} starts`}>{p => <input {...p} type="time" value={slot.start} onChange={e => setSlots(slots.map((x, n) => n === i ? { ...x, start: e.target.value } : x))} required />}</Field>
            <Field label={`Option ${i + 1} ends`}>{p => <input {...p} type="time" value={slot.end} onChange={e => setSlots(slots.map((x, n) => n === i ? { ...x, end: e.target.value } : x))} required />}</Field>
          </div>)}
          <div className="actions">{slots.length < 10 && <button type="button" onClick={() => setSlots([...slots, { start: '10:00', end: '10:30' }])}>Add another time</button>}{slots.length > 1 && <button type="button" onClick={() => setSlots(slots.slice(0, -1))}>Remove last time</button>}</div>
        </>}
        <div className="actions">
          <button type="submit" disabled={suggesting || (!!suggestions && !included.length)}>Create booking link</button>
          {s.mailConnected && customer?.email && <button type="button" disabled={suggesting || (!!suggestions && !included.length)} onClick={e => { if (e.currentTarget.form?.reportValidity()) void create(true) }}>Email the link to {customer.email}</button>}
        </div>
      </form>
    </details>}
    {notice && <p role="status">{notice}</p>}
    {url && <Field label="Booking link (shown once)">{p => <input {...p} readOnly value={url} onFocus={e => e.target.select()} />}</Field>}
    <ul className="rows">{links.map(link => <li key={link.id}><div>
      <p>{link.usedAt ? 'Used · booked by customer' : link.revokedAt ? 'Revoked' : Date.parse(link.expiresAt) <= Date.now() ? 'Expired' : 'Active booking offer'} · expires {new Date(link.expiresAt).toLocaleDateString('en-US')}</p>
      <p className="muted">{link.slots.map((slot: Rec) => `${slot.local.date} ${timeRange(slot.local.start, slot.local.end)} ${slot.local.timezone}`).join('; ')}</p>
      {link.emailed ? <p>Emailed to {link.emailed.to} by {link.emailed.by.name} · {s.messageStates?.[link.emailed.messageId]?.text ?? 'Queued'}{s.messageStates?.[link.emailed.messageId]?.next ? ` ${s.messageStates[link.emailed.messageId].next}` : ''}</p>
        : <p>{link.sentOutside ? `Recorded as sent outside Glove by ${link.sentOutside.by.name} (${link.sentOutside.method}); delivery not verified.` : 'No outside send recorded; delivery not verified.'}</p>}
      {!link.revokedAt && Date.parse(link.expiresAt) > Date.now() && <>
        {can(s.actor, 'agreement.offerSent') && <form onSubmit={e => { e.preventDefault(); void action.act(run('agreement.offerSent', { offerId: link.id, version: link.version, method })) }} aria-label="Record outside send"><Field label="Sent outside Glove by">{p => <input {...p} value={method} onChange={e => setMethod(e.target.value)} required />}</Field><button type="submit">Record as sent outside Glove</button></form>}
        {can(s.actor, 'agreement.offerRevoke') && <button type="button" onClick={() => void action.act(run('agreement.offerRevoke', { offerId: link.id, version: link.version }), () => { setUrl(''); setNotice('Booking link revoked.') })}>Revoke booking link</button>}
      </>}
    </div></li>)}</ul>
    <Problem error={action.error} />
  </section>
}
