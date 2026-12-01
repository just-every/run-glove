import type { customerHubProjection } from '../glove/customer-hub'
import { formatMoney, type Currency } from '../glove/currency'

type Quote = ReturnType<typeof customerHubProjection>['quotes'][number]

export function DocumentLines({ lines, currency }: { currency: Currency; lines: Quote['lines'] }) {
  return <ul>{lines.map((line, index) => <li key={index}>{line.description}{line.customerDescription && <p>{line.customerDescription}</p>}<p>{line.quantity} × {formatMoney(line.unitPrice, currency)} · {formatMoney(line.total, currency)}</p></li>)}</ul>
}

export function QuoteOptions({ quote }: { quote: Quote }) {
  return <>{quote.options.map(option => <div key={option.id}><h4>{option.name || 'Quoted work'} · {formatMoney(option.totals.total, option.totals.currency)}</h4><DocumentLines currency={option.totals.currency} lines={option.lines} /></div>)}
    {quote.addOns.length > 0 && <div><h4>Optional additions</h4>{quote.addOns.map(addOn => <div key={addOn.id}><strong>{addOn.name} · {formatMoney(addOn.totals.total, addOn.totals.currency)}</strong><DocumentLines currency={addOn.totals.currency} lines={addOn.lines} /></div>)}</div>}
  </>
}
