import { useState } from 'react'
import { taxNumberLabel, taxNumberProblem } from '../glove/tax-number'
import { Field } from './controls'

/** The business's own tax number. One whose check digit fails is said at once; the owner may keep it on purpose. */
export function TaxNumber({ currency, value, saved, keep, onChange, onKeep }: { currency: string; value: string; saved: string; keep: boolean; onChange: (value: string) => void; onKeep: (keep: boolean) => void }) {
  const [typing, setTyping] = useState(false)
  const problem = typing ? null : taxNumberProblem(currency, value), changed = value.trim() !== saved
  return <div>
    <Field label={taxNumberLabel(currency)} error={changed && problem && !keep ? problem : undefined} hint={problem ?? undefined}>{p => <input {...p} value={value} maxLength={20} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} onChange={e => { onChange(e.target.value); onKeep(false) }} />}</Field>
    {changed && problem && <label className="check-line"><input type="checkbox" checked={keep} onChange={e => onKeep(e.target.checked)} /> Keep this number as entered</label>}
  </div>
}
