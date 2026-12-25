import { useEffect, useState } from 'react'
import type { Glove, Run } from '../api'
import { Badge, Empty } from '../controls'
import { can } from '../roles'
import { BlockedNumbers, Suggestion, TurnOff, TwilioCharges } from './beside'
import { YourNumber } from './number'
import { Ringing } from './ringing'
import { draftOf, standing, suggested, useCallSetup, type CallSetup, type Draft, type Step } from './setup'
import { TakenThisWeek } from './taken'
import { AtTwilio, TryIt } from './twilio'

// COMM-009, the owner's one page for calls: the number, whose phones ring,
// when, the limits, what is left to do at Twilio, and a trial call before the
// main number moves. Glove answers nothing itself and records nothing.

export function Calls({ s, run, focus }: { s: Glove; run: Run; focus: string }) {
  return can(s.actor, 'voice.configure') ? <CallSettings s={s} run={run} focus={focus} /> : <div className="page"><section className="titlebar"><div><h1>Calls</h1></div></section><Empty title="The owner sets up calls" glyph="phone">Calls to ring back are on Today.</Empty></div>
}

function CallSettings({ s, run, focus }: { s: Glove; run: Run; focus: string }) {
  const { setup, error, steps, check, checking, checkedAt, forget } = useCallSetup(s.version)
  return <div className="page calls-page">
    <section className="titlebar"><div><h1>Calls</h1><p className="subtitle">Customers call your business number, and your own phones ring</p></div>{setup && <Standing setup={setup} steps={steps} />}</section>
    {error && <div className="problem" role="alert"><strong>{error}</strong></div>}
    {!setup && !error && <p role="status">Loading your call settings…</p>}
    {setup && <Settings s={s} run={run} setup={setup} steps={steps} check={check} checking={checking} checkedAt={checkedAt} forget={forget} focus={focus} />}
  </div>
}

function Standing({ setup, steps }: { setup: CallSetup; steps: Step[] }) {
  const now = standing(setup, steps)
  if (now === 'off') return <Badge tone="grey">Ringing is off</Badge>
  if (now === 'unready') return <Badge tone="gold">Not ready yet: see “Is everything ready?”</Badge>
  return now === 'rings' ? <Badge tone="green" check>Your phones ring</Badge> : <Badge tone="gold">Outside your hours now</Badge>
}

/** What the owner typed and has not saved is still there when they come back from another page. It is never stored. */
let unsaved: { by: string; from: string; draft: Draft } | null = null

function Settings({ s, run, setup, steps, check, checking, checkedAt, forget, focus }: { s: Glove; run: Run; setup: CallSetup; focus: string } & Pick<ReturnType<typeof useCallSetup>, 'steps' | 'check' | 'checking' | 'checkedAt' | 'forget'>) {
  const [kept] = useState(() => unsaved?.by === s.actor.id ? unsaved : null)
  const [draft, setDraft] = useState<Draft>(() => kept?.draft ?? draftOf(setup))
  // This page reads more often than the rest of the app, and the app reads right after a command.
  const version = Math.max(setup.version, s.business[0].version), zone = s.business[0].timezone, { proposal } = setup
  // Reading again leaves the form alone. What is saved here shows as saved; what another owner
  // saves shows by itself too, unless this form has changes of its own, which then stay until this owner chooses.
  const saved = JSON.stringify(draftOf(setup)), filled = JSON.stringify(draft)
  const [from, setFrom] = useState(kept?.from ?? saved), [savedAt, setSavedAt] = useState(Infinity)
  const own = setup.version >= savedAt, follow = own || saved !== from && (filled === from || filled === saved)
  const load = () => { setDraft(JSON.parse(saved)); setFrom(saved); setSavedAt(Infinity) }
  useEffect(() => { if (follow) load() }, [follow, saved])
  useEffect(() => { unsaved = filled === from ? null : { by: s.actor.id, from, draft } }, [filled, from])
  const use = () => { setDraft(suggested(draft, proposal!)); document.querySelector('[aria-label="Whose phones ring"]')?.scrollIntoView({ block: 'start' }) }
  return <>
    {proposal && <Suggestion setup={setup} proposal={proposal} version={version} run={run} zone={zone} use={use} />}
    <div className="two-col settings">
      <div className="call-steps">
        <YourNumber setup={setup} steps={steps} version={version} run={run} changed={forget} />
        <Ringing setup={setup} draft={draft} setDraft={setDraft} version={version} run={run} zone={zone} changed={filled !== from} saved={() => setSavedAt(version + 1)} newer={!follow && saved !== from ? load : undefined} />
        <AtTwilio setup={setup} steps={steps} check={check} checking={checking} checkedAt={checkedAt} zone={zone} />
        <TryIt setup={setup} zone={zone} />
      </div>
      <div>{setup.line && <TakenThisWeek taken={setup.taken} takenOpen={setup.takenOpen} zone={zone} focus={focus === 'taken'} />}<TwilioCharges /><BlockedNumbers setup={setup} run={run} zone={zone} /><TurnOff setup={setup} version={version} run={run} /></div>
    </div>
  </>
}

/** On Team and settings, beside the other connections: where the call settings are. */
export function CallsLink({ s }: { s: Glove }) {
  const b = s.business[0]
  if (!b || !can(s.actor, 'voice.configure')) return null
  return <section className="panel" aria-label="Calls"><h2>Calls</h2>
    <p>{b.voice?.enabled ? 'You turned ringing on. The Calls page shows whether your phones ring now and whether anything is missing.' : 'Put your business number on Glove: your own phones ring, and calls nobody takes wait on Today.'}</p>
    <div className="actions"><a className="button" href="#calls">{b.voice?.enabled ? 'Change call settings' : 'Set up calls'}</a></div>
  </section>
}
