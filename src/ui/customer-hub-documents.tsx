import type { customerHubProjection } from '../glove/customer-hub'
import { money } from './controls'

type Quote = ReturnType<typeof customerHubProjection>['quotes'][number]

export function DocumentLines({ lines }: { lines: Quote['lines'] }) {
  return <ul>{lines.map((line, index) => <li key={index}>{line.description}{line.customerDescription && <p>{line.customerDescription}</p>}<p>{line.quantity} × {money(line.unitPrice)} · {money(line.total)}</p></li>)}</ul>
}

export function QuoteOptions({ quote }: { quote: Quote }) {
  return <>{quote.options.map(option => <div key={option.id}><h4>{option.name || 'Quoted work'} · {money(option.totals.total)}</h4><DocumentLines lines={option.lines} /></div>)}
    {quote.addOns.length > 0 && <div><h4>Optional additions</h4>{quote.addOns.map(addOn => <div key={addOn.id}><strong>{addOn.name} · {money(addOn.totals.total)}</strong><DocumentLines lines={addOn.lines} /></div>)}</div>}
  </>
}
