import { when } from '../api'
import { callerName, reachedAs, shownNumber } from '../phone-number'
import type { CallSetup, Taken } from './setup'

/** The phone, and whether it is the one that rings outside the hours. */
const phoneName = (phone: string | null, voice: CallSetup['voice']) => !phone ? 'one of your phones' : phone === voice?.onCall && !voice.phones.includes(phone) ? `the on-call phone, ${shownNumber(phone)}` : shownNumber(phone)

const nobodyYet = 'Not a customer in Glove yet.'
const since = ({ customers, jobsSince }: Taken) => !customers.length ? nobodyYet : !jobsSince.length ? 'No job since.' : null

/** The caller's number, to ring them from here. */
const Caller = ({ call }: { call: Taken }) => call.caller ? <a className="nowrap" href={`tel:${call.caller}`}>{callerName(call)}</a> : <span>{callerName(call)}</span>

/** Who took which call this week. Glove does not hear what was said, so it says where nothing came into Glove afterwards. */
export function TakenThisWeek({ setup: { taken, voice }, zone }: { setup: CallSetup; zone: string }) {
  return <section className="panel" aria-label="Calls taken this week"><h2>Calls taken this week</h2>
    {taken.length ? <>
      <p>Glove does not hear what was said. Where nothing has come of a call, ask whoever took it what they promised.</p>
      <ul className="rows">{taken.map(call => <li key={call.id}><div>
        <strong>{call.customers.length ? call.customers.map((customer, i) => <span key={customer.id}>{i > 0 && ' or '}<a href={`#customers/${customer.id}`}>{reachedAs(customer)}</a></span>) : <Caller call={call} />}</strong>
        <p className="muted">{when(call.at, zone)}, {call.minutes} min. Taken by {call.takenBy ?? phoneName(call.phone, voice)}</p>
        {call.customers.length > 0 && <p><Caller call={call} /></p>}
        <p>{since(call) ?? <>Since then {call.jobsSince.map((job, i) => <span key={job.id}>{i > 0 && ', '}<a href={`#jobs/${job.id}`}>{job.number}</a></span>)}</>}</p>
      </div></li>)}</ul>
    </> : <p className="muted">None yet. Calls nobody took are on Today.</p>}
  </section>
}
