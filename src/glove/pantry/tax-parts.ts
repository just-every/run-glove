import { gstRate } from '../currency'
import { cents, signedCents, type Line } from '../money'
import type { Row } from '../model'

/** How one amount is taxed, in the words Pantry matches to its own tax codes. */
export type TaxCode = { country: string; name: string; treatment: 'standard' | 'zero'; rate: string }
/** What one tax applies to: the amount before tax and the exact tax on the document. */
export type Part = { net: number; tax: number; code: TaxCode | null }
export type Parts = Map<string, Part>
export type EntryLine = { description: string; net: number; tax: (TaxCode & { amount: number }) | null }

const countries: Record<string, string> = { AUD: 'AU', NZD: 'NZ' }
const label = (code: TaxCode | null) => !code ? 'no tax' : code.treatment === 'zero' ? `no ${code.name}` : `${code.name} ${code.rate}%`
export const gross = (parts: Parts) => [...parts.values()].reduce((sum, part) => sum + part.net + part.tax, 0)

/** One approved revision by tax, from its frozen lines, discount and tax. Nothing is priced again. */
export function revisionParts(revision: Row, currency: string): Parts {
  const { totals } = revision, context = totals.taxContext, gst = gstRate(currency)
  const taxed = (line: Line) => line.tax !== 'FREE' && !context?.exempt && (context?.taxLabor !== false || !line.serviceId || !context.laborServiceIds.includes(line.serviceId))
  const rate = context?.rate ?? String(gst ?? 0), country = countries[currency]
  const standard: TaxCode | null = gst ? { country, name: 'GST', treatment: 'standard', rate }
    : Number(rate) > 0 ? { country: 'US', name: 'sales tax', treatment: 'standard', rate } : null
  const free: TaxCode | null = gst ? { country, name: 'GST', treatment: 'zero', rate: '0' } : null
  const parts: Parts = new Map()
  const add = (code: TaxCode | null, net: number, tax = 0) => {
    const key = JSON.stringify(code), part = parts.get(key) ?? { net: 0, tax: 0, code }
    parts.set(key, { ...part, net: part.net + net, tax: part.tax + tax })
  }
  for (const line of revision.lines as Line[]) add(taxed(line) ? standard : free, signedCents(line.total, 'line total'))
  if (totals.discount) {
    add(standard, -cents(totals.discount.taxable, 'discount'))
    add(free, -cents(totals.discount.nonTaxable, 'discount'))
  }
  add(standard, 0, cents(totals.gst, 'tax'))
  return parts
}

/** What a later revision adds and takes away, each as amounts above zero. */
export function changes(before: Parts, after: Parts) {
  const up: Parts = new Map(), down: Parts = new Map()
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(key), b = after.get(key), code = (b ?? a)!.code
    const net = (b?.net ?? 0) - (a?.net ?? 0), tax = (b?.tax ?? 0) - (a?.tax ?? 0)
    if (net > 0 || tax > 0) up.set(key, { code, net: Math.max(0, net), tax: Math.max(0, tax) })
    if (net < 0 || tax < 0) down.set(key, { code, net: Math.max(0, -net), tax: Math.max(0, -tax) })
  }
  return { up, down }
}

/** Part of a taxed amount, including its share of each tax, for a credit given as one total. */
export function portion(parts: Parts, amount: number): Parts {
  const whole = gross(parts), result: Parts = new Map()
  let left = Math.min(amount, whole), rest = whole
  for (const [key, part] of parts) {
    const total = part.net + part.tax
    if (!total) continue
    // Shares are taken from what remains, so the last one takes the last cent.
    const share = Number(BigInt(left) * BigInt(total) / BigInt(rest))
    const take = rest === total ? left : share, tax = Number((BigInt(take) * BigInt(part.tax) * 2n + BigInt(total)) / (2n * BigInt(total)))
    result.set(key, { code: part.code, net: take - tax, tax })
    left -= take; rest -= total
  }
  return result
}

export const entryLines = (parts: Parts, subject: string): EntryLine[] => [...parts.values()].filter(part => part.net || part.tax)
  .map(part => ({ description: `${subject}, ${label(part.code)}`, net: part.net, tax: part.code ? { amount: part.tax, ...part.code } : null }))
