import type { Glove } from './api'
import { Field, money } from './controls'

// Price lines for quotes and invoices. Amounts are entered and sent as exact
// decimal text; the server prices each line and the GST total.
export type LineDraft = { description: string; quantity: string; unitPrice: string; tax: string; serviceId: string; followPriceBook?: boolean }
export const blankLine = (): LineDraft => ({ description: '', quantity: '1', unitPrice: '', tax: 'TAXABLE', serviceId: '' })

export function LinesEditor({ s, lines, setLines, template = false }: { s: Glove; lines: LineDraft[]; setLines: (l: LineDraft[]) => void; template?: boolean }) {
  const update = (i: number, change: Partial<LineDraft>) => setLines(lines.map((l, j) => j === i ? { ...l, ...change } : l))
  const pick = (i: number, id: string) => {
    const service = s.services.find(x => x.id === id)
    if (service) {
      update(i, { serviceId: id, description: service.name, unitPrice: service.unitPrice, tax: service.tax, ...(template ? { followPriceBook: true } : {}) })
    } else if (template && lines[i].followPriceBook) {
      const previous = s.services.find(x => x.id === lines[i].serviceId)
      update(i, { serviceId: '', followPriceBook: false, description: lines[i].description || previous?.name || '', unitPrice: previous?.unitPrice ?? '', tax: previous?.tax ?? blankLine().tax })
    } else {
      update(i, { serviceId: '' })
    }
  }
  return <fieldset className={template ? 'lines template-lines' : 'lines'}><legend>Price lines (before tax)</legend>
    {lines.map((l, i) => {
      const service = template ? s.services.find(x => x.id === l.serviceId) : undefined
      const follow = template && l.followPriceBook
      return <div className="line" key={i}>
      <Field label="From the price book">{p => <select {...p} value={l.serviceId} onChange={e => pick(i, e.target.value)}>
        <option value="">Custom line</option>
        {template && l.serviceId && !service && <option value={l.serviceId}>Unavailable price-book item</option>}
        {s.services.filter(x => !x.archived || x === service).map(x => <option key={x.id} value={x.id}>{x.code} · {x.name}{x.archived ? ' (archived)' : ''}</option>)}
      </select>}</Field>
      <Field label="Description">{p => <input {...p} value={l.description} onChange={e => update(i, { description: e.target.value })} placeholder={service?.name} required={!template || !l.serviceId} />}</Field>
      <Field label="Quantity">{p => <input {...p} inputMode="decimal" value={l.quantity} onChange={e => update(i, { quantity: e.target.value })} required />}</Field>
      {template && l.serviceId && <Field label="Price source" hint={follow && service ? `Current unit price: ${money(service.unitPrice)}` : undefined}>{p => <select {...p} value={follow ? 'book' : 'fixed'} onChange={e => {
        const followPriceBook = e.target.value === 'book'
        update(i, followPriceBook ? { followPriceBook } : { followPriceBook, unitPrice: service?.unitPrice ?? l.unitPrice, tax: service?.tax ?? l.tax })
      }}><option value="book">Follow the price book</option><option value="fixed">Fixed price</option></select>}</Field>}
      {!follow && <>
        <Field label="Unit price">{p => <input {...p} inputMode="decimal" value={l.unitPrice} onChange={e => update(i, { unitPrice: e.target.value })} required />}</Field>
        <Field label="Tax">{p => <select {...p} value={s.business[0]?.currency === 'AUD' ? (l.tax === 'FREE' ? 'FREE' : 'GST') : (l.tax === 'GST' ? 'TAXABLE' : l.tax)} onChange={e => update(i, { tax: e.target.value })}>{s.business[0]?.currency === 'AUD' ? <option value="GST">GST (10%)</option> : <option value="TAXABLE">Taxable (site jurisdiction)</option>}<option value="FREE">Tax-exempt</option></select>}</Field>
      </>}
      {lines.length > 1 && <button type="button" className="remove" onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove line</button>}
      </div>
    })}
    {(!template || lines.length < 100) && <button type="button" onClick={() => setLines([...lines, blankLine()])}>Add line</button>}
  </fieldset>
}

export const payloadLines = (lines: LineDraft[]) => lines.map(l => ({ ...l, serviceId: l.serviceId || undefined }))
