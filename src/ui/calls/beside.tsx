import { when, type Run } from '../api'
import { Confirm } from '../confirm'
import { Problem, useAction } from '../controls'
import { shownNumber } from '../phone-number'
import { hoursWords, limitsWords, modeWords, outsideWords, suggested, draftOf, type CallSetup, type Proposal } from './setup'

/** What an agent suggests, against what is saved. Only the owner's own save changes anything. */
export function Suggestion({ setup, proposal, version, run, zone, use }: { setup: CallSetup; proposal: Proposal; version: number; run: Run; zone: string; use: () => void }) {
  const { error, act } = useAction()
  const now = draftOf(setup), next = suggested(now, proposal), press = (on: boolean) => on ? 'Yes' : 'No'
  const rows = [['How phones ring', modeWords(now.mode), modeWords(next.mode)], ['Press 1 to take the call', press(now.screen), press(next.screen)], ['When they ring', hoursWords(now.hours), hoursWords(next.hours)], ['Outside those hours', outsideWords(now), outsideWords(next)], ['Limits', limitsWords(now.limits), limitsWords(next.limits)]].filter(([, before, after]) => !setup.voice || before !== after)
  return <section className="panel suggestion" aria-label="Suggested call settings"><h2>Suggested settings</h2>
    <p>{proposal.by.name} suggested this {when(proposal.at, zone)}. Nothing changes until you save.{proposal.note && <> “{proposal.note}”</>}</p>
    {rows.length ? <table className="table"><thead><tr><th>Setting</th>{setup.voice && <th>Now</th>}<th>Suggested</th></tr></thead><tbody>{rows.map(([what, before, after]) => <tr key={what}><td>{what}</td>{setup.voice && <td data-label="Now:">{before}</td>}<td data-label="Suggested:"><strong>{after}</strong></td></tr>)}</tbody></table> : <p>It is the same as your settings now.</p>}
    <div className="actions"><button type="button" className="primary" onClick={use}>Use these settings</button><button type="button" className="quiet" onClick={() => void act(run('voice.dismissProposal', { version }))}>Set aside</button></div>
    <Problem error={error} />
  </section>
}

export function BlockedNumbers({ setup, run, zone }: { setup: CallSetup; run: Run; zone: string }) {
  const { error, act } = useAction()
  return <section className="panel" aria-label="Blocked numbers"><h2>Blocked numbers</h2>
    {setup.blocked.length ? <ul className="rows">{setup.blocked.map(entry => <li key={entry.number}><div><strong className="nowrap">{shownNumber(entry.number)}</strong><p className="muted">Blocked by {entry.by}, {when(entry.at, zone)}</p></div><button type="button" onClick={() => void act(run('call.unblock', { number: entry.number }))}>Let ring again</button></li>)}</ul>
      : <p className="muted">None. Block a caller from their line under Missed calls on Today.</p>}
    <Problem error={error} />
  </section>
}

export function TwilioCharges() {
  return <section className="panel" aria-label="What Twilio charges for"><h2>What Twilio charges for</h2>
    <p>Twilio bills you directly for:</p>
    <ul>
      <li>the number, every month</li>
      <li>each minute of an incoming call</li>
      <li>each minute of every phone that answers, also while it hears the question to press 1</li>
    </ul>
    <p>See <a href="https://www.twilio.com/voice/pricing" target="_blank" rel="noopener noreferrer">Twilio’s price page</a> for your country.</p>
  </section>
}

export function TurnOff({ setup, version, run }: { setup: CallSetup; version: number; run: Run }) {
  const { error, act } = useAction()
  return <section className="panel" aria-label="Stop the ringing"><h2>Stop the ringing</h2>
    <p>Pause and Stop stop what agents do. They do not silence your phones.</p>
    {setup.voice?.enabled && setup.line ? <Confirm ask="Turn ringing off" danger yes="Turn it off" no="Keep ringing" question={`Glove then hangs up on whoever calls ${shownNumber(setup.line.number)}, and those calls are not listed. Forward the number elsewhere first.`} onYes={() => void act(run('voice.configure', { version, enabled: false }))} />
      : <p className="muted">Ringing is off now.</p>}
    <Problem error={error} />
  </section>
}
