import { useRef } from 'react'
import type { Failure } from '../api'
import { Field } from '../controls'
import { Glyph } from '../glyphs'
import { IconButton } from '../icon-button'
import { dayNames, fieldError, midnight, week, type Draft, type Span } from './setup'

type Props = { draft: Draft; change: (next: Partial<Draft>) => void; error: Failure | null; zone: string }
const usual = { start: '08:00', end: '17:00' }
const usualWeek: Span[] = week.slice(0, 5).map(day => ({ day, ...usual }))

/** 3. When the phones ring, and what a caller gets the rest of the time. */
export function WhenTheyRing({ draft, change, error, zone }: Props) {
  const { hours } = draft
  // The week last shown comes back when somebody looks at "At every hour" and returns.
  const lastWeek = useRef(usualWeek)
  if (hours.length) lastWeek.current = hours
  return <section className="panel call-step" aria-label="When they ring"><h2>When they ring</h2>
    <fieldset className="choices"><legend className="visually-hidden">When they ring</legend>
      <label className="check-line"><input type="radio" name="call-hours" checked={!hours.length} onChange={() => change({ hours: [] })} /> <span>At every hour</span></label>
      <label className="check-line"><input type="radio" name="call-hours" checked={hours.length > 0} onChange={() => { if (!hours.length) change({ hours: lastWeek.current }) }} /> <span>Only in our hours</span></label>
    </fieldset>
    {hours.length > 0 && <>
      <div className="week">{week.map(day => <Day key={day} day={day} hours={hours} setHours={next => change({ hours: next })} error={fieldError(error, `hours ${day}`)} />)}</div>
      {fieldError(error, 'hours') && <p className="field-error" role="alert" tabIndex={-1}>{fieldError(error, 'hours')}</p>}
      <p className="muted">Times are in {zone.replaceAll('_', ' ')}, your business’s time zone.</p>
      <fieldset className="choices"><legend>Outside those hours</legend>
        <label className="check-line"><input type="radio" name="call-outside" checked={draft.outside === 'message'} onChange={() => change({ outside: 'message' })} /> <span>Say we are closed<small>The caller hears that you are closed and have noted the call. It waits under Missed calls.</small></span></label>
        <label className="check-line"><input type="radio" name="call-outside" checked={draft.outside === 'ring'} onChange={() => change({ outside: 'ring' })} /> <span>Ring the same phones</span></label>
        <label className="check-line"><input type="radio" name="call-outside" checked={draft.outside === 'onCall'} onChange={() => change({ outside: 'onCall' })} /> <span>Ring one on-call phone</span></label>
      </fieldset>
      {draft.outside === 'onCall' && <div className="phone-row"><Field label="On-call phone" error={fieldError(error, 'the on-call phone')}>{p => <input {...p} type="tel" value={draft.onCall} onChange={e => change({ onCall: e.target.value })} placeholder="+1 312 555 0209" autoComplete="off" required />}</Field></div>}
    </>}
  </section>
}

/** One day: closed, or open once or more, such as before and after lunch. */
function Day({ day, hours, setHours, error }: { day: Span['day']; hours: Span[]; setHours: (hours: Span[]) => void; error?: string }) {
  const name = dayNames[day], spans = hours.filter(h => h.day === day), others = hours.filter(h => h.day !== day)
  // The last open day stays: with no hours at all the phones would ring day and night.
  const put = (next: Omit<Span, 'day'>[]) => { if (next.length || others.length) setHours([...others, ...next.map(span => ({ day, start: span.start, end: span.end }))]) }
  return <div className="day" role="group" aria-label={name}>
    <label className="check-line"><input type="checkbox" checked={spans.length > 0} disabled={spans.length > 0 && !others.length} onChange={e => put(e.target.checked ? [usual] : [])} /> {name}</label>
    <div className="spans">{spans.length ? spans.map((span, i) => <div className="span" key={i}>
      <input type="time" aria-label={`${name} from`} aria-invalid={!!error && span.end <= span.start || undefined} value={span.start} onChange={e => put(spans.map((x, j) => j === i ? { ...x, start: e.target.value } : x))} required />
      <span>to</span>
      <input type="time" aria-label={`${name} until`} value={span.end === midnight ? '00:00' : span.end} onChange={e => put(spans.map((x, j) => j === i ? { ...x, end: e.target.value === '00:00' ? midnight : e.target.value } : x))} required />
      {i === 0 ? <IconButton type="button" className="icon-button" tooltip={`More hours on ${name}`} aria-label={`More hours on ${name}`} disabled={spans.length === 3 || spans.at(-1)!.end === midnight} onClick={() => put([...spans, { start: spans.at(-1)!.end, end: spans.at(-1)!.end < '20:00' ? '20:00' : midnight }])}><Glyph name="plus" /></IconButton>
        : <IconButton type="button" className="icon-button" tooltip={`Remove these hours on ${name}`} aria-label={`Remove these hours on ${name}`} onClick={() => put(spans.filter((_, j) => j !== i))}><Glyph name="close" /></IconButton>}
    </div>) : <span className="muted">Closed</span>}
      {error && <small className="field-error" role="alert" tabIndex={-1}>{error}</small>}</div>
  </div>
}
