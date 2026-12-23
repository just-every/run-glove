import { invoicePaid } from './payments'
import { cents, dollars } from './money'
import { event, find, newId, put, type Context, type Row, type State } from './model'

/** Payments the office takes itself and records with a reference. Glove never moves this money; a card charged through Stripe is `card`. */
export const BANK_TRANSFER = 'bank transfer'
export const officeMethods = ['cash', 'check', BANK_TRANSFER, 'card elsewhere']

/** A confirmed refund the owner marked `credited` lowers what the customer owes: a credit on the same invoice stops the refund reopening the balance. */
export function creditRefund(c: Context, refund: Row) {
  if (refund.balance !== 'credited' || refund.status !== 'paid') return
  const inv = find(c.s, 'invoices', refund.invoiceId), amount = Math.min(cents(refund.amount, 'amount'), invoiceBalance(c.s, inv) ?? 0)
  if (amount <= 0) return
  const row = put(c.s, 'payments', { id: newId(), version: 1, createdAt: c.now, invoiceId: inv.id, invoiceNumber: inv.number, customerId: inv.customerId, jobId: inv.jobId, branchId: inv.branchId ?? null, currency: refund.currency, amount: dollars(amount), tip: '0.00', technicianIds: [], fee: '0.00', by: refund.by, kind: 'credit', method: 'credit', taxTotalAmount: refund.taxTotalAmount, taxBreakdown: [], status: 'paid', confirmedAt: c.now, reference: `Refunded: ${refund.reason}`, creditedRefundId: refund.id, effects: [{ at: c.now, invoiceId: inv.id, amountCents: amount, tipCents: 0 }] })
  event({ ...c, actor: { ...c.actor, ...refund.by } }, { jobId: row.jobId, subjectKind: 'payment', subjectId: row.id, kind: 'payment.credited', summary: `${refund.by.name}: credit ${row.currency} ${row.amount} on ${inv.number} with its refund; the customer does not owe it again`, data: { paymentId: row.id, refundId: refund.id, invoiceId: inv.id, amount: row.amount, method: 'credit', status: 'paid' } })
}

export function invoiceBalance(s: State, inv: Row) {
  const rev = [...inv.revisions].reverse().find((r: Row) => r.approval)
  const gross = inv.openingBalance?.amount ?? rev?.totals.total
  return gross === undefined ? null : cents(gross, 'total') - invoicePaid(s, inv.id)
}
/** What a customer already gave on a bill and what is left, for the bill itself; nothing when no money came yet. */
export function alreadyPaid(s: State, inv: Row, total: string) {
  const paid = invoicePaid(s, inv.id)
  return paid > 0 ? { paid: dollars(paid), left: dollars(Math.max(0, cents(total, 'total') - paid)) } : null
}
export function balances(s: State) {
  const invoices = s.invoices.filter(i => !i.erasedAt).flatMap(i => {
    const net = invoiceBalance(s, i)
    if (net === null) return []
    return [{ id: i.id, number: i.number, customerId: i.customerId, currency: i.revisions.at(-1).totals.currency ?? s.business[0]?.currency, netCents: net, due: dollars(Math.max(0, net)), credit: dollars(Math.max(0, -net)), href: `#invoices/${i.id}` }]
  })
  const customers = [...new Set(invoices.map(i => JSON.stringify([i.customerId, i.currency])))].map(key => {
    const list = invoices.filter(i => JSON.stringify([i.customerId, i.currency]) === key)
    const due = list.reduce((n, i) => n + Math.max(0, i.netCents), 0), credit = list.reduce((n, i) => n + Math.max(0, -i.netCents), 0)
    return { customerId: list[0].customerId, currency: list[0].currency, due: dollars(due), credit: dollars(credit), balance: dollars(due - credit), invoices: list }
  })
  return { invoices, customers }
}
