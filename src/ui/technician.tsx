import { recordZone } from './branches'
import { useEffect, useRef, useState } from 'react'
import branding from '../branding.json'
import { byId, dateLabel, timeRange, today, type Glove, type Rec } from './api'
import { Empty, Field } from './controls'
import { useOutbox, type FormEdits, type Queued, type QueueFn } from './outbox'
import { Glyph } from './glyphs'
import { PhoneEquipment } from './equipment'
import { PhoneNameplate, Diagnosis } from './nameplates'
import { shrink } from './photos'
import { PhoneExpenses } from './expenses'
import { ClockCard, VisitTimers } from './clock'
import { PhoneForms } from './forms'
import { captureBooking, type Booking } from '../glove/field-booking'
import { bookingRevision, forBooking, RecordedBooking } from './visit-booking'
import { keepShell } from './offline-day'
import { PhoneVan } from './stock'
import { PhoneAddedWork } from './service-call'
import { PhonePush } from './push'
import { can } from './roles'
import { PhoneLocation } from './phone-location'
import { PhoneInvoice } from './field-invoices'
import { PhoneFieldQuotes, fieldQuoteJob } from './field-quotes'
import { PhonePortrait } from './technician-portrait'
import { PhoneOnMyWay } from './visit-status-notices'

// The technician's phone: their visits, and on a visit everything they record.
// Visit evidence goes into the phone's outbox first (outbox.ts) and shows
// "Waiting to send" until the server has it, so a lost signal loses nothing.

