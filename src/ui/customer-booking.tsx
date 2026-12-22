import { useEffect, useState, type ReactNode } from 'react'
import { dateLabel, timeRange } from './api'
import { Field } from './controls'
import './style'

type OfferedTime = { id: string; date: string; start: string; end: string; timezone: string; window?: { start: string; end: string } }
type Offer = { business: string; service: string; address: string; expiresAt: string; serviceBooking?: boolean; slots: OfferedTime[] }
type Catalogue = { business?: string; postcodeName?: string; services: { id: string; name: string }[]; maps: boolean; firstDate: string; lastDate: string }
type BookingTime = Omit<OfferedTime, 'id'>

export function CustomerBooking() {
  const [fragment, setFragment] = useState<string | null>(null)
  useEffect(() => { setFragment(window.location.hash.slice(1)) }, [])
  if (fragment === null) return <BookingPage label="Book a service visit"><p role="status">Loading booking…</p></BookingPage>
  if (!fragment) return <ServiceCatalogue />
  return <BookingOffer token={new URLSearchParams(fragment).get('token') ?? ''} />
}

function BookingPage({ label, children }: { label: string; children: ReactNode }) {
  return <main className="glove-app" style={{ display: 'block', minHeight: '100vh' }}><div className="page" style={{ width: '100%', maxWidth: 700, margin: '0 auto', boxSizing: 'border-box' }}><section className="panel" style={{ overflowWrap: 'anywhere' }} aria-label={label}>{children}</section></div></main>
}

class BookingError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message) }
}

