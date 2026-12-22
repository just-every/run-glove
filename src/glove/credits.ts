import { branchIdOf } from './branches'
import { gstRate } from './currency'
import type { Row, State } from './model'
import { cents, signedCents } from './money'

// What a credit takes off an invoice. A credit is the only record that lowers
// what a customer was charged: a refund that also comes off the bill keeps a
// credit beside it (creditRefund), and money given back without one was never
// charged. Reports read the invoice for a credit's tax, so credits stored
// without a tax breakdown count the same as any other.

export type TaxLine = { branchId: string | null; jurisdictionId: string; jurisdiction: string; rate: string; currency: string; taxable: number; tax: number }

/** `value` × `part` ÷ `whole` in cents; half a cent rounds up. */
export function portion(value: number, part: number, whole: number) {
  const numerator = BigInt(value) * BigInt(part), denominator = BigInt(whole)
  return Number((2n * numerator + denominator) / (2n * denominator))
}
export const portionOf = (line: TaxLine, part: number, whole: number): TaxLine => ({ ...line, taxable: portion(line.taxable, part, whole), tax: portion(line.tax, part, whole) })

export const approvedRevision = (inv: Row): Row | undefined => inv.revisions.findLast((r: Row) => r.approval)

/** A saved breakdown in cents. */
export const taxLines = (breakdown: Row[], currency: string): TaxLine[] => breakdown.map(j => ({ branchId: j.branchId ?? null, jurisdictionId: j.jurisdictionId, jurisdiction: j.jurisdiction, rate: j.rate ?? '', currency, taxable: cents(j.taxable, 'taxable'), tax: cents(j.tax, 'tax') }))

/** A revision's frozen tax. Australian documents, and any approved before MONEY-001, keep no breakdown. */
export function revisionTax(s: State, inv: Row, rev: Row): TaxLine[] {
  const t = rev.totals, currency = t.currency ?? 'AUD'
  if (t.taxBreakdown) return taxLines(t.taxBreakdown, currency)
  const taxable = rev.lines.filter((l: Row) => l.tax !== 'FREE').reduce((n: number, l: Row) => n + signedCents(l.total, 'line'), 0) - cents(t.discount?.taxable ?? '0.00', 'discount')
  return [{ branchId: branchIdOf(s, inv), jurisdictionId: 'GST', jurisdiction: s.business[0]?.taxJurisdiction ?? "GST (the business's tax)", rate: String(gstRate(currency) ?? 10), currency, taxable, tax: cents(t.gst, 'tax') }]
}

/**
 * Each credit on an approved invoice, oldest first, with the tax and the price
 * before tax it takes off: its share of the whole bill. Shares are taken from
 * the running total, so several credits never drift from the invoice's own
 * cents, and together they never take off more than it charged.
 */
export function creditsOn(s: State, inv: Row) {
  const rev = approvedRevision(inv), total = rev ? cents(rev.totals.total, 'total') : 0
  if (!rev || !total) return []
  const lines = revisionTax(s, inv, rev), tax = cents(rev.totals.gst, 'tax')
  let before = 0
  return s.payments.filter(p => p.kind === 'credit').flatMap(p => (p.effects ?? []).filter((e: Row) => (e.invoiceId ?? p.invoiceId) === inv.id))
    .sort((a: Row, b: Row) => a.at.localeCompare(b.at)).flatMap((e: Row) => {
      const from = before, to = Math.min(total, before + e.amountCents)
      before = to
      if (to <= from) return []
      const taken = (value: number) => portion(value, to, total) - portion(value, from, total)
      return [{ at: e.at as string, net: to - from - taken(tax), tax: lines.map(l => ({ ...l, taxable: taken(l.taxable), tax: taken(l.tax) })) }]
    })
}
