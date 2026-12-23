import { defaultTaxCode } from '../glove/currency'
import type { Failure, Glove, Rec } from './api'
import { LinesEditor, blankLine, enteredPrice, lineDraft, payloadLines, type LineDraft } from './lines'

// A job Glove cannot price on its own: a material recorded on site is not in the
// price book, or nothing on the job has a price. The office fills in what is
// missing, and these lines become the whole bill.

export const needsLines = (error: Failure) => ['UNPRICED_MATERIALS', 'NO_LINES'].includes(error.code)

/** The bill as far as Glove knows it: agreed lines, work added on site, billable expenses and materials, at the price the server would have given them. */
export function draftedLines(s: Glove, job: Rec, visitId?: string): LineDraft[] {
  const currency = s.business[0]?.currency
  const captures = (kind: string) => s.captures.filter(x => x.jobId === job.id && (!visitId || x.visitId === visitId) && x.kind === kind)
  const expenses = s.expenses.filter(e => e.jobId === job.id && e.billable && !e.invoiceId && (!visitId || e.visitId === visitId))
  const marked = (e: Rec) => (Math.floor((Math.round(Number(e.amount) * 100) * (10000 + e.markupBasisPoints) + 5000) / 10000) / 100).toFixed(2)
  const service = (id: string) => s.services.find(x => x.id === id)
  const lines: LineDraft[] = [
    ...(job.lines ?? []).map(lineDraft),
    ...captures('line').map(a => { const item = service(a.serviceId); return { description: `${a.description} (added on site, approved by ${a.approval.customerName})`, quantity: a.quantity, ...enteredPrice(item), tax: item?.tax ?? defaultTaxCode(currency), serviceId: item?.id ?? '' } }),
    ...expenses.map(e => ({ ...blankLine(currency), description: [e.vendor, e.description].filter(Boolean).join(': '), unitPrice: marked(e), tax: e.tax ?? defaultTaxCode(currency) })),
    ...captures('material').map(m => { const item = service(m.serviceId); return { description: `${m.description} (used on site)`, quantity: m.quantity, ...enteredPrice(item), tax: item?.tax ?? defaultTaxCode(currency), serviceId: item?.id ?? '' } }),
  ]
  return lines.length ? lines : [blankLine(currency)]
}

export function BillLines({ s, lines, setLines, send }: { s: Glove; lines: LineDraft[]; setLines: (lines: LineDraft[]) => void; send: (lines: ReturnType<typeof payloadLines>) => void }) {
  return <form onSubmit={e => { e.preventDefault(); send(payloadLines(lines)) }}>
    <p>{lines.some(line => line.description) ? 'Price the materials recorded on site that are not in the price book.' : 'Nothing on this job has a price yet. Enter what to bill.'}</p>
    <LinesEditor s={s} lines={lines} setLines={setLines} />
    <div className="actions"><button className="primary" type="submit">Prepare invoice with these lines</button></div>
  </form>
}