async function serviceBooking<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/glove/public/booking/${path}`, {
    credentials: 'omit', cache: 'no-store', signal,
    ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
  const result = await response.json<T & { error?: { message?: string; code?: string } }>()
  if (!response.ok) throw new BookingError(result.error?.message ?? 'Online booking is temporarily unavailable.', response.status, result.error?.code)
  return result
}

function ServiceCatalogue() {
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null)
  const [search, setSearch] = useState({ serviceId: '', address: '', date: '' })
  const [contact, setContact] = useState({ name: '', email: '' })
  const [slots, setSlots] = useState<OfferedTime[] | null>(null)
  const [slotId, setSlotId] = useState('')
  const [booked, setBooked] = useState<{ service: string; booked: BookingTime } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pendingSubmissionId, setPendingSubmissionId] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    serviceBooking<Catalogue>('catalogue', undefined, controller.signal).then(data => {
      setCatalogue(data)
      setSearch(current => ({ ...current, date: data.firstDate ?? '' }))
    }).catch(() => { if (!controller.signal.aborted) setError('Online booking is temporarily unavailable.') })
    return () => controller.abort()
  }, [])

  const editSearch = (field: keyof typeof search, value: string) => {
    setSearch({ ...search, [field]: value })
    setSlots(null)
    setSlotId('')
    setError('')
  }
  const check = async () => {
    setSlots(null)
    setSlotId('')
    const result = await serviceBooking<{ slots: OfferedTime[] }>('availability', search)
    setSlots(result.slots)
  }
  const checkAvailability = async () => {
    setBusy(true)
    setError('')
    try { await check() }
    catch (e) { setError(e instanceof BookingError ? e.message : 'Availability could not be checked. Try again.') }
    finally { setBusy(false) }
  }
  const confirm = async () => {
    setBusy(true)
    setError('')
    const submissionId = pendingSubmissionId || crypto.randomUUID()
    try {
      setBooked(await serviceBooking('reserve', { ...search, ...contact, slotId, submissionId }))
    } catch (e) {
      if (e instanceof BookingError && e.status < 500 && e.code !== 'BUSY') {
        setPendingSubmissionId('')
        setError(e.message)
        if (e.code === 'SLOT_TAKEN' || e.code === 'BOOKING_SERVICE') {
          try { await check() } catch { /* The customer can check availability again. */ }
        }
      } else {
        setPendingSubmissionId(submissionId)
        setError('Glove could not confirm the result. Retry this booking to check whether your visit was booked.')
      }
    } finally { setBusy(false) }
  }
  const addressHint = catalogue?.postcodeName === 'post code' ? 'Include the street, suburb, city and post code.' : 'Include the street, city, state and ZIP code.'
  return <BookingPage label="Book a service visit">
    {catalogue?.business && <p className="muted">{catalogue.business}</p>}
    <h1>{booked ? 'Your visit is booked' : 'Book a service visit'}</h1>
    {error && <p className="problem" role="alert">{error}</p>}
    {booked ? <div role="status">
      <h2>{booked.service}</h2><p>{search.address}</p>
      <p>{dateLabel(booked.booked.date)} · Arrival window {timeRange(booked.booked.start, booked.booked.end)} ({booked.booked.timezone})</p>
    </div> : catalogue ? !catalogue.services.length ? <p>No services are available to book online. Contact the business to arrange a visit.</p> : <>
      <p>No deposit is required to book the services listed here.</p>
      <form onSubmit={e => { e.preventDefault(); void checkAvailability() }}>
        <fieldset disabled={busy || !!pendingSubmissionId}>
          <Field label="Service">{p => <select {...p} required value={search.serviceId} onChange={e => editSearch('serviceId', e.target.value)}>
            <option value="">Choose a service</option>
            {catalogue.services.map(service => <option key={service.id} value={service.id}>{service.name}</option>)}
          </select>}</Field>
          <Field label="Service address" hint={catalogue.maps ? `${addressHint} Google Maps checks the address for travel and service area.` : addressHint}>{p => <input {...p} autoComplete="street-address" required maxLength={500} value={search.address} onChange={e => editSearch('address', e.target.value)} />}</Field>
          <Field label="Visit date">{p => <input {...p} type="date" required min={catalogue.firstDate} max={catalogue.lastDate} value={search.date} onChange={e => editSearch('date', e.target.value)} />}</Field>
          <button type="submit">Check availability</button>
        </fieldset>
      </form>
      {busy && <p role="status">Checking the schedule…</p>}
      {slots && (slots.length ? <form onSubmit={e => { e.preventDefault(); void confirm() }}>
        <fieldset disabled={busy || !!pendingSubmissionId}><legend>Available arrival windows</legend>
          <p>{dateLabel(search.date)} · {slots[0].timezone}</p>
          {slots.map(time => <label className="check-line" key={time.id}>
            <input type="radio" name="arrival-window" required checked={slotId === time.id} onChange={() => setSlotId(time.id)} />
            {timeRange(time.start, time.end)}
          </label>)}
          <Field label="Name">{p => <input {...p} autoComplete="name" required maxLength={200} value={contact.name} onChange={e => setContact({ ...contact, name: e.target.value })} />}</Field>
          <Field label="Email" hint="The business can use this email to contact you about the visit.">{p => <input {...p} type="email" autoComplete="email" required maxLength={200} value={contact.email} onChange={e => setContact({ ...contact, email: e.target.value })} />}</Field>
        </fieldset>
        <button className="primary" type="submit" disabled={busy}>{pendingSubmissionId ? 'Retry booking' : 'Book visit'}</button>
      </form> : <p role="status">No arrival windows are available on this date. Choose another date.</p>)}
    </> : !error && <p role="status">Loading services…</p>}
  </BookingPage>
}

function BookingOffer({ token }: { token: string }) {
  const [offer, setOffer] = useState<Offer | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [booked, setBooked] = useState<BookingTime | null>(null)
  useEffect(() => {
    if (!/^glb_[A-Za-z0-9_-]{43}$/.test(token)) { setError('This booking link is unavailable. Ask the business for a new link.'); return }
    const controller = new AbortController()
    fetch('/api/glove/public/booking', { signal: controller.signal, credentials: 'omit', cache: 'no-store', headers: { Authorization: `Bearer ${token}` } })
      .then(async r => { const b: any = await r.json(); if (!r.ok) throw new Error(b.error?.message ?? 'This booking link is unavailable.'); return b.offer as Offer })
      .then(setOffer).catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [token])
  const choose = async (slotId: string) => {
    setBusy(true); setError('')
    try {
      const r = await fetch('/api/glove/public/booking', { method: 'POST', credentials: 'omit', cache: 'no-store', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ slotId }) })
      const b: any = await r.json()
      if (!r.ok) { if (b.error?.details?.offer) setOffer(b.error.details.offer); else setOffer(null); throw new Error(b.error?.message ?? 'Booking could not be confirmed. Reopen the link to check its status.') }
      setBooked(b.booked)
    } catch (e) { setError(e instanceof Error ? e.message : 'Booking could not be confirmed. Reopen the link to check its status.') }
    finally { setBusy(false) }
  }
  return <BookingPage label={offer?.serviceBooking ? 'Choose a service visit' : 'Choose an included visit'}>
    <p className="muted">{offer?.business}</p><h1>{booked ? 'Your visit is booked' : offer?.serviceBooking ? 'Choose your service visit' : 'Choose your included visit'}</h1>
    {offer && <><h2>{offer.service}</h2><p>{offer.address}</p></>}
    {error && <p className="problem" role="alert">{error}</p>}
    {booked ? <p role="status">{dateLabel(booked.date)} · {timeRange(booked.start, booked.end)} ({booked.timezone}){booked.window && <> · Arrival window {timeRange(booked.window.start, booked.window.end)}</>}. This link has been used and cannot book another visit.</p> : offer ? <>
      <p>Choose one of the times offered by the office. Times are in the time zone shown.</p>
      {offer.slots.length ? <ul className="rows">{offer.slots.map(slot => <li key={slot.id}><div><p>{dateLabel(slot.date)}<br />{timeRange(slot.start, slot.end)} · {slot.timezone}{slot.window && <><br />Arrival window {timeRange(slot.window.start, slot.window.end)}</>}</p><button type="button" disabled={busy} onClick={() => void choose(slot.id)}>Book {timeRange(slot.start, slot.end)}</button></div></li>)}</ul> : <p>No offered times are available now. Contact the business for more times; {offer.serviceBooking ? 'no booking has been made.' : 'your included visit remains due.'}</p>}
      <p className="muted">Link expires {new Date(offer.expiresAt).toLocaleDateString('en-US')}.</p>
    </> : !error && <p role="status">Loading offered times…</p>}
  </BookingPage>
}
