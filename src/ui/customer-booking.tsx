import { useEffect, useRef, useState, type FormEvent } from 'react'
import { dateLabel, timeRange } from './api'
import { Field } from './controls'
import './style'

type OfferedTime = { id: string; date: string; start: string; end: string; timezone: string; window?: { start: string; end: string } }
type Offer = { business: string; service: string; address: string; expiresAt: string; serviceBooking?: boolean; slots: OfferedTime[] }
type Arrival = Omit<OfferedTime, 'id'> & { window: { start: string; end: string } }
type Catalogue = { business?: string; timezone: string; firstDate: string; lastDate: string; services: { id: string; name: string }[] }
type BookingError = { error?: { code?: string; message?: string } }

export function CustomerBooking() {
  const [fragment, setFragment] = useState<string | null>(null)
  useEffect(() => setFragment(window.location.hash), [])
  if (fragment === null) return <main className="glove-app"><p role="status">Loading booking…</p></main>
  return fragment ? <OfferedBooking token={new URLSearchParams(fragment.slice(1)).get('token') ?? ''} /> : <OnlineBooking />
}

function OfferedBooking({ token }: { token: string }) {
  const [offer, setOffer] = useState<Offer | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [booked, setBooked] = useState<OfferedTime | null>(null)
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
  return <main className="glove-app" style={{ display: 'block', minHeight: '100vh' }}><div className="page" style={{ width: '100%', maxWidth: 700, margin: '0 auto', boxSizing: 'border-box' }}><section className="panel" style={{ overflowWrap: 'anywhere' }} aria-label={offer?.serviceBooking ? 'Choose a service visit' : 'Choose an included visit'}>
    <p className="muted">{offer?.business}</p><h1>{booked ? 'Your visit is booked' : offer?.serviceBooking ? 'Choose your service visit' : 'Choose your included visit'}</h1>
    {offer && <><h2>{offer.service}</h2><p>{offer.address}</p></>}
    {error && <p className="problem" role="alert">{error}</p>}
    {booked ? <p role="status">{dateLabel(booked.date)} · {timeRange(booked.start, booked.end)} ({booked.timezone}){booked.window && <> · Arrival window {timeRange(booked.window.start, booked.window.end)}</>}. This link has been used and cannot book another visit.</p> : offer ? <>
      <p>Choose one of the times offered by the office. Times are in the time zone shown.</p>
      {offer.slots.length ? <ul className="rows">{offer.slots.map(slot => <li key={slot.id}><div><p>{dateLabel(slot.date)}<br />{timeRange(slot.start, slot.end)} · {slot.timezone}{slot.window && <><br />Arrival window {timeRange(slot.window.start, slot.window.end)}</>}</p><button type="button" disabled={busy} onClick={() => void choose(slot.id)}>Book {timeRange(slot.start, slot.end)}</button></div></li>)}</ul> : <p>No offered times are available now. Contact the business for more times; {offer.serviceBooking ? 'no booking has been made.' : 'your included visit remains due.'}</p>}
      <p className="muted">Link expires {new Date(offer.expiresAt).toLocaleDateString('en-US')}.</p>
    </> : !error && <p role="status">Loading offered times…</p>}
  </section></div></main>
}

const bookingPath = '/api/glove/public/booking'
const arrivalLabel = (arrival: Arrival) => timeRange(arrival.window.start, arrival.window.end)

