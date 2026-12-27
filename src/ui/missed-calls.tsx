import { useRef, useState } from 'react'
import { when, type Failure, type Glove, type MissedCall, type Outcome, type Run } from './api'
import { Empty, Problem, useAction } from './controls'
import { Glyph } from './glyphs'
import { CallCustomer, CallJob, CallLink, CallNote, CloseCall } from './missed-call-forms'
import { callerName, reachedAs } from './phone-number'
import { CallAlerts } from './push'
import { can } from './roles'
import { TodayRows } from './today-rows'

// COMM-009: the calls nobody took, one line per caller, until a person has
// called back or found there is no need. Nothing here calls or texts anybody:
// the number is a link the person's own phone dials.

/** A caller who rings again gets a newer call; what the person is typing on their line stays. On a number several customers share each call is its own line. */
const callerKey = (line: MissedCall) => line.sharedNumber ? line.id : line.caller ?? line.id
const settledWords = { calledBack: 'Called back by', job: 'Made a job by', noNeed: 'No call back needed, closed by', unwanted: 'Unwanted, closed by', blocked: 'Number blocked by' } as const
const settledBy = ({ settled }: MissedCall) => settled ? `${settledWords[settled.how]} ${settled.by}` : ''

function CallerNumber({ line }: { line: MissedCall }) {
  return line.caller ? <a className="caller-number" href={`tel:${line.caller}`}><Glyph name="phone" />{callerName(line)}</a> : <span className="caller-number withheld">{callerName(line)}</span>
}

export function MissedCalls({ s, run }: { s: Glove; run: Run }) {
  const [gone, setGone] = useState<{ key: string; message: string } | null>(null)
  // The button that dealt with a call goes away with its line, so the list's heading takes the keyboard's place.
  const heading = useRef<HTMLHeadingElement>(null), moved = () => heading.current?.focus({ preventScroll: true })
  const calls = s.missedCalls, zone = s.business[0]?.timezone ?? 'UTC', taken = s.takenWithoutJob ?? 0
  if (!calls || !calls.waiting.length && !calls.settled.length && !gone && !taken) return null
  const { waiting, settled } = calls
  return <section className="panel missed-calls" aria-label="Missed calls">
    <h2 ref={heading} tabIndex={-1}>Missed calls{waiting.length > 0 && <span className="count">{waiting.length}</span>}</h2>
    {gone && !waiting.some(line => callerKey(line) === gone.key) && <p role="status">{gone.message}</p>}
    {waiting.length > 0 ? <ul className="calls">{waiting.map(line => <WaitingCall key={callerKey(line)} s={s} run={run} line={line} zone={zone} gone={message => setGone(message ? { key: callerKey(line), message } : null)} moved={moved} />)}</ul> : <p className="muted">Nobody is waiting to be called back.</p>}
    {taken > 0 && <p>{taken === 1 ? '1 call taken this week may have no job yet.' : `${taken} calls taken this week may have no job yet.`} <a href="#calls/taken">See which phone took {taken === 1 ? 'it' : 'them'}</a> and ask what was promised.</p>}
    {settled.length > 0 && <details className="today-settled"><summary>Dealt with this week ({settled.length})</summary>
      <TodayRows label="calls dealt with">{settled.map(line => <SettledCall key={line.id} run={run} line={line} zone={zone} mayReopen={can(s.actor, 'call.reopen')} moved={moved} />)}</TodayRows>
    </details>}
  </section>
}

type Panel = 'note' | 'link' | 'customer' | 'job' | 'close'

