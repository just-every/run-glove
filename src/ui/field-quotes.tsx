import { useEffect, useState } from 'react'
import { send, type Failure, type Rec } from './api'
import { Field, Problem, useMoney } from './controls'
import { shownUnit } from '../glove/currency'
import { pricePayload } from './lines'

type Catalog = {
  policy: { minPercent: number; maxPercent: number }
  services: { id: string; code: string; name: string; unitPrice: string; unitPriceWithTax?: string }[]
  quotes: { id: string; number: string; title: string; status: string }[]
}
type Line = { id: string; serviceId: string; quantity: string; unitPrice: string }
type Option = { id: string; name: string; lines: Line[] }
type Receipt = { number: string; outsideRange: boolean }

const newLine = (): Line => ({ id: crypto.randomUUID(), serviceId: '', quantity: '1', unitPrice: '' })
const newOption = (): Option => ({ id: crypto.randomUUID(), name: '', lines: [newLine()] })

export function fieldQuoteJob(job: Rec | undefined): job is Rec {
  return !!job && !job.erasedAt && (job.status === 'open' || job.status === 'assessed')
}

export function PhoneFieldQuotes({ visitId, assessment, online }: { visitId: string; assessment: boolean; online: boolean }) {
  const [open, setOpen] = useState(false)
  if (!open && !online) return null
  return <section className="card" aria-labelledby="field-quote-title">
    <h2 className="section-title" id="field-quote-title">Field quotes</h2>
    {open ? <FieldQuoteComposer visitId={visitId} assessment={assessment} online={online} close={() => setOpen(false)} /> :
      <button onClick={() => setOpen(true)}>Open field quote composer</button>}
  </section>
}

