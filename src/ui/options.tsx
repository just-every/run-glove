import { TaxTotalRows } from './tax-totals'
import { useState } from 'react'
import type { Glove, Rec, Run } from './api'
import { Field, Problem, useMoney, useAction } from './controls'
import { shownTotal, shownUnit, subtotalLabel, unitLabel } from '../glove/currency'
import { LinesEditor, blankLine, enteredPrice, lineDraft, payloadLines, pricePayload, type LineDraft } from './lines'
import { DiscountFields, DiscountRows, discountDraft, discountPayload, noDiscount, type DiscountDraft } from './discount'

// Good, better and best options and add-ons (QUOTE-001): the editor for a
// draft or revision, the read-only view, the choice the customer made, and
// saving a revision's options as a reusable template.

export type Block = { name: string; lines: LineDraft[]; discount?: DiscountDraft }
export const blocksOf = (rev: Rec | null, currency?: string): { options: Block[]; addOns: Block[] } => rev
  ? { options: (rev.options ?? [{ name: '', lines: rev.lines }]).map((o: Rec) => ({ name: o.name, lines: o.lines.map(lineDraft), discount: discountDraft(o.discount) })), addOns: (rev.addOns ?? []).map((a: Rec) => ({ name: a.name, lines: a.lines.map(lineDraft) })) }
  : { options: [{ name: '', lines: [blankLine(currency)] }], addOns: [] }

/** A one-option quote without add-ons keeps the plain `lines` payload. */
export const optionsPayload = (options: Block[], addOns: Block[]) => options.length === 1 && !addOns.length
  ? { lines: payloadLines(options[0].lines), discount: discountPayload(options[0].discount) }
  : { options: options.map(o => ({ name: o.name, lines: payloadLines(o.lines), discount: discountPayload(o.discount) })), addOns: addOns.map(a => ({ name: a.name, lines: payloadLines(a.lines) })) }

export function OptionsEditor({ s, options, setOptions, addOns, setAddOns, template = false }: { s: Glove; options: Block[]; setOptions: (b: Block[]) => void; addOns: Block[]; setAddOns: (b: Block[]) => void; template?: boolean }) {
  const set = (list: Block[], put: (b: Block[]) => void, i: number, change: Partial<Block>) => put(list.map((b, j) => j === i ? { ...b, ...change } : b))
  const many = template || options.length > 1 || addOns.length > 0
  return <div className="options-editor">
    {options.map((o, i) => many ? <fieldset key={`o${i}`} className="option"><legend>Option {i + 1}</legend>
      <Field label="Option name">{p => <input {...p} value={o.name} onChange={e => set(options, setOptions, i, { name: e.target.value })} placeholder={['Good', 'Better', 'Best', 'Premium', 'Ultimate'][i]} />}</Field>
      <LinesEditor s={s} lines={o.lines} setLines={l => set(options, setOptions, i, { lines: l })} template={template} />
      {!template && <DiscountFields currency={s.business[0]?.currency} value={o.discount ?? noDiscount} onChange={d => set(options, setOptions, i, { discount: d })} />}
      {options.length > 1 && <button type="button" className="quiet" onClick={() => setOptions(options.filter((_, j) => j !== i))}>Remove option</button>}
    </fieldset> : <div key={`o${i}`}><LinesEditor s={s} lines={o.lines} setLines={l => set(options, setOptions, i, { lines: l })} /><DiscountFields currency={s.business[0]?.currency} value={o.discount ?? noDiscount} onChange={d => set(options, setOptions, i, { discount: d })} /></div>)}
    {addOns.map((a, i) => <fieldset key={`a${i}`} className="option"><legend>Add-on {i + 1}</legend>
      <Field label="Add-on name">{p => <input {...p} value={a.name} onChange={e => set(addOns, setAddOns, i, { name: e.target.value })} required />}</Field>
      <LinesEditor s={s} lines={a.lines} setLines={l => set(addOns, setAddOns, i, { lines: l })} template={template} />
      <button type="button" className="quiet" onClick={() => setAddOns(addOns.filter((_, j) => j !== i))}>Remove add-on</button>
    </fieldset>)}
    <div className="actions">
      {options.length < 5 && <button type="button" onClick={() => setOptions([...options, { name: '', lines: [blankLine(s.business[0]?.currency)] }])}>Add an option</button>}
      {addOns.length < 10 && <button type="button" onClick={() => setAddOns([...addOns, { name: '', lines: [blankLine(s.business[0]?.currency)] }])}>Add an add-on</button>}
    </div>
  </div>
}