function OnlineBooking() {
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null)
  const [search, setSearch] = useState({ serviceId: '', address: '', zip: '', date: '' })
  const [slots, setSlots] = useState<Arrival[] | null>(null)
  const [start, setStart] = useState('')
  const [booked, setBooked] = useState<Arrival | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submission = useRef<{ details: string; id: string }>({ details: '', id: '' })

  useEffect(() => {
    const controller = new AbortController()
    fetch(`${bookingPath}/catalogue`, { signal: controller.signal, credentials: 'omit', cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Online booking could not load. Try again or contact the business.')
        const data: Catalogue = await response.json()
        setCatalogue(data)
        setSearch(current => ({ ...current, date: data.firstDate ?? '' }))
      })
      .catch(() => { if (!controller.signal.aborted) setError('Online booking could not load. Try again or contact the business.') })
    return () => controller.abort()
  }, [])

  const change = (key: keyof typeof search, value: string) => {
    setSearch(current => ({ ...current, [key]: value }))
    setSlots(null)
    setStart('')
    setError('')
  }
  const post = (action: string, data: object) => fetch(`${bookingPath}/${action}`, {
    method: 'POST', credentials: 'omit', cache: 'no-store', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
  })
  const check = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setSlots(null)
    setStart('')
    try {
      const response = await post('availability', search)
      const data = await response.json() as { slots: Arrival[] } & BookingError
      if (!response.ok) throw new Error(data.error?.message)
      setSlots(data.slots)
    } catch (error) {
      setError(error instanceof Error && error.message ? error.message : 'Availability could not be checked. Try again.')
    } finally { setBusy(false) }
  }
  const reserve = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const details = { ...search, start, name: values.get('name'), email: values.get('email') }
    const serialized = JSON.stringify(details)
    if (submission.current.details !== serialized) submission.current = { details: serialized, id: crypto.randomUUID() }
    setBusy(true)
    setError('')
    try {
      const response = await post('reserve', { ...details, submissionId: submission.current.id })
      const data = await response.json() as { booked: Arrival } & BookingError
      if (!response.ok) {
        if (data.error?.code === 'SLOT_TAKEN') {
          setSlots(current => current?.filter(slot => slot.start !== start) ?? null)
          setStart('')
        }
        throw new Error(data.error?.message)
      }
      setBooked(data.booked)
    } catch (error) {
      setError(error instanceof Error && error.message ? error.message : 'Booking could not be confirmed. Try the same selection again.')
    } finally { setBusy(false) }
  }

  return <main className="glove-app" style={{ display: 'block', minHeight: '100vh' }}><div className="page" style={{ width: '100%', maxWidth: 700, margin: '0 auto', boxSizing: 'border-box' }}>
    <section className="panel" aria-label="Online service booking" aria-busy={busy} style={{ overflowWrap: 'anywhere' }}>
      {catalogue?.business && <p className="muted">{catalogue.business}</p>}
      <h1>{booked ? 'Your visit is booked' : 'Book a service visit'}</h1>
      {error && <p className="problem" role="alert">{error}</p>}
      {booked ? <p role="status">{catalogue?.services.find(service => service.id === search.serviceId)?.name} at {search.address}. Arrival window {arrivalLabel(booked)} on {dateLabel(booked.date)} ({booked.timezone}).</p> :
        catalogue ? catalogue.services.length ? <>
          <form onSubmit={check}>
            <fieldset className="form-grid" disabled={busy}>
              <Field label="Service">{props => <select {...props} required value={search.serviceId} onChange={e => change('serviceId', e.target.value)}>
                <option value="">Choose a service</option>
                {catalogue.services.map(service => <option key={service.id} value={service.id}>{service.name}</option>)}
              </select>}</Field>
              <Field label="Service address">{props => <input {...props} required autoComplete="street-address" placeholder="Street, city and state" maxLength={500} value={search.address} onChange={e => change('address', e.target.value)} />}</Field>
              <Field label="ZIP code">{props => <input {...props} required autoComplete="postal-code" inputMode="numeric" pattern="[0-9]{5}" maxLength={5} value={search.zip} onChange={e => change('zip', e.target.value)} />}</Field>
              <Field label="Visit date">{props => <input {...props} required type="date" min={catalogue.firstDate} max={catalogue.lastDate} value={search.date} onChange={e => change('date', e.target.value)} />}</Field>
            </fieldset>
            <div className="actions"><button type="submit" disabled={busy}>Check times</button></div>
          </form>
          {slots && <form onSubmit={reserve}>
            <fieldset className="licenses" disabled={busy}>
              <legend>Arrival windows ({catalogue.timezone})</legend>
              {slots.length ? <>
                {slots.map(slot => <label className="check-line" key={slot.start}><input type="radio" name="arrival" required checked={start === slot.start} onChange={() => setStart(slot.start)} /> {arrivalLabel(slot)}</label>)}
                <Field label="Your name">{props => <input {...props} name="name" required autoComplete="name" maxLength={200} />}</Field>
                <Field label="Email for this visit">{props => <input {...props} name="email" type="email" required autoComplete="email" maxLength={200} />}</Field>
                <p>No deposit is required to book.</p>
                <button className="primary" type="submit">Book visit</button>
              </> : <p role="status">No arrival windows available for this date. Choose another date or contact the business.</p>}
            </fieldset>
          </form>}
        </> : <p>Online booking is unavailable. Contact the business to arrange a visit.</p> : !error && <p role="status">Loading services…</p>}
    </section>
  </div></main>
}