export function TechnicianApp({ s, refresh, signOut, keptAt, desk }: { s: Glove; refresh: () => Promise<void>; signOut: () => void; keptAt: string | null; desk?: boolean }) {
  const box = useOutbox(refresh, s.actor.id)
  const [open, setOpen] = useState<string | null>(null)
  const me = s.technicians.find(t => t.operatorId === s.actor.id)
  const zone = recordZone(s, me)
  const mine = s.visits.filter(v => {
    if (!me || v.technicianId !== me.id) return false
    if (['booked', 'arrived'].includes(v.status)) return true
    if (v.status !== 'completed') return false
    // Marked done at the office: today's is still this person's to finish with their own record.
    if (v.completion?.office && v.local.date === today(recordZone(s, v))) return true
    return (me.fieldInvoicing?.enabled && me.fieldInvoicing.operatorId === s.actor.id)
      || (box.online && !keptAt && can(s.actor, 'fieldQuote.draft') && fieldQuoteJob(byId(s.jobs, v.jobId)))
  }).sort((a, b) => a.startAt.localeCompare(b.startAt))
  const visit = byId(s.visits, open)
  const waiting = box.items.filter(i => !i.refused)
  // A tap near the end of a long list otherwise opens the visit halfway
  // down the page. Only move focus on navigation, never on a refresh.
  function showVisit(id: string | null) {
    setOpen(id)
    requestAnimationFrame(() => {
      const heading = document.getElementById(id ? 'visit-title' : 'visits-title')
      heading?.scrollIntoView({ block: 'start' })
      heading?.focus({ preventScroll: true })
    })
  }
  // A finished visit can stay in the list, for its quote or invoice, or until the phone has a signal: say that nobody has to go there.
  const stage = (v: Rec) => {
    const completion = waitingCompletion(waiting, v)
    if (completion === 'matched') return ' · finished, waiting to send'
    if (completion === 'unknown') return ' · completion waiting to send, booking unconfirmed'
    return v.completion?.office ? ' · marked done at the office' : v.status === 'completed' ? ' · finished' : v.arrival ? ' · arrived' : ''
  }
  // FIELD-004, FIELD-009, FIELD-010: a tapped notification opens /app?job=<id> on that job's visit.
  useEffect(() => {
    const jobId = new URLSearchParams(window.location.search).get('job')
    if (!jobId) return
    const hit = mine.find(v => v.jobId === jobId)
    if (hit) setOpen(hit.id)
    window.history.replaceState(null, '', '/app')
  }, [])
  // FIELD-001: keep the app shell and this technician's photos for a reload with no signal.
  // A desk role keeps nothing on the phone, also when the owner does the work.
  useEffect(() => { if (!keptAt && !desk) void keepShell(s.captures.filter(x => x.kind === 'photo' && x.file?.fileId).map(x => `/api/glove/files/${x.file.fileId}`)) }, [s.version, keptAt])
  return <div className="tech-app">
    <header className="tech-header"><a className="brand" href="#" onClick={e => { e.preventDefault(); setOpen(null) }}><img className="brand-mark" src="/brand/mark.svg" alt="" width="30" height="30" /><span data-rer-name>{branding.name}</span></a><div className="profile"><span className="avatar" aria-hidden="true">{s.actor.name.split(/\s+/).map(p => p[0]).join('').slice(0, 2).toUpperCase()}</span><span>{s.actor.name}</span>{desk && <a className="button" href="#today">Office</a>}<button onClick={signOut}>Sign out</button></div></header>
    <main className="tech-main">
      {keptAt && <p className="banner kept" role="status">No signal: showing your day as of {new Date(keptAt).toLocaleTimeString('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' })}. Everything you record waits on this phone and sends once you reconnect.</p>}
      <OutboxStatus s={s} box={box} />
      {!me && <Empty title="Your sign-in is not linked to a technician yet">Ask the dispatcher to link it on the Team page.</Empty>}
      {s.actor.role === 'technician' && <><PhoneLocation s={s} queued={box.items} online={box.online} /><PhonePortrait s={s} refresh={refresh} online={box.online} /></>}
      {visit ? <Visit key={visit.id} s={s} visit={visit} online={box.online && !keptAt} queue={box.queue} edits={box.edits} queued={box.items.filter(i => i.payload.visitId === visit.id)} all={box.items} keptAt={keptAt} back={() => showVisit(null)} refresh={refresh} /> : me && <>{can(s.actor, 'clock.in') && <ClockCard s={s} techId={me.id} queue={box.queue} queued={box.items} />}{s.actor.role === 'technician' && <><PhoneVan s={s} online={box.online && !keptAt} /><PhonePush s={s} /></>}<section className="card">
        <h1 className="tech-title" id="visits-title" tabIndex={-1}>Your visits</h1>
        {!mine.length ? <Empty title="No visits booked for you">New bookings appear here.</Empty> : <ul className="visit-list">{mine.map(v => { const job = byId(s.jobs, v.jobId), site = byId(s.sites, job?.siteId); return <li key={v.id}><button onClick={() => showVisit(v.id)}>
          <strong>{job?.number} · {job?.title}</strong><span>{site?.address}</span><span>{bookingRevision(v)}</span>
          <span>{v.local.date === today(recordZone(s, v)) ? 'Today' : dateLabel(v.local.date, 'short')} {timeRange(v.local.start, v.local.end)}{stage(v)}</span>{reviewStatus(v) && <span>{reviewStatus(v)}</span>}
        </button></li> })}</ul>}
      </section></>}
    </main>
  </div>
}

/** The office of an owner who does the work: what they recorded on site still sends from here, and shows until it has. */
export function VisitsWaiting({ actorId, refresh }: { actorId: string; refresh: () => Promise<void> }) {
  const box = useOutbox(refresh, actorId), refused = box.items.filter(i => i.refused).length, waiting = box.items.length - refused
  if (!box.items.length) return null
  return <div className={refused ? 'problem' : 'problem late'} role="status">
    {waiting > 0 && <p>{waiting} item{waiting === 1 ? '' : 's'} from your visits {box.online ? 'sending' : box.connected ? 'awaiting confirmation. Open My visits to retry' : 'waiting to send. They are kept on this phone and send when you reconnect'}.</p>}
    {refused > 0 && <p>{refused} item{refused === 1 ? '' : 's'} from your visits not accepted.</p>}
    <a href="#my-visits">Open My visits</a>
  </div>
}

const isVisitItem = (item: Queued) => ['visit.arrive', 'visit.capture', 'visit.complete'].includes(item.type)

