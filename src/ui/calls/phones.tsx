import type { Failure } from '../api'
import { Field } from '../controls'
import { Glyph } from '../glyphs'
import { IconButton } from '../icon-button'
import { fieldError, type Draft } from './setup'

const most = 6
type Props = { draft: Draft; change: (next: Partial<Draft>) => void; error: Failure | null }

/** 2. Whose phones ring, in which order, and the question that keeps a voicemail from taking the call. */
export function WhosePhones({ draft, change, error }: Props) {
  const { phones } = draft
  const move = (from: number, to: number) => { const next = [...phones]; next.splice(to, 0, ...next.splice(from, 1)); change({ phones: next }) }
  return <section className="panel call-step" aria-label="Whose phones ring"><h2>Whose phones ring</h2>
    {phones.map((phone, i) => <div className="phone-row" key={i}>
      <Field label={`Phone ${i + 1}`} error={fieldError(error, `phone ${i + 1}`)}>{p => <input {...p} type="tel" value={phone} onChange={e => change({ phones: phones.map((x, j) => j === i ? e.target.value : x) })} placeholder="+1 312 555 0201" autoComplete="off" required />}</Field>
      {phones.length > 1 && <div className="phone-tools">
        <IconButton type="button" className="icon-button" tooltip={`Move phone ${i + 1} up`} aria-label={`Move phone ${i + 1} up`} disabled={i === 0} onClick={() => move(i, i - 1)}><Glyph name="chevronUp" /></IconButton>
        <IconButton type="button" className="icon-button" tooltip={`Move phone ${i + 1} down`} aria-label={`Move phone ${i + 1} down`} disabled={i === phones.length - 1} onClick={() => move(i, i + 1)}><Glyph name="chevronDown" /></IconButton>
        <IconButton type="button" className="icon-button" tooltip={`Remove phone ${i + 1}`} aria-label={`Remove phone ${i + 1}`} onClick={() => change({ phones: phones.filter((_, j) => j !== i) })}><Glyph name="close" /></IconButton>
      </div>}
    </div>)}
    {fieldError(error, 'phones') && <p className="field-error" role="alert" tabIndex={-1}>{fieldError(error, 'phones')}</p>}
    {phones.length < most && <div className="actions"><button type="button" onClick={() => change({ phones: [...phones, ''] })}><Glyph name="plus" />Add a phone</button></div>}
    <fieldset className="choices"><legend>How they ring</legend>
      <label className="check-line"><input type="radio" name="call-mode" checked={draft.mode === 'order'} onChange={() => change({ mode: 'order' })} /> <span>One after another<small>20 seconds each, from the top</small></span></label>
      <label className="check-line"><input type="radio" name="call-mode" checked={draft.mode === 'together'} onChange={() => change({ mode: 'together' })} /> <span>All together<small>{draft.screen ? '30 seconds, first to press 1 has the call. If somebody picks up and nobody presses 1, they then ring one after another.' : '30 seconds, first to pick up has the call'}</small></span></label>
    </fieldset>
    <label className="check-line"><input type="checkbox" checked={draft.screen} onChange={e => change({ screen: e.target.checked })} /> <span>Whoever picks up presses 1 to take the call<small>Leave this on. Without it, a mobile’s own voicemail can pick up and the caller never reaches you.</small></span></label>
    <p className="muted">The phones that ring show your business number, not the caller’s.</p>
  </section>
}
