import { useEffect, useState } from 'react'
import type { Glove, Run } from '../api'
import { Badge, Empty } from '../controls'
import { can } from '../roles'
import { BlockedNumbers, Suggestion, TurnOff, TwilioCharges } from './beside'
import { YourNumber } from './number'
import { Ringing } from './ringing'
import { draftOf, suggested, useCallSetup, type CallSetup, type Draft } from './setup'
import { AtTwilio, TryIt } from './twilio'

// COMM-009, the owner's one page for calls: the number, whose phones ring,
// when, the limits, what is left to do at Twilio, and a trial call before the
// main number moves. Glove answers nothing itself and records nothing.

export function Calls({ s, run }: { s: Glove; run: Run }) {
  return can(s.actor, 'voice.configure') ? <CallSettings s={s} run={run} /> : <div className="page"><section className="titlebar"><div><h1>Calls</h1></div></section><Empty title="The owner sets up calls" glyph="phone">Calls to ring back are on Today.</Empty></div>
}

function CallSettings({ s, run }: { s: Glove; run: Run }) {
  const { setup, error, steps, check, checking, forget } = useCallSetup(s.version)
  return <div className="page calls-page">
    <section className="titlebar"><div><h1>Calls</h1><p className="subtitle">Customers call your business number, and your own phones ring</p></div>{setup && <Standing setup={setup} />}</section>
    {error && <div className="problem" role="alert"><strong>{error}</strong></div>}
    {!setup && !error && <p role="status">Loading your call settings…</p>}
    {setup && <Settings s={s} run={run} setup={setup} steps={steps} check={check} checking={checking} forget={forget} />}
  </div>
}

function Standing({ setup }: { setup: CallSetup }) {
  if (setup.steps.find(step => step.id === 'phones')?.state !== 'done') return <Badge tone="grey">Ringing is off</Badge>
  return setup.ringsNow ? <Badge tone="green" check>Your phones ring</Badge> : <Badge tone="gold">Outside your hours now</Badge>
}

function Settings({ s, run, setup, steps, check, checking, forget }: { s: Glove; run: Run; setup: CallSetup } & Pick<ReturnType<typeof useCallSetup>, 'steps' | 'check' | 'checking' | 'forget'>) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(setup))
  // This page reads more often than the rest of the app, and the app reads right after a command.
  const version = Math.max(setup.version, s.business[0].version), zone = s.business[0].timezone, { proposal } = setup
  // Reading again leaves the form alone; settings saved here or by another owner show as saved.
  const saved = JSON.stringify(draftOf(setup))
  useEffect(() => setDraft(JSON.parse(saved)), [saved])
  const use = () => { setDraft(suggested(draft, proposal!)); document.querySelector('[aria-label="Whose phones ring"]')?.scrollIntoView({ block: 'start' }) }
  return <>
    {proposal && <Suggestion setup={setup} proposal={proposal} version={version} run={run} zone={zone} use={use} />}
    <div className="two-col settings">
      <div className="call-steps">
        <YourNumber setup={setup} version={version} run={run} changed={forget} />
        <Ringing setup={setup} draft={draft} setDraft={setDraft} version={version} run={run} zone={zone} />
        <AtTwilio setup={setup} steps={steps} check={check} checking={checking} />
        <TryIt setup={setup} zone={zone} />
      </div>
      <div><TwilioCharges /><BlockedNumbers setup={setup} run={run} zone={zone} /><TurnOff setup={setup} version={version} run={run} /></div>
    </div>
  </>
}

/** On Team and settings, beside the other connections: where the call settings are. */
export function CallsLink({ s }: { s: Glove }) {
  const b = s.business[0]
  if (!b || !can(s.actor, 'voice.configure')) return null
  return <section className="panel" aria-label="Calls"><h2>Calls</h2>
    <p>{b.voice?.enabled ? 'Your phones ring when customers call your business number.' : 'Put your business number on Glove: your own phones ring, and calls nobody takes wait on Today.'}</p>
    <div className="actions"><a className="button" href="#calls">{b.voice?.enabled ? 'Change call settings' : 'Set up calls'}</a></div>
  </section>
}
