import { defaultTaxCode, gstRate } from '../glove/currency'
import { byId, type Glove } from './api'
import { Field, useMoney } from './controls'

// Price lines for quotes and invoices. Amounts are entered and sent as exact
// decimal text; the server prices each line and the GST total.
export type LineDraft = { description: string; quantity: string; unitPrice: string; tax: string; serviceId: string; followPriceBook?: boolean }
export const blankLine = (currency?: string): LineDraft => ({ description: '', quantity: '1', unitPrice: '', tax: defaultTaxCode(currency), serviceId: '' })

export function LinesEditor({ s, lines, setLines, template = false }: { s: Glove; lines: LineDraft[]; setLines: (l: LineDraft[]) => void; template?: boolean }) {
  const money = useMoney()
  const rate = gstRate(s.business[0]?.currency)
  const activeServices = s.services.filter(service => !service.archived)
  const update = (i: number, change: Partial<LineDraft>) => setLines(lines.map((l, j) => j === i ? { ...l, ...change } : l))
  return <fieldset className={template ? 'lines template-lines' : 'lines'}><legend>Price lines (before tax)</legend>
    {lines.map((l, i) => {
      const service = template ? byId(s.services, l.serviceId) : undefined
      const follow = template && l.followPriceBook
      const pick = (id: string) => {
        const next = byId(activeServices, id)
        if (next) {
          update(i, { serviceId: id, description: next.name, unitPrice: next.unitPrice, tax: next.tax, ...(template ? { followPriceBook: true } : {}) })
        } else if (template) {
          update(i, {
            serviceId: '', followPriceBook: false, description: l.description || service?.name || '',
            unitPrice: follow ? service?.unitPrice ?? '' : l.unitPrice,
            tax: follow ? service?.tax ?? l.tax : l.tax,
          })
        } else {
          update(i, { serviceId: '' })
        }
      }
      return <div className="line" key={i}>
        <Field label="From the price book">{p => <select {...p} value={l.serviceId} onChange={e => pick(e.target.value)}>
          <option value="">Custom line</option>
          {service?.archived && <option value={service.id}>{service.code} · {service.name} (archived)</option>}
          {template && l.serviceId && !service && <option value={l.serviceId}>Unavailable price-book item</option>}
          {activeServices.map(x => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}
        </select>}</Field>
        <Field label="Description">{p => <input {...p} value={l.description} onChange={e => update(i, { description: e.target.value })} placeholder={service?.name} required={!template || !l.serviceId} />}</Field>
        <Field label="Quantity">{p => <input {...p} inputMode="decimal" value={l.quantity} onChange={e => update(i, { quantity: e.target.value })} required />}</Field>
        {template && l.serviceId && <Field label="Price source" hint={follow && service ? `Current unit price: ${money(service.unitPrice)}` : undefined}>{p => <select {...p} value={follow ? 'book' : 'fixed'} onChange={e => {
          const followPriceBook = e.target.value === 'book'
          update(i, followPriceBook ? { followPriceBook } : { followPriceBook, unitPrice: service?.unitPrice ?? l.unitPrice, tax: service?.tax ?? l.tax })
        }}>
          <option value="book">Follow the price book</option><option value="fixed">Fixed price</option>
        </select>}</Field>}
        {!follow && <>
          <Field label="Unit price">{p => <input {...p} inputMode="decimal" value={l.unitPrice} onChange={e => update(i, { unitPrice: e.target.value })} required />}</Field>
          <Field label="Tax">{p => <select {...p} value={rate ? (l.tax === 'FREE' ? 'FREE' : 'GST') : (l.tax === 'GST' ? 'TAXABLE' : l.tax)} onChange={e => update(i, { tax: e.target.value })}>{rate ? <option value="GST">GST ({rate}%)</option> : <option value="TAXABLE">Taxable (site jurisdiction)</option>}<option value="FREE">Tax-exempt</option></select>}</Field>
        </>}
        {lines.length > 1 && <button type="button" className="remove" onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove line</button>}
      </div>
    })}
    {(!template || lines.length < 100) && <button type="button" onClick={() => setLines([...lines, blankLine(s.business[0]?.currency)])}>Add line</button>}
  </fieldset>
}

export const payloadLines = (lines: LineDraft[]) => lines.map(l => ({ ...l, serviceId: l.serviceId || undefined }))
