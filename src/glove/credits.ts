import { branchIdOf } from './branches'
import { gstRate } from './currency'
import type { Row, State } from './model'
import { cents, signedCents } from './money'
import { gross, portion as booksShare, revisionParts } from './pantry/tax-parts'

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
 * before tax it takes off. A credit takes its share of what the invoice still
 * charges, tax by tax, exactly as the entries for the books do, so this report,
 * revenue and the books agree to the cent and several credits together never
 * take off more than the invoice charged.
 */
export function creditsOn(s: State, inv: Row) {
  const rev = approvedRevision(inv), total = rev ? cents(rev.totals.total, 'total') : 0
  if (!rev || !total) return []
  const lines = revisionTax(s, inv, rev)
  const left = revisionParts(rev, rev.totals.currency ?? inv.revisions.at(-1)?.totals.currency ?? s.business[0]?.currency ?? 'AUD')
  return s.payments.filter(p => p.kind === 'credit').flatMap(p => (p.effects ?? []).filter((e: Row) => (e.invoiceId ?? p.invoiceId) === inv.id))
    .sort((a: Row, b: Row) => a.at.localeCompare(b.at)).flatMap((e: Row) => {
      const share = booksShare(left, e.amountCents), taken = gross(share)
      if (taken <= 0) return []
      for (const [key, part] of share) { const rest = left.get(key)!; rest.net -= part.net; rest.tax -= part.tax }
      const parts = [...share.values()], tax = parts.reduce((n, part) => n + part.tax, 0)
      const standard = parts.filter(part => part.code?.treatment === 'standard').reduce((n, part) => n + part.net, 0)
      // A jurisdiction at 0% has no tax code of its own: its taxable amount goes down by the same share.
      return [{ at: e.at as string, net: taken - tax, tax: lines.map(l => ({ ...l, tax, taxable: l.tax ? standard : portion(l.taxable, taken, total) })) }]
    })
}