function WaitingVisits({ s, waiting }: { s: Glove; waiting: Queued[] }) {
  const groups = new Map<string, { number?: string; visit?: Rec; slot?: Booking; labels: string[] }>()
  for (const item of waiting) {
    if (!isVisitItem(item)) continue
    const { visitId, bookedFor } = item.payload
    const visit = byId(s.visits, visitId)
    const id = JSON.stringify([visitId, bookedFor?.date, bookedFor?.start, bookedFor?.end, bookedFor?.revision])
    const group = groups.get(id) ?? { number: item.jobNumber ?? byId(s.jobs, visit?.jobId)?.number, visit, slot: bookedFor, labels: [] as string[] }
    group.labels.push(item.type === 'visit.complete' && group.number ? 'Completion' : item.label)
    groups.set(id, group)
  }
  if (!groups.size) return null
  return <details className="waiting-visits">
    <summary>Waiting items by visit</summary>
    <ul>{Array.from(groups, ([id, { number, visit, slot, labels }]) => <li key={id}>
      <strong>{number ?? 'Job unknown'}</strong> · <RecordedBooking slot={slot} visit={visit} />
      <br />{labels.join(', ')}
    </li>)}</ul>
  </details>
}

function OutboxStatus({ s, box }: { s: Glove; box: ReturnType<typeof useOutbox> }) {
  const waiting = box.items.filter(i => !i.refused)
  const { connected, paused, interrupted } = box
  const first = waiting[0], number = first && (first.jobNumber ?? byId(s.jobs, byId(s.visits, first.payload.visitId)?.jobId)?.number)
  return <>
    {(waiting.length > 0 || !connected) && <aside className="banner" role="status"><span className="bubble"><Glyph name={connected ? 'refresh' : 'signalOff'} /></span><div>
      <p><strong>{!connected ? `Offline — ${waiting.length} item${waiting.length === 1 ? '' : 's'} waiting to send.`
        : paused ? 'Sending paused while you edit a form.'
        : interrupted ? `Send interrupted — ${waiting.length} item${waiting.length === 1 ? '' : 's'} awaiting confirmation.`
        : `Sending ${waiting.length} item${waiting.length === 1 ? '' : 's'}…`}</strong></p>
      <p className="explanation">{connected && paused ? 'Save or cancel your changes to resume.'
        : connected && interrupted ? 'Your items are still on this phone. Glove will retry automatically.'
        : 'They are kept on this phone and send when you reconnect.'}</p>
      {connected && interrupted && number && <p>Next to retry · {number} · {first.type === 'visit.complete' ? 'Completion' : first.label}</p>}
      <WaitingVisits s={s} waiting={waiting} />
      {connected && !paused && waiting.length > 0 && <button onClick={() => void box.flush()}>Send now</button>}
    </div></aside>}
    {box.storageError && <p className="problem" role="alert">{box.storageError}</p>}
    {box.items.filter(i => i.refused).map(i => {
      const visit = byId(s.visits, i.payload.visitId), job = byId(s.jobs, visit?.jobId), slot = visit?.local
      const booking = isVisitItem(i) ? <RecordedBooking slot={i.payload.bookedFor} visit={visit} />
        : slot && <>{dateLabel(slot.date, 'short')}, {timeRange(slot.start, slot.end)}</>
      return <div key={i.commandId} className="problem" role="alert">
        <strong>Not accepted: {i.label}</strong>
        {booking && <p>{job ? `${job.number} · ${job.title} · ` : i.jobNumber && `${i.jobNumber} · `}{booking}</p>}
        <p>{i.refused!.message}</p>
        {i.type === 'visit.complete' && <p>“{i.payload.summary}”<br />This work summary stays on this phone until you dismiss it.</p>}
        <button onClick={() => box.dismiss(i.commandId)}>Dismiss</button>
      </div>
    })}
  </>
}

// An older phone can be waiting to send a completion without having
// retained enough to say this particular booking is finished.
function waitingCompletion(waiting: Queued[], visit: Rec) {
  const item = waiting.find(i => i.type === 'visit.complete' && i.payload.visitId === visit.id && forBooking(i.payload.bookedFor, visit))
  if (item) return item.payload.bookedFor?.revision && visit.assignments?.length ? 'matched' : 'unknown'
}

