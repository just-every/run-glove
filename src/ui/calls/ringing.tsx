import { useEffect, useRef, useState } from 'react'
import type { Run } from '../api'
import { Field, Problem, useAction } from '../controls'
import { WhenTheyRing } from './hours'
import { WhosePhones } from './phones'
import { approvalWords, fieldError, mistake, payloadOf, type CallSetup, type Draft } from './setup'

/** 2 to 4, saved together: the phones, the hours and the limits, with the owner's explicit yes. */
export function Ringing({ setup, draft, setDraft, version, run, zone }: { setup: CallSetup; draft: Draft; setDraft: (next: Draft) => void; version: number; run: Run; zone: string }) {
  const { line, voice, bounds } = setup
  // The yes counts for exactly what it named: any later change asks again.
  const [approved, setApproved] = useState('')
  const form = useRef<HTMLFormElement>(null)
  const { error, setError, act } = useAction()
  useEffect(() => { if (error) form.current?.querySelector<HTMLElement>('[aria-invalid="true"], .field-error')?.focus() }, [error])
  const change = (next: Partial<Draft>) => { setError(null); setDraft({ ...draft, ...next }) }
  const asked = JSON.stringify(draft), named = draft.phones.every(phone => phone.trim()) && (!draft.hours.length || draft.outside !== 'onCall' || !!draft.onCall.trim())
  const save = () => {
    const wrong = mistake(draft, line!.number)
    return wrong ? setError(wrong) : void act(run('voice.configure', { version, enabled: true, approved: true, ...payloadOf(draft) }), () => setApproved(''))
  }
  const limit = (key: keyof Draft['limits'], label: string, hint: string) => <Field label={label} hint={hint} error={fieldError(error, key)}>{p => <input {...p} type="number" min={bounds[key][0]} max={bounds[key][1]} value={draft.limits[key]} onChange={e => change({ limits: { ...draft.limits, [key]: e.target.value } })} required />}</Field>
  return <form ref={form} aria-label="How calls ring" onSubmit={e => { e.preventDefault(); save() }}>
    <WhosePhones draft={draft} change={change} error={error} />
    <WhenTheyRing draft={draft} change={change} error={error} zone={zone} />
    <section className="panel call-step" aria-label="Limits"><h2>Limits</h2>
      <p>Twilio charges by the minute, so these stop a flood of calls from running up your bill. They suit most firms as they are.</p>
      <div className="form-grid three-up">
        {limit('atOnce', 'Calls at once', `${bounds.atOnce[0]} to ${bounds.atOnce[1]}`)}
        {limit('minutes', 'Minutes per call', `${bounds.minutes[0]} to ${bounds.minutes[1]}. The call then ends.`)}
        {limit('perDay', 'Calls in 24 hours', `${bounds.perDay[0]} to ${bounds.perDay[1]}`)}
      </div>
      <p className="muted">Callers over a limit hear a busy tone and wait under Missed calls.</p>
    </section>
    <section className="panel call-save" aria-label="Save">
      {!line?.connected ? <p>Connect your number above first. Then you can save.</p> : !named ? <p>Fill in every phone above. Then you can save.</p>
        : <label className="check-line"><input type="checkbox" checked={approved === asked} onChange={e => setApproved(e.target.checked ? asked : '')} required /> <span>{approvalWords(draft, line.number)}</span></label>}
      {!error?.details?.field && <Problem error={error} />}
      <div className="actions"><button type="submit" className="primary" disabled={!line?.connected || !named || approved !== asked}>{voice?.enabled ? 'Save changes' : 'Save and start ringing'}</button></div>
    </section>
  </form>
}
