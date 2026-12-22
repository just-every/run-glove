import { branchZone } from '../branches'
import { cents } from '../money'
import type { Row, State } from '../model'
import { invoicePaid } from '../payments'
import { localParts } from '../time'
import { approvedRevisions, invoiceCurrency } from './moves'

/** What customers owe at the end of a day by Glove's own invoice balances, less money and credit held for them.
 * It never reads the entries, so an entry that is missing or wrong shows as a difference. */
export function customersOwe(s: State, through: string, currency: string): number {
  const billed = (invoice: Row) => {
    if (invoice.openingBalance) return invoice.openingBalance.asOf <= through ? cents(invoice.openingBalance.amount, 'opening balance') : 0
    const last = approvedRevisions(s, invoice).filter(r => r.date <= through).at(-1)
    return last ? cents(last.revision.totals.total, 'total') : 0
  }
  const owed = s.invoices.filter(invoice => invoiceCurrency(s, invoice) === currency)
    .reduce((sum, invoice) => sum + billed(invoice) - invoicePaid(s, invoice.id, through), 0)
  // A deposit held on a job belongs to no invoice yet.
  const held = s.payments.filter(payment => !payment.invoiceId && payment.currency === currency)
    .flatMap(payment => (payment.effects ?? []).filter((effect: Row) => !effect.invoiceId && localParts(effect.at, branchZone(s, payment)).date <= through))
    .reduce((sum: number, effect: Row) => sum + effect.amountCents, 0)
  return owed - held
}