function reviewStatus(visit: Rec) {
  if (!visit.lateEvidence?.length) return ''
  const count = visit.lateEvidence.filter((item: Rec) => !item.reviewed).length
  return count ? `${count} field item${count === 1 ? '' : 's'} awaiting dispatch review` : 'Late evidence reviewed by dispatch'
}

function visitEvidence(s: Glove, visit: Rec, queued: Queued[], queue: QueueFn) {
  const captures = s.captures.filter(x => x.jobId === visit.jobId)
  // A fresh read can already include a capture whose reply was lost.
  const waiting = queued.filter(q => !q.refused && !captures.some(x => x.id === q.commandId))
  const { date, start, end } = visit.local
  const revision = visit.assignments?.length
  const bookedFor = { date, start, end, ...(revision ? { revision } : {}) }
  const record: QueueFn = (type, payload, label) => queue(type, { ...payload, bookedFor }, label, byId(s.jobs, visit.jobId)?.number)
  const capture = (payload: Record<string, any>, label: string) => record('visit.capture', { visitId: visit.id, ...payload }, label)
  return { captures, waiting, record, capture }
}

function Arrival({ visit, zone, waitingArrival, record }: { visit: Rec; zone: string; waitingArrival: boolean; record: QueueFn }) {
  return <>
    {!visit.arrival && !waitingArrival && <button className="arrival" onClick={() => record('visit.arrive', { visitId: visit.id }, 'Arrival')}>Record arrival</button>}
    <p className="arrival-status"><Glyph name={visit.arrival ? 'checkCircle' : 'clock'} />{visit.arrival ? `Arrival recorded at ${new Date(visit.arrival.deviceTime).toLocaleTimeString('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' })}` : waitingArrival ? 'Arrival recorded on this phone — waiting to send' : 'Arrival not recorded yet'}</p>
  </>
}