function LinesTable({ block }: { block: Rec }) {
  const money = useMoney(block.totals.currency)
  return <table className="table"><thead><tr><th>Item</th><th>Qty</th><th>{unitLabel(block.lines)}</th><th>Line</th></tr></thead><tbody>{block.lines.map((l: Rec, i: number) => <tr key={i}><td>{l.description}</td><td data-label="Qty">{l.quantity}</td><td data-label={unitLabel(block.lines)}>{shownUnit(l, money)}</td><td>{shownTotal(l, money)}</td></tr>)}</tbody>
    <tfoot><tr><td colSpan={3}>{subtotalLabel(block.lines)}</td><td>{money(block.totals.subtotal)}</td></tr><DiscountRows totals={block.totals} lines={block.lines} /><TaxTotalRows totals={block.totals} /><tr><td colSpan={3}><strong>Total incl. tax</strong></td><td><strong>{money(block.totals.total)}</strong></td></tr></tfoot></table>
}

/** A revision's options and add-ons; a one-option quote reads as one price table. */
export function OptionsView({ rev }: { rev: Rec }) {
  const money = useMoney()
  const options = rev.options ?? [{ id: 'option-1', name: '', lines: rev.lines, totals: rev.totals }], addOns = rev.addOns ?? []
  if (options.length === 1 && !addOns.length) return <LinesTable block={options[0]} />
  return <>{options.map((o: Rec) => <section key={o.id} className="option-view" aria-label={o.name}><h4>{o.name}</h4><LinesTable block={o} /></section>)}
    {addOns.length > 0 && <h4>Optional add-ons</h4>}{addOns.map((a: Rec) => <p key={a.id}>{a.name}: {money(a.totals.subtotal)} before tax ({money(a.totals.total)} incl. tax)</p>)}</>
}

export type Choice = { optionId: string; addOnIds: string[] }
/** Which option and add-ons the customer chose, recorded with their answer. */
export function ChoiceFields({ rev, choice, setChoice }: { rev: Rec; choice: Choice; setChoice: (c: Choice) => void }) {
  const money = useMoney()
  const options = rev.options ?? [], addOns = rev.addOns ?? []
  if (options.length <= 1 && !addOns.length) return null
  return <fieldset className="choice"><legend>What the customer chose</legend>
    {options.map((o: Rec) => <label key={o.id} className="check-line"><input type="radio" name={`choice-${rev.n}`} checked={choice.optionId === o.id} onChange={() => setChoice({ ...choice, optionId: o.id })} /> {o.name} · {money(o.totals.total)}</label>)}
    {addOns.map((a: Rec) => <label key={a.id} className="check-line"><input type="checkbox" checked={choice.addOnIds.includes(a.id)} onChange={e => setChoice({ ...choice, addOnIds: e.target.checked ? [...choice.addOnIds, a.id] : choice.addOnIds.filter(x => x !== a.id) })} /> Add-on: {a.name}</label>)}
  </fieldset>
}

/** Save a revision's options and add-ons as a template: price-book lines follow the price book, custom lines keep their price. */
export function SaveTemplate({ quote, rev, run }: { quote: Rec; rev: Rec; run: Run }) {
  const [name, setName] = useState(quote.title)
  const { error, act } = useAction()
  const lines = (list: Rec[]) => list.map(l => l.serviceId ? { serviceId: l.serviceId, description: l.description, quantity: l.quantity } : { description: l.description, quantity: l.quantity, ...pricePayload(enteredPrice(l)), tax: l.tax })
  const options = rev.options ?? [{ name: '', lines: rev.lines }]
  return <form className="inline-form" onSubmit={e => { e.preventDefault(); void act(run('template.save', { name, options: options.map((o: Rec) => ({ name: o.name, lines: lines(o.lines) })), addOns: (rev.addOns ?? []).map((a: Rec) => ({ name: a.name, lines: lines(a.lines) })), notes: rev.notes, terms: rev.terms })) }}>
    <Field label="Template name">{p => <input {...p} value={name} onChange={e => setName(e.target.value)} required />}</Field>
    <button type="submit">Save as template</button>
    <Problem error={error} />
  </form>
}
