import { when } from '../api'
import { callerName, reachedAs, shownNumber } from '../phone-number'
import type { Taken } from './setup'

const nobodyYet = 'Not a customer in Glove yet.'
const since = ({ customers, jobsSince }: Taken) => !customers.length ? nobodyYet : !jobsSince.length ? 'No job since.' : null

/** Who took which call this week. Glove does not hear what was said, so it says where nothing came into Glove afterwards. */
export function TakenThisWeek({ taken, zone }: { taken: Taken[]; zone: string }) {
  return <section className="panel" aria-label="Calls taken this week"><h2>Calls taken this week</h2>
    {taken.length ? <>
      <p>Glove does not hear what was said. Where nothing has come of a call, ask whoever took it what they promised.</p>
      <ul className="rows">{taken.map(call => <li key={call.id}><div>
        <strong>{call.customers.length ? call.customers.map(reachedAs).join(' or ') : <span className="nowrap">{callerName(call)}</span>}</strong>
        <p className="muted">{when(call.at, zone)}, {call.minutes} min. Taken by {call.takenBy ?? (call.phone ? shownNumber(call.phone) : 'one of your phones')}</p>
        <p>{since(call) ?? <>Since then {call.jobsSince.map((job, i) => <span key={job.id}>{i > 0 && ', '}<a href={`#jobs/${job.id}`}>{job.number}</a></span>)}</>}</p>
      </div></li>)}</ul>
    </> : <p className="muted">None yet. Calls nobody took are on Today.</p>}
  </section>
}