function Visit({ s, visit, online, queue, edits, queued, all, keptAt, back, refresh }: { s: Glove; visit: Rec; online: boolean; queue: QueueFn; edits: FormEdits; queued: Queued[]; all: Queued[]; keptAt: string | null; back: () => void; refresh: () => Promise<void> }) {
  const zone = recordZone(s, visit)
  const job = byId(s.jobs, visit.jobId), site = byId(s.sites, job?.siteId), customer = byId(s.customers, job?.customerId)
  const me = s.technicians.find(t => t.operatorId === s.actor.id)
  const { captures, waiting, record, capture } = visitEvidence(s, visit, queued, queue)
  const arrivals = waiting.filter(q => q.type === 'visit.arrive')
  const waitingArrival = !!me && me.id === visit.technicianId && arrivals.some(q => captureBooking(visit, me.id, q.payload.bookedFor).current)
  const needsArrival = !visit.arrival && !waitingArrival
  // A limited view has no history to compare. Wait for the reply before
  // offering another arrival or letting this one count toward completion.
  const confirming = needsArrival && arrivals.length > 0 && !visit.assignments?.length
  const lateArrival = visit.lateEvidence?.some((x: Rec) => x.technicianId === me?.id && x.kind === 'arrival' && !x.reviewed)
  const completion = waitingCompletion(waiting, visit)
  const [material, setMaterial] = useState({ serviceId: '', description: '', quantity: '1', unit: '' })
  const [completing, setCompleting] = useState(false)
  const [photoPending, setPhotoPending] = useState(false)
  const result = (itemId: string) => captures.find(x => x.kind === 'checklist' && x.itemId === itemId)?.result ?? waiting.find(q => q.payload.itemId === itemId)?.payload.result
  const materials = captures.filter(x => x.kind === 'material'), pendingMaterials = waiting.filter(q => q.payload.kind === 'material')
  return <>
    <button className="back" onClick={back}>‹ Your visits</button>
    <section className="card job" aria-labelledby="visit-title">
      <h1 id="visit-title" tabIndex={-1}>{job?.number} · {job?.title}</h1>
      <div className="details">
        <p className="detail"><Glyph name="pin" /><span>{site?.address}</span></p>
        <p className="detail"><Glyph name="calendar" /><span>{bookingRevision(visit)}<br />{visit.local.date === today(zone) ? 'Today' : dateLabel(visit.local.date, 'short')} {timeRange(visit.local.start, visit.local.end)} · {zone}{visit.arrivalWindow ? ` · arrival window ${timeRange(visit.arrivalWindow.start, visit.arrivalWindow.end)}` : ''}</span></p>
        <p className="detail"><Glyph name="building" /><span>{customer?.name}{customer?.phone && <> · <span className="nowrap">{customer.phone}</span></>}</span></p>
        {site?.accessNotes && <p className="detail"><Glyph name="note" /><span>{site.accessNotes}</span></p>}
      </div>
      {/* FIELD-004: tap-to-call the customer. */}
      <div className="actions">
        {customer?.phone && <a className="button" href={`tel:${String(customer.phone).replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '')}`}>Call customer</a>}
      </div>
      {/* DISP-002: directions to the site's address in the technician's own navigation app. */}
      <PhoneOnMyWay s={s} visit={visit} online={online} refresh={refresh} />
      {site?.address && <div className="directions" role="group" aria-label="Directions to the site"><span>Directions</span>
        <a className="button" href={`https://maps.apple.com/?daddr=${encodeURIComponent(site.address)}&dirflg=d`} target="_blank" rel="noreferrer">Apple Maps</a>
        <a className="button" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(site.address)}&travelmode=driving`} target="_blank" rel="noreferrer">Google Maps</a>
        <a className="button" href={`https://waze.com/ul?q=${encodeURIComponent(site.address)}&navigate=yes`} target="_blank" rel="noreferrer">Waze</a>
      </div>}
      {confirming ? <p role="status">Waiting for Glove to confirm your arrival for this booking.</p>
        : <Arrival visit={visit} zone={zone} waitingArrival={waitingArrival} record={record} />}
      {needsArrival && !confirming && (arrivals.length > 0 || lateArrival) && <p role="status">
        {arrivals.length ? 'The waiting arrival cannot confirm this booking.' : 'Your arrival was saved for review only.'} Check with dispatch before recording a new arrival.
      </p>}
      {reviewStatus(visit) && <p role="status">{reviewStatus(visit)}</p>}
    </section>
    {me && can(s.actor, 'timer.start') && <VisitTimers s={s} visit={visit} techId={me.id} queue={queue} queued={all} />}
    {me && me.active !== false && visit.technicianId === me.id && visit.status !== 'cancelled' && can(s.actor, 'fieldQuote.draft') && fieldQuoteJob(job) &&
      <PhoneFieldQuotes key={s.actor.id} visitId={visit.id} assessment={job.kind === 'assessment'} online={online} />}
    {job && job.checklist.length > 0 && <section className="card checklist" aria-labelledby="checklist-title">
      <h2 id="checklist-title" className="section-title">Checklist</h2>
      {job.checklist.map((item: Rec) => { const r = result(item.id), pending = waiting.some(q => q.payload.itemId === item.id); return <div className="check-row" key={item.id}>
        <input className="checkmark" type="checkbox" id={`check-${item.id}`} checked={!!r} disabled={!!r} onChange={() => capture({ kind: 'checklist', itemId: item.id, result: 'done' }, item.label)} />
        <div className="check-content"><label htmlFor={`check-${item.id}`}>{item.label}</label>
          <span className={`pill ${pending ? 'waiting-pill' : r ? 'done' : item.required ? 'required' : 'todo'}`}>{!pending && r === 'done' && <Glyph name="check" />}{pending ? 'Waiting to send' : r === 'not applicable' ? 'N/A' : r ? 'Done' : item.required ? 'Required' : 'To do'}</span>
          {!r && <button className="na" onClick={() => { const reason = window.prompt(`Why is "${item.label}" not applicable?`); if (reason?.trim()) capture({ kind: 'checklist', itemId: item.id, result: 'not applicable', note: reason.trim() }, item.label) }}>N/A</button>}
        </div>
      </div> })}
    </section>}
    {job && <PhoneForms s={s} job={job} visit={visit} queue={record} queued={all} edits={edits} />}
    {job && s.actor.role === 'technician' && <PhoneAddedWork s={s} job={job} visit={visit} queue={queue} queued={queued} />}
    {site && can(s.actor, 'equipment.save') && <PhoneEquipment s={s} visit={visit} siteId={site.id} queue={queue} queued={queued} />}
    {site && can(s.actor, 'nameplate.read') && <PhoneNameplate s={s} visit={visit} siteId={site.id} refresh={refresh} />}
    {job && s.diagnoses.some(d => d.jobId === job.id) && <section className="card" aria-labelledby="callback-title"><h2 id="callback-title" className="section-title">Callback checklist</h2>{s.diagnoses.filter(d => d.jobId === job.id).map(d => <Diagnosis key={d.id} d={d} />)}</section>}
    <Observations s={s} visit={visit} captures={captures} waiting={waiting} capture={capture} photoPending={photoPending} setPhotoPending={setPhotoPending} />
    {can(s.actor, 'expense.record') && <PhoneExpenses s={s} visit={visit} queue={queue} queued={queued} />}
    <section className="card materials" aria-labelledby="materials-title">
      <h2 id="materials-title" className="section-title">Materials used</h2>
      <div className="material-list">
        {materials.map(m => <div className="material-row" key={m.id}>{m.description} · {m.quantity} {m.unit}</div>)}
        {pendingMaterials.map(m => <div className="material-row" key={m.commandId}>{m.label} · waiting to send</div>)}
        {!materials.length && !pendingMaterials.length && <div className="material-row muted">None recorded</div>}
      </div>
      <form className="material-form" onSubmit={e => { e.preventDefault(); const service = byId(s.services, material.serviceId); if (capture({ kind: 'material', serviceId: material.serviceId || undefined, description: material.description || service?.name, quantity: material.quantity, unit: material.unit || service?.unit }, `${material.description || service?.name} × ${material.quantity}`)) setMaterial({ serviceId: '', description: '', quantity: '1', unit: '' }) }}>
        <Field label="Item">{p => <select {...p} value={material.serviceId} onChange={e => setMaterial({ ...material, serviceId: e.target.value })}><option value="">Something else</option>{s.services.filter(x => !x.archived).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</Field>
        {!material.serviceId && <Field label="Describe it">{p => <input {...p} value={material.description} onChange={e => setMaterial({ ...material, description: e.target.value })} required />}</Field>}
        <Field label="Quantity">{p => <input {...p} inputMode="decimal" value={material.quantity} onChange={e => setMaterial({ ...material, quantity: e.target.value })} required />}</Field>
        <button type="submit">Add material</button>
      </form>
    </section>
    {s.actor.role === 'technician' && <PhoneInvoice s={s} visit={visit} queued={queued} queue={queue} keptAt={keptAt} />}
    {visit.completion?.office && <p role="status">The office marked this {job?.markedDone ? 'job' : 'visit'} done. You can still record your visit here.</p>}
    {visit.status === 'completed' && !visit.completion?.office ? <p role="status">Visit completed</p>
      : completion ? <p role="status">{completion === 'matched' ? 'Completion recorded on this phone — waiting to send' : 'Completion waiting to send — original booking unconfirmed. Check with dispatch.'}</p>
      : completing ? <Completion visit={visit} job={job!} queue={record} photoPending={photoPending} close={() => setCompleting(false)} />
      : <button className="complete" disabled={photoPending || needsArrival} onClick={() => setCompleting(true)}>Complete visit</button>}
    {needsArrival && !confirming && <p className="muted center">Record your arrival first; completion needs it.</p>}
  </>
}

function Observations({ s, visit, captures, waiting, capture, photoPending, setPhotoPending }: {
  s: Glove; visit: Rec; captures: Rec[]; waiting: Queued[]; capture: ReturnType<typeof visitEvidence>['capture']
  photoPending: boolean; setPhotoPending: (value: boolean) => void
}) {
  const [note, setNote] = useState('')
  const [photoError, setPhotoError] = useState('')
  type Photo = Awaited<ReturnType<typeof shrink>>
  const [unsaved, setUnsaved] = useState<{ photo: Photo; retry: () => void } | null>(null)
  function savePhoto(photo: Photo) {
    if (capture({ kind: 'photo', caption: '', photo }, 'Photo')) {
      setUnsaved(null)
      setPhotoPending(false)
    } else {
      // Keep both the image and the original booking while space is freed.
      setUnsaved({ photo, retry: () => savePhoto(photo) })
    }
  }
  const photos = captures.filter(x => x.kind === 'photo'), pendingPhotos = waiting.filter(q => q.payload.kind === 'photo')
  const notes = captures.filter(x => x.kind === 'note'), pendingNotes = waiting.filter(q => q.payload.kind === 'note')
  // A job can have more than one visit. Keep the job history, but name
  // the earlier stop beside its observations.
  const origin = (x: Queued['payload']) => {
    if (x.visitId === visit.id && !x.late && forBooking(x.bookedFor, visit)) return ''
    const at = byId(s.visits, x.visitId)
    const slot = x.bookedFor ?? (!x.late && at?.local)
    const late = x.late && at?.lateEvidence?.find((item: Rec) => item.captureId === x.id)
    const label = late ? late.reviewed ? 'Reviewed by dispatch' : 'Awaiting dispatch review'
      : x.late ? 'Late evidence' : x.visitId === visit.id ? 'Earlier booking' : 'Other visit'
    return slot ? `${label} · ${dateLabel(slot.date, 'short')}, ${timeRange(slot.start, slot.end)}` : label
  }
  return <>
    <section className="card notes" aria-labelledby="notes-title">
      <h2 id="notes-title" className="section-title">Notes</h2>
      {notes.map(n => <p key={n.id} className="note">{n.text}{origin(n) && <><br /><span className="muted">{origin(n)}</span></>}</p>)}
      {pendingNotes.map(n => <p key={n.commandId} className="note waiting-text">{n.payload.text} · waiting to send{origin(n.payload) && <><br />{origin(n.payload)}</>}</p>)}
      <textarea aria-label="Note" placeholder="Add notes about the job, access, or anything else…" value={note} onChange={e => setNote(e.target.value)} />
      <button disabled={!note.trim()} onClick={() => { if (capture({ kind: 'note', text: note.trim() }, 'Note')) setNote('') }}>Add note</button>
    </section>
    <section className="card photos" aria-labelledby="photos-title">
      <div className="section-title"><h2 id="photos-title">Photos</h2><span className="photo-count">{photos.length + pendingPhotos.length}</span></div>
      <div className="photo-grid">
        {photos.map(p => <figure className="photo" key={p.id}><img src={`/api/glove/files/${p.file.fileId}`} alt={p.caption || 'Site photo'} />{origin(p) && <figcaption className="photo-origin">{origin(p)}</figcaption>}</figure>)}
        {pendingPhotos.map(p => {
          const label = origin(p.payload)
          return <figure className="photo" key={p.commandId}><img src={`data:${p.payload.photo.mediaType};base64,${p.payload.photo.base64}`} alt={p.payload.caption || 'Site photo waiting to send'} /><figcaption className={label ? 'photo-origin' : 'waiting'}>Waiting to send{label && <><br />{label}</>}</figcaption></figure>
        })}
      </div>
      <label className="button photo-add"><Glyph name="plus" />Add photo<input className="visually-hidden" type="file" accept="image/*" capture="environment" disabled={photoPending} onChange={async e => {
        const file = e.target.files?.[0]
        if (!file) return
        e.target.value = ''
        setPhotoPending(true)
        setPhotoError('')
        try { savePhoto(await shrink(file)) }
        catch { setPhotoError('Could not read this photo. Choose another image.'); setPhotoPending(false) }
      }} /></label>
      {photoPending && !unsaved && <p role="status">Preparing photo…</p>}
      {unsaved && <div className="problem" role="alert">
        <p>Photo not saved. Keep this visit open and retry when there is space on the phone.</p>
        <img className="photo-preview" src={`data:${unsaved.photo.mediaType};base64,${unsaved.photo.base64}`} alt="Unsaved photo" />
        <button onClick={unsaved.retry}>Try saving photo again</button>
        <button onClick={() => { setUnsaved(null); setPhotoPending(false) }}>Discard unsaved photo</button>
      </div>}
      {photoError && <p role="alert">{photoError}</p>}
    </section>
  </>
}

function Completion({ visit, job, queue, close, photoPending }: { visit: Rec; job: Rec; queue: QueueFn; close: () => void; photoPending: boolean }) {
  const [summary, setSummary] = useState('')
  const [findings, setFindings] = useState(''), [recommendations, setRecommendations] = useState('')
  const [present, setPresent] = useState(true)
  const [name, setName] = useState('')
  const [reason, setReason] = useState('')
  const [jobComplete, setJobComplete] = useState(true)
  const pad = useRef<HTMLCanvasElement>(null)
  const [signed, setSigned] = useState(false)
  useEffect(() => {
    const canvas = pad.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')!
    ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.strokeStyle = '#1D1B18'
    let drawing = false
    const at = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height] }
    const down = (e: PointerEvent) => { drawing = true; canvas.setPointerCapture(e.pointerId); const [x, y] = at(e); ctx.beginPath(); ctx.moveTo(x, y) }
    const move = (e: PointerEvent) => { if (!drawing) return; const [x, y] = at(e); ctx.lineTo(x, y); ctx.stroke(); setSigned(true) }
    const up = () => { drawing = false }
    canvas.addEventListener('pointerdown', down); canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerup', up)
    return () => { canvas.removeEventListener('pointerdown', down); canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerup', up) }
  }, [present])
  return <form className="card completion" onSubmit={e => {
    e.preventDefault()
    if (photoPending) return
    const signoff = present ? { customerName: name, signature: { mediaType: 'image/png', base64: pad.current!.toDataURL('image/png').split(',')[1] } } : { absentReason: reason }
    if (queue('visit.complete', { visitId: visit.id, summary, findings, recommendations: recommendations.split('\n').map(title => title.trim()).filter(Boolean).map(title => ({ title })), signoff, jobComplete }, `Completion of ${job.number}`)) close()
  }}>
    <h2 className="section-title">Complete visit</h2>
    <Field label="Work done">{p => <textarea {...p} value={summary} onChange={e => setSummary(e.target.value)} required />}</Field>
    <Field label="Findings">{p => <textarea {...p} value={findings} onChange={e => setFindings(e.target.value)} maxLength={4000} />}</Field>
    <Field label="Recommendations" hint="One recommendation per line; the office can draft a quote from it.">{p => <textarea {...p} value={recommendations} onChange={e => setRecommendations(e.target.value)} />}</Field>
    <label className="check-line"><input type="checkbox" checked={jobComplete} onChange={e => setJobComplete(e.target.checked)} /> This finishes the job (no return visit needed)</label>
    <label className="check-line"><input type="checkbox" checked={!present} onChange={e => { setPresent(!e.target.checked); setSigned(false) }} /> The customer is not here to sign</label>
    {present ? <>
      <Field label="Customer name">{p => <input {...p} value={name} onChange={e => setName(e.target.value)} required />}</Field>
      <p className="muted">Customer signature</p>
      <canvas ref={pad} className="signature" width={600} height={200} aria-label="Signature pad: the customer signs here with a finger" />
      <button type="button" onClick={() => { const c = pad.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); setSigned(false) }}>Clear signature</button>
    </> : <Field label="Why there is no sign-off">{p => <input {...p} value={reason} onChange={e => setReason(e.target.value)} required />}</Field>}
    {present && !signed && <p className="muted" role="status">You can save once the customer has signed in the box, or once you tick that they are not here to sign.</p>}
    <div className="actions"><button className="complete" type="submit" disabled={present && !signed}>Save completion</button><button type="button" onClick={close}>Back</button></div>
    {photoPending && <p role="status">Finish saving or discard the unsaved photo before completing this visit.</p>}
  </form>
}