function FieldQuoteComposer({ visitId, assessment, online, close }: { visitId: string; assessment: boolean; online: boolean; close: () => void }) {
  const money = useMoney()
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [error, setError] = useState<Failure | null>(null)
  const [title, setTitle] = useState('')
  const [notes, setNotes] = useState('')
  const [changeOrder, setChangeOrder] = useState(false)
  const [options, setOptions] = useState(() => [newOption()])
  const [saving, setSaving] = useState(false)
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<Receipt | null>(null)

  useEffect(() => {
    if (!online) {
      setCatalog(null)
      return
    }
    const request = new AbortController()
    setError(current => current?.code === 'UNCONFIRMED' ? current : null)
    async function load() {
      try {
        const response = await fetch(`/api/glove/field-quotes?visitId=${encodeURIComponent(visitId)}`, { credentials: 'same-origin', cache: 'no-store', signal: request.signal })
        const body = await response.json()
        if (request.signal.aborted) return
        if (response.ok) setCatalog(body as Catalog)
        else setError((body as { error?: Failure }).error ?? { code: 'FIELD_QUOTE', message: 'Field pricing could not load.' })
      } catch {
        if (!request.signal.aborted) setError({ code: 'OFFLINE', message: 'Field pricing requires a connection. Close the composer and try again.' })
      }
    }
    void load()
    return () => request.abort()
  }, [online, visitId])

  function updateOption(id: string, update: (option: Option) => Option) {
    setOptions(current => current.map(option => option.id === id ? update(option) : option))
  }

  function updateLine(optionId: string, lineId: string, fields: Partial<Omit<Line, 'id'>>) {
    updateOption(optionId, option => ({ ...option, lines: option.lines.map(line => line.id === lineId ? { ...line, ...fields } : line) }))
  }

  // A changed price is entered the way the price book enters it.
  const withTax = (serviceId: string) => !!catalog?.services.find(item => item.id === serviceId)?.unitPriceWithTax

  async function submit() {
    if (!online || !catalog || saving) return
    const commandId = unconfirmed ?? crypto.randomUUID()
    setSaving(true)
    setError(null)
    try {
      // Keep this online command in memory so prices never enter the day or outbox.
      const { status, body } = await send(commandId, 'fieldQuote.draft', {
        visitId, title, notes, changeOrder: !assessment && changeOrder,
        options: options.map(option => ({ name: option.name, lines: option.lines.map(({ serviceId, quantity, unitPrice }) => ({ serviceId, quantity, ...(unitPrice ? pricePayload({ unitPrice, withTax: withTax(serviceId) }) : {}) })) })),
      })
      if (status >= 500 || body.error?.code === 'UNCONFIRMED') throw new Error('Unconfirmed draft')
      setUnconfirmed(null)
      if (body.ok) setReceipt(body.result)
      else {
        if ([401, 403, 404].includes(status)) {
          setCatalog(null)
          setOptions([newOption()])
        }
        setError(body.error ?? { code: 'FIELD_QUOTE', message: 'The draft could not be submitted.' })
      }
    } catch {
      setUnconfirmed(commandId)
      setError({ code: 'UNCONFIRMED', message: 'The desk has not confirmed the draft. Retry to recover the result.' })
    } finally {
      setSaving(false)
    }
  }

  return <>
    {!online && <p role="status">Field pricing requires a connection.</p>}
    {online && !catalog && !error && !receipt && <p role="status">Checking field pricing…</p>}
    {online && <Problem error={error} />}
    {receipt && <p role="status">{receipt.number} submitted for desk approval.{receipt.outsideRange && ' A unit price is outside the allowed range.'}</p>}
    {online && catalog && !receipt && <>
      {catalog.quotes.length > 0 && <><h3>Your quotes for this visit</h3><ul>{catalog.quotes.map(quote => <li key={quote.id}>{quote.number} · {quote.title} · {quote.status}</li>)}</ul></>}
      {catalog.services.length === 0 ? <p>No active price-book items are available.</p> : <form autoComplete="off" onSubmit={e => { e.preventDefault(); void submit() }}>
        <fieldset className="field-grid" disabled={saving || !!unconfirmed}>
          <Field label="Title">{p => <input {...p} required maxLength={200} value={title} onChange={e => setTitle(e.target.value)} />}</Field>
          {!assessment && <Field label="Draft type">{p => <select {...p} value={changeOrder ? 'changeOrder' : 'quote'} onChange={e => setChangeOrder(e.target.value === 'changeOrder')}><option value="quote">New quote</option><option value="changeOrder">Change order</option></select>}</Field>}
          <Field label="Notes (optional)">{p => <textarea {...p} maxLength={4000} value={notes} onChange={e => setNotes(e.target.value)} />}</Field>
        </fieldset>
        <p className="muted">The desk approves every draft. Unit prices outside {catalog.policy.minPercent}%–{catalog.policy.maxPercent}% of book price are flagged.</p>
        {options.map((option, index) => <fieldset key={option.id} className="field-quote-option" disabled={saving || !!unconfirmed}>
          <legend>Option {index + 1}</legend>
          <Field label="Option name (optional)">{p => <input {...p} maxLength={100} value={option.name} onChange={e => {
            const name = e.target.value
            updateOption(option.id, current => ({ ...current, name }))
          }} />}</Field>
          {option.lines.map((line, lineIndex) => <div key={line.id} className="field-quote-line" role="group" aria-label={`Line ${lineIndex + 1}`}>
            <Field label="Price-book item">{p => <select {...p} required value={line.serviceId} onChange={e => updateLine(option.id, line.id, { serviceId: e.target.value, unitPrice: '' })}>
              <option value="">Choose an item</option>{catalog.services.map(item => <option key={item.id} value={item.id}>{item.name} ({item.code}) · {shownUnit(item, money)}</option>)}
            </select>}</Field>
            <div className="field-grid">
              <Field label="Quantity">{p => <input {...p} inputMode="decimal" required value={line.quantity} onChange={e => updateLine(option.id, line.id, { quantity: e.target.value })} />}</Field>
              <Field label="Unit price (optional)" hint={withTax(line.serviceId) ? 'Including GST. Leave blank to use the book price.' : 'Leave blank to use the book price.'}>{p => <input {...p} inputMode="decimal" value={line.unitPrice} onChange={e => updateLine(option.id, line.id, { unitPrice: e.target.value })} />}</Field>
            </div>
            {option.lines.length > 1 && <button type="button" onClick={() => updateOption(option.id, current => ({ ...current, lines: current.lines.filter(item => item.id !== line.id) }))}>Remove line</button>}
          </div>)}
          <div className="actions">
            {option.lines.length < 100 && <button type="button" onClick={() => updateOption(option.id, current => ({ ...current, lines: [...current.lines, newLine()] }))}>Add line</button>}
            {options.length > 1 && <button type="button" onClick={() => setOptions(current => current.filter(item => item.id !== option.id))}>Remove option</button>}
          </div>
        </fieldset>)}
        <div className="actions">
          {options.length < 5 && <button type="button" disabled={saving || !!unconfirmed} onClick={() => setOptions(current => [...current, newOption()])}>Add option</button>}
          <button className="primary" type="submit" disabled={saving}>{saving ? 'Submitting draft…' : unconfirmed ? 'Retry submission' : 'Submit draft for desk approval'}</button>
        </div>
      </form>}
    </>}
    <button className="back" disabled={saving} onClick={close}>Close field quote composer</button>
  </>
}
