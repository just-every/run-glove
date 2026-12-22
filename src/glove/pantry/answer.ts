import type { State } from '../model'
import { entryAmount, entryNumber, type Entry, type NotSent } from './entries'

/** One entry as an agent or person reads it in an answer. Amounts are in the smallest unit. */
export const named = (s: State, entry: Entry) => ({ id: entry.id, kind: entry.kind, date: entry.date, number: entryNumber(s, entry), customer: entry.customer.name, currency: entry.currency, amount: entryAmount(entry) })

/** A list that can grow with the business: the first ones, and how many there are. */
export const listed = <T>(rows: T[], max = 100) => ({ count: rows.length, first: rows.slice(0, max) })

const why = {
  tip: 'Tips are money received, but not part of what a customer owes. Record them in the books from the payout.',
  fee: 'Card processor fees are a cost, not part of what a customer owes. Record them in the books from the payout.',
}
/** Money Glove knows about that is never an entry, added up by kind and currency. */
export function neverSent(rows: NotSent[], from: string, to = '9999-12-31') {
  const sums = new Map<string, { kind: NotSent['kind']; currency: string; amount: number; count: number; reason: string }>()
  for (const row of rows) if (row.date >= from && row.date <= to) {
    const key = `${row.kind}:${row.currency}`, sum = sums.get(key) ?? { kind: row.kind, currency: row.currency, amount: 0, count: 0, reason: why[row.kind] }
    sums.set(key, { ...sum, amount: sum.amount + row.amount, count: sum.count + 1 })
  }
  return [...sums.values()]
}