function WaitingCall({ s, run, line, zone, gone, moved }: { s: Glove; run: Run; line: MissedCall; zone: string; gone: (message: string) => void; moved: () => void }) {
  // A note half written stays while another panel is open.
  const [panel, setPanel] = useState<Panel | null>(null), [note, setNote] = useState('')
  const { error, setError, act } = useAction()
  const may = (type: string) => can(s.actor, type)
  const show = (next: Panel) => { setError(null); setPanel(panel === next ? null : next) }
  /** A call somebody else dealt with leaves the list, so the list says what became of it. */
  const refused = ({ code, message, details }: Failure) => {
    if (code !== 'STALE' && code !== 'CALL_STATE') return
    const now: MissedCall | undefined = details?.record
    gone(code === 'STALE' && now?.state === 'settled' ? `${callerName(now)} is already dealt with. ${settledBy(now)}.` : message)
  }
  const send = async (type: string, payload: object = {}): Promise<Outcome> => {
    const outcome = await act(run(type, { callId: line.id, version: line.version, ...payload }), () => { gone(''); setPanel(null); if (type === 'call.note') setNote(''); if (type === 'call.close' || type === 'call.block') moved() })
    if (!outcome.ok) refused(outcome.error)
    return outcome
  }
  const option = (id: Panel, label: string) => <button type="button" aria-expanded={panel === id} onClick={() => show(id)}>{label}</button>
  const candidates = line.candidates ?? []
  return <li aria-label={callerName(line)}>
    <CallerNumber line={line} />
    <div className="call-about">
      {line.customer ? <p><a href={`#customers/${line.customer.id}`}><strong>{line.customer.name}</strong></a>{may('call.link') && <> <button type="button" className="link-button change" aria-expanded={panel === 'link'} onClick={() => show('link')}>Change</button></>}</p>
        : !candidates.length && <p><strong>{line.caller ? 'Not a customer yet' : 'Unknown caller'}</strong></p>}
      <p className="muted">{line.why} · {when(line.at, zone)}{line.count > 1 && <> · called {line.count} times, first {when(line.firstAt, zone)}</>}{line.texted && ' · booking text asked for'}</p>
      {line.gotThroughSince && <p>Somebody got through from this number {when(line.gotThroughSince, zone)}. Several customers have or had it, so this call waits until you know it was the same person.</p>}
      {candidates.length > 0 && <div className="candidates"><p>{candidates.length === 1 ? 'A customer’s number matches. Was it them?' : 'More than one customer’s number matches. Who called?'}</p>{may('call.link') ? <div className="actions">{candidates.map(c => <button type="button" key={c.id} onClick={() => void send('call.link', { customerId: c.id })}>{candidates.length === 1 ? `It was ${reachedAs(c)}` : reachedAs(c)}</button>)}</div> : <p>{candidates.map(reachedAs).join(', ')}</p>}</div>}
      {line.notes.length > 0 && <ul className="call-notes">{line.notes.map(n => <li key={n.at + n.text}>{n.text} <span className="muted">{n.by.name}, {when(n.at, zone)}</span></li>)}</ul>}
    </div>
    <div className="actions call-actions">
      {line.caller && may('call.close') && <button type="button" onClick={() => void send('call.close', { how: 'calledBack' })}>Called back</button>}
      {may('call.note') && option('note', 'Note')}
      {line.customer && !line.job && may('job.create') && option('job', 'New job')}
      {!line.customer && may('call.link') && option('link', 'Link to customer')}
      {!line.customer && may('call.customer') && option('customer', 'New customer')}
      {may('call.close') && option('close', 'Close')}
    </div>
    {panel === 'note' && <CallNote note={note} setNote={setNote} send={send} error={error} mayClose={!!line.caller && may('call.close')} />}
    {panel === 'link' && <CallLink s={s} line={line} send={send} />}
    {panel === 'customer' && <CallCustomer line={line} send={send} error={error} mayLink={may('call.link')} />}
    {panel === 'job' && line.customer && <CallJob s={s} run={run} callId={line.id} about={line.notes.at(-1)?.text ?? ''} customer={line.customer} done={() => setPanel(null)} />}
    {panel === 'close' && <CloseCall line={line} send={send} mayBlock={!!line.caller && may('call.block')} />}
    {!error?.details?.field && panel !== 'customer' && <Problem error={error} />}
  </li>
}

function SettledCall({ run, line, zone, mayReopen, moved }: { run: Run; line: MissedCall; zone: string; mayReopen: boolean; moved: () => void }) {
  const { error, act } = useAction()
  return <li><div>
    <strong className="nowrap">{line.caller ? <a href={`tel:${line.caller}`}>{callerName(line)}</a> : callerName(line)}</strong>{line.customer && <> · <a href={`#customers/${line.customer.id}`}>{line.customer.name}</a></>}{line.job && <> · <a href={`#jobs/${line.job.id}`}>{line.job.number}</a></>}
    <p className="muted">{settledBy(line)}, {when(line.settled?.at, zone)}</p>
    {line.notes.map(n => <p key={n.at + n.text}>{n.text}</p>)}
    <Problem error={error} />
  </div>{mayReopen && <button type="button" onClick={() => void act(run('call.reopen', { callId: line.id, version: line.version }), moved)}>Put back</button>}</li>
}

/** Today for a role that rings people back but does not read the business's figures. */
export function MissedCallsPage({ s, run }: { s: Glove; run: Run }) {
  return <div className="page"><section className="titlebar"><div><h1>Today</h1></div></section>
    <MissedCalls s={s} run={run} />
    {!s.missedCalls?.waiting.length && !s.missedCalls?.settled.length && <Empty title="No missed calls" glyph="phone">A call nobody takes waits here to be called back.</Empty>}
    <CallAlerts s={s} />
  </div>
}

/** On every other screen: that somebody waits to be called back, and where. */
export function MissedCallNotice({ s }: { s: Glove }) {
  const waiting = s.missedCalls?.waiting.length
  if (!waiting) return null
  return <section className="notice prepared" aria-label="Missed calls"><a href="#today">{waiting === 1 ? '1 missed call waits' : `${waiting} missed calls wait`} for a call back</a></section>
}
