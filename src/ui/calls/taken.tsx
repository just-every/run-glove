import { useEffect, useRef } from 'react'
import { when } from '../api'
import { callerName, reachedAs, shownNumber } from '../phone-number'
import type { Taken } from './setup'

/** Whose phone had the call: a technician's own, the one that rings outside the hours, or another by its number. */
const phoneName = ({ takenBy, phone, onCall }: Taken) => takenBy ?? (!phone ? 'one of your phones' : onCall ? `the on-call phone, ${shownNumber(phone)}` : shownNumber(phone))

/** The caller's number, to ring them from here. */
const Caller = ({ call }: { call: Taken }) => call.caller ? <a className="nowrap" href={`tel:${call.caller}`}>{callerName(call)}</a> : <span>{callerName(call)}</span>

function Line({ call, zone }: { call: Taken; zone: string }) {
  const { customers, jobsSince, open } = call
  return <li><div>
    <strong>{customers.length ? customers.map((customer, i) => <span key={customer.id}>{i > 0 && ' or '}<a href={`#customers/${customer.id}`}>{reachedAs(customer)}</a></span>) : <Caller call={call} />}</strong>
    <p className="muted">{when(call.at, zone)}, {call.minutes} min. Taken by {phoneName(call)}</p>
    {customers.length > 0 && <p><Caller call={call} /></p>}
    {!customers.length ? <p>Not a customer in Glove yet.</p> : jobsSince.length > 0 && <p>Since then {jobsSince.map((job, i) => <span key={job.id}>{i > 0 && ', '}<a href={`#jobs/${job.id}`}>{job.number}</a>{job.customer && ` for ${job.customer}`}</span>)}{open && '. Several customers have this number, so ask whose call it was.'}</p>}
  </div></li>
}

/** Which phone took which call this week. Glove does not hear what was said, so the calls nothing is known to have come of stand first. */
export function TakenThisWeek({ taken, takenOpen, zone, focus }: { taken: Taken[]; takenOpen: number; zone: string; focus: boolean }) {
  const section = useRef<HTMLElement>(null)
  useEffect(() => { if (focus) section.current?.scrollIntoView({ block: 'start' }) }, [focus])
  const open = taken.filter(call => call.open), settled = taken.filter(call => !call.open)
  const list = (title: string, calls: Taken[]) => calls.length > 0 && <><h3>{title}</h3><ul className="rows" aria-label={title}>{calls.map(call => <Line key={call.id} call={call} zone={zone} />)}</ul></>
  return <section ref={section} className="panel" aria-label="Calls taken this week"><h2>Calls taken this week</h2>
    {taken.length ? <>
      <p>Glove does not hear what was said. Where nothing has come of a call, ask whoever had that phone what they promised.</p>
      {list(`Still to ask about (${takenOpen})`, open)}
      {takenOpen > open.length && <p className="muted">Only the newest {open.length} are listed.</p>}
      {list('With a job since', settled)}
    </> : <p className="muted">None yet. Calls nobody took are on Today.</p>}
  </section>
}
