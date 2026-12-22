import { useState } from 'react'
import { byId, type Glove, type Rec, type Run } from './api'
import { Field, Problem, useAction } from './controls'
import { blankLine, enteredPrice, pricePayload } from './lines'
import { OptionsEditor, type Block } from './options'

const draftBlocks = (blocks: Rec[]): Block[] => blocks.map(block => ({
  name: block.name ?? '',
  lines: block.lines.map((line: Rec) => ({
    serviceId: line.serviceId ?? '',
    description: line.description ?? '',
    quantity: line.quantity,
    followPriceBook: !!line.serviceId && line.unitPrice === undefined,
    ...enteredPrice(line),
    tax: line.tax ?? 'TAXABLE',
  })),
}))

const templateBlocks = (blocks: Block[]) => blocks.map(({ name, lines }) => ({
  name,
  lines: lines.map(({ serviceId, description, quantity, followPriceBook, unitPrice, withTax, tax }) => ({
    serviceId: serviceId || undefined,
    description,
    quantity,
    ...(serviceId && followPriceBook ? {} : { ...pricePayload({ unitPrice, withTax, tax }), tax }),
  })),
}))

export function QuoteTemplates({ s, run }: { s: Glove; run: Run }) {
  const [selection, setSelection] = useState<Rec | 'new' | null>(null)
  const template = selection === 'new' ? null : selection
  return <section className="details" aria-label="Quote templates">
    <h3>Quote templates</h3>
    <div className="inline-form">
      {s.templates.length > 0 && <Field label="Edit a quote template">{p => <select {...p} value={template?.id ?? ''} onChange={e => setSelection(byId(s.templates, e.target.value) ?? null)}>
        <option value="">Choose a template</option>
        {s.templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>}</Field>}
      <button type="button" onClick={() => setSelection('new')}>New quote template</button>
    </div>
    {selection && <TemplateForm key={template ? `${template.id}:${template.version}` : 'new'} s={s} run={run} template={template} saved={setSelection} cancel={() => setSelection(null)} />}
  </section>
}

function TemplateForm({ s, run, template, saved, cancel }: { s: Glove; run: Run; template: Rec | null; saved: (t: Rec) => void; cancel: () => void }) {
  const [name, setName] = useState(template?.name ?? '')
  const [options, setOptions] = useState<Block[]>(() => template ? draftBlocks(template.options) : [{ name: '', lines: [blankLine(s.business[0]?.currency)] }])
  const [addOns, setAddOns] = useState<Block[]>(() => draftBlocks(template?.addOns ?? []))
  const [notes, setNotes] = useState(template?.notes ?? '')
  const [terms, setTerms] = useState(template?.terms ?? '')
  const { error, act } = useAction()
  return <form aria-label={template ? 'Edit quote template' : 'Create quote template'} onSubmit={e => {
    e.preventDefault()
    void act(run('template.save', {
      ...(template ? { id: template.id, version: template.version } : {}),
      name, options: templateBlocks(options), addOns: templateBlocks(addOns), notes, terms,
    }), saved)
  }}>
    <Field label="Template name">{p => <input {...p} value={name} onChange={e => setName(e.target.value)} maxLength={200} required />}</Field>
    <OptionsEditor s={s} options={options} setOptions={setOptions} addOns={addOns} setAddOns={setAddOns} template />
    <Field label="Notes">{p => <textarea {...p} value={notes} onChange={e => setNotes(e.target.value)} maxLength={4000} />}</Field>
    <Field label="Terms">{p => <textarea {...p} value={terms} onChange={e => setTerms(e.target.value)} maxLength={4000} />}</Field>
    <Problem error={error} />
    <div className="actions"><button type="submit" className="primary">Save quote template</button><button type="button" onClick={cancel}>Close editor</button></div>
  </form>
}
