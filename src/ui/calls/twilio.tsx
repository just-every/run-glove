import { useState } from 'react'
import { when } from '../api'
import { Badge, Field, type Tone } from '../controls'
import { callerName, shownNumber } from '../phone-number'
import { talked, type CallSetup, type Step } from './setup'

const tones: Record<Step['state'], Tone> = { done: 'green', todo: 'gold', unknown: 'grey' }
const words = { done: 'Done', todo: 'To do', unknown: 'Not checked' }

/** 5. The one setting made at Twilio, and what still stands between a caller and the phones. */
export function AtTwilio({ setup, steps, check, checking, checkedAt, zone }: { setup: CallSetup; steps: Step[]; check: () => Promise<void>; checking: boolean; checkedAt: string | null; zone: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => { try { await navigator.clipboard.writeText(setup.address); setCopied(true) } catch { setCopied(false) } }
  return <section className="panel call-step" aria-label="At Twilio"><h2>At Twilio</h2>
    <p>Tell Twilio to send the calls here. In the Twilio console:</p>
    <ol className="plain-steps">
      <li>Open <strong>Phone Numbers → Manage → Active numbers</strong> and choose {setup.line ? shownNumber(setup.line.number) : 'your number'}.</li>
      <li>Under <strong>Voice</strong>, at <strong>A call comes in</strong>, choose <strong>Webhook</strong>.</li>
      <li>Paste this address, choose <strong>HTTP POST</strong> and save.</li>
    </ol>
    <div className="inline-form"><Field label="Address for Twilio">{p => <input {...p} value={setup.address} readOnly onFocus={e => e.currentTarget.select()} />}</Field><button type="button" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button></div>
    <p>Calls need Glove to be reachable. For the time it is not, Twilio has <strong>Primary handler fails</strong> just below: something that does not depend on Glove, such as a TwiML Bin that rings one of your phones. Without it, callers then hear an error, and Glove never learns that they rang.</p>
    <h3>Is everything ready?</h3>
    <ul className="rows call-checks">{steps.map(step => <li key={step.id}><div><p>{step.text}</p>{step.state !== 'done' && step.next && <p className="muted">{step.next}</p>}</div><Badge tone={tones[step.state]} check={step.state === 'done'}>{words[step.state]}</Badge></li>)}</ul>
    <div className="actions"><button type="button" disabled={checking} onClick={() => void check()}>{checking ? 'Asking Twilio…' : 'Check the setup'}</button><span className="muted" role="status" aria-label="Last check">{checkedAt && !checking && `Checked ${when(checkedAt, zone)}`}</span></div>
    <p className="muted">The check only reads your settings at Twilio, and also runs when you open this page. It changes nothing there and calls nobody.</p>
  </section>
}

/** 6. One trial call before the main number moves. */
export function TryIt({ setup, zone }: { setup: CallSetup; zone: string }) {
  const number = setup.line ? shownNumber(setup.line.number) : 'your Twilio number', call = setup.lastCall
  return <section className="panel call-step" aria-label="Try it first"><h2>Try it before you move your main number</h2>
    <p>Glove’s calling has been tested against a stand-in for Twilio, not yet with real calls. So try it yourself first.</p>
    <ol className="plain-steps">
      <li>Call <strong className="nowrap">{number}</strong> from a phone that is not on your list. Pick up{setup.voice?.screen && ', press 1'} and talk.</li>
      <li>Call again and let it ring out. The call should appear under <a href="#today">Missed calls</a> on Today.</li>
      <li>Then ask your phone company to forward your main number to {number}, or move your main number to Twilio.</li>
      <li>After you forward it, call your main number from another phone and look below. It should show that phone’s number. Some phone companies pass on your main number instead, sometimes only for some calls, and then nobody can see who to call back. Ask them to pass on the caller’s own number.</li>
    </ol>
    <div className="last-call" role="status" aria-label="Last call"><strong>Last call</strong>{call ? <><p>{callerName(call)}, {when(call.at, zone)}: {happened(call)}</p>{call.passedOn && <p>This call showed your main number. If a customer rang, Glove cannot tell who: ask your phone company to pass on the caller’s own number.</p>}</> : <p className="muted">None yet. A call shows here by itself within a few seconds.</p>}</div>
    <p><strong>Do not forward the phones on your list back to {number}.</strong> The call would come straight back. Glove gives it a busy tone when it can tell. When it cannot, your limit on calls at once ends the circle.</p>
  </section>
}
const happened = ({ state, why, durationSeconds }: NonNullable<CallSetup['lastCall']>) => state === 'ringing' ? 'your phones are ringing now.' : state === 'talking' ? 'somebody took it and is talking now.' : state === 'answered' ? `answered, ${talked(durationSeconds)}.` : `not taken. ${why}.`
