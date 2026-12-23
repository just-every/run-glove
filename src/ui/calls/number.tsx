import { useState } from 'react'
import type { Run } from '../api'
import { Confirm } from '../confirm'
import { Badge, Field, Problem, useAction } from '../controls'
import { shownNumber } from '../phone-number'
import { fieldError, type CallSetup, type Step } from './setup'

/** 1. The number customers call, and the Twilio account it lives in. */
export function YourNumber({ setup, steps, version, run, changed }: { setup: CallSetup; steps: Step[]; version: number; run: Run; changed: () => void }) {
  const { line, textsNumber } = setup, refused = steps.find(step => step.id === 'key')
  const [open, setOpen] = useState(false)
  const { error, act } = useAction()
  const own = line && !line.forTexts
  const disconnect = () => act(run('voice.connect', { version, provider: null }), changed)
  return <section className="panel call-step" aria-label="Your number"><h2>Your number</h2>
    {line ? <p className="call-line"><strong>{shownNumber(line.number)}</strong> <Badge tone={line.connected && !refused ? 'green' : 'red'}>{refused ? 'Key refused' : line.connected ? 'Connected' : 'Key missing'}</Badge></p>
      : <p>The number customers will call lives in your own Twilio account. Buy one there, or move yours to it later, and connect it here.</p>}
    {line?.forTexts && <p>This is the number you connected for customer texts. Calls can use it too: there is nothing to enter here.</p>}
    {own && textsNumber && textsNumber !== line.number && <p className="muted">Customer texts use {shownNumber(textsNumber)}.</p>}
    {line && !line.connected && <div className="problem" role="alert">{line.forTexts ? 'Enter its key again under Customer texts in Team and settings.' : 'Enter the Auth Token again. After Glove is restored from a backup, keys are always entered afresh.'} Until then no call rings.</div>}
    {refused && <div className="problem" role="alert">{refused.text} {refused.next}</div>}
    {own && line.connected && <p className="muted">Account SID {line.accountSid}. The Auth Token is stored and never shown again.</p>}
    {!line || open ? <ConnectNumber setup={setup} version={version} run={run} done={() => { setOpen(false); changed() }} cancel={line ? () => setOpen(false) : undefined} />
      : <div className="actions"><button type="button" onClick={() => setOpen(true)}>{line.forTexts ? 'Use a different number for calls' : 'Replace key'}</button>
        {own && <Confirm ask="Disconnect" danger yes="Disconnect the number" question={`Glove forgets the key and no longer takes calls to ${shownNumber(line.number)}. Your phones stop ringing for it.`} onYes={() => void disconnect()} />}</div>}
    <Problem error={error} />
  </section>
}

function ConnectNumber({ setup: { line, voice }, version, run, done, cancel }: { setup: CallSetup; version: number; run: Run; done: () => void; cancel?: () => void }) {
  const own = line && !line.forTexts ? line : null
  const [form, setForm] = useState({ accountSid: own?.accountSid ?? '', authToken: '', number: own ? shownNumber(own.number) : '' })
  const { error, act } = useAction()
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value })
  const shown = ['accountSid', 'authToken', 'number'].includes(error?.details?.field)
  return <form aria-label="Connect your number" onSubmit={e => { e.preventDefault(); void act(run('voice.connect', { version, provider: 'twilio', ...form }), done) }}>
    <p className="muted">Account SID and Auth Token are on the first page of the Twilio console.</p>
    <div className="form-grid two">
      <Field label="Account SID" hint="Starts with AC" error={fieldError(error, 'accountSid')}>{p => <input {...p} value={form.accountSid} onChange={set('accountSid')} autoComplete="off" spellCheck={false} required />}</Field>
      <Field label="Auth Token" hint="Kept in this Glove and never shown again" error={fieldError(error, 'authToken')}>{p => <input {...p} type="password" value={form.authToken} onChange={set('authToken')} autoComplete="new-password" required />}</Field>
      <Field label="Twilio number" hint="With + and country code, such as +1 312 555 0300" error={fieldError(error, 'number')}>{p => <input {...p} type="tel" value={form.number} onChange={set('number')} autoComplete="off" required />}</Field>
    </div>
    {voice?.enabled && <p><strong>Another number turns the ringing off</strong> until you save your phones again below. A new key for the same number changes nothing else.</p>}
    {!shown && <Problem error={error} />}
    <div className="actions"><button type="submit" className={cancel ? undefined : 'primary'}>{own ? 'Save key and number' : 'Connect the number'}</button>{cancel && <button type="button" className="quiet" onClick={cancel}>Cancel</button>}</div>
  </form>
}
