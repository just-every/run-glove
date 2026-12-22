import { gstRate } from './currency'
import { fail, text } from './model'

// Money is integer cents; quantities are integer thousandths. Multiplication
// uses integers throughout, including the intermediate quantity × unit price.

export const taxCodes = ['TAXABLE', 'GST', 'FREE'] as const
export type TaxCode = (typeof taxCodes)[number]

export function cents(value: unknown, name: string): number {
  if (typeof value !== 'string' || !/^\d{1,13}(\.\d{1,2})?$/.test(value)) return fail('MONEY', `${name} must be a dollar amount such as 120 or 120.50.`, { field: name }, 400)
  const [whole, part = ''] = value.split('.')
  return Number(whole) * 100 + Number(part.padEnd(2, '0'))
}

/** QUOTE-007, QUOTE-019: a discount line's unit price may be negative, such as -50.00. */
export function signedCents(value: unknown, name: string): number {
  if (typeof value === 'string' && value.startsWith('-')) return -cents(value.slice(1), name)
  return cents(value, name)
}

export function thousandths(value: unknown, name: string, { zero = false } = {}): number {
  if (typeof value !== 'string' || !/^\d{1,7}(\.\d{1,3})?$/.test(value)) return fail('QUANTITY', `${name} must be a quantity such as 1, 2.5 or 0.125.`, { field: name }, 400)
  const [whole, part = ''] = value.split('.')
  const n = Number(whole) * 1000 + Number(part.padEnd(3, '0'))
  return n > 0 || zero ? n : fail('QUANTITY', `${name} must be more than zero.`, { field: name }, 400)
}

export const dollars = (n: number | bigint) => {
  if (typeof n === 'number' && !Number.isSafeInteger(n)) fail('MONEY', 'The amount exceeds the supported exact-cent range.', null, 400)
  const value = BigInt(n), absolute = value < 0n ? -value : value
  if (absolute > 999999999999999n) fail('MONEY', 'The amount exceeds the supported dollar range.', null, 400)
  return `${value < 0n ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`
}
export const quantity = (n: number) => `${Math.floor(n / 1000)}${n % 1000 ? '.' + String(n % 1000).padStart(3, '0').replace(/0+$/, '') : ''}`

/** A line priced with GST keeps that price and its line total as entered; `unitPrice` and `total` are then its amounts before GST. */
export type Line = { description: string; quantity: string; unitPrice: string; unitPriceWithTax?: string; tax: TaxCode; serviceId: string | null; total: string; totalWithTax?: string; unitCost?: string; discount?: true }
/** QUOTE-007, QUOTE-019: a document discount, a percentage of the subtotal or a fixed amount, with its reason. One that includes tax comes off the total. */
export type DocumentDiscount = { kind: 'percent' | 'amount'; value: string; reason: string; includesTax?: true }
export type DiscountAllocation = DocumentDiscount & { amount: string; amountWithTax?: string; nonTaxable: string; taxable: string; lines: { line: number; amount: string }[] }
export type Totals = { subtotal: string; gst: string; total: string; discount?: DiscountAllocation }

export function documentDiscount(value: unknown, name = 'discount'): DocumentDiscount | null {
  const p = value as any
  if (p === undefined || p === null) return null
  const kind = p.kind === 'percent' || p.kind === 'amount' ? p.kind : fail('INPUT', `${name}.kind is percent or amount.`, { field: `${name}.kind` }, 400)
  const reason = text(p.reason, `${name}.reason`, { max: 100 })
  if (p.includesTax !== undefined && typeof p.includesTax !== 'boolean') fail('INPUT', `${name}.includesTax is true or false.`, { field: `${name}.includesTax` }, 400)
  const taxed = p.includesTax ? { includesTax: true as const } : {}
  if (kind === 'amount') { const n = cents(p.value, `${name}.value`); return n > 0 ? { kind, value: dollars(n), reason, ...taxed } : fail('INPUT', `${name}.value must be more than zero.`, { field: `${name}.value` }, 400) }
  if (typeof p.value !== 'string' || !/^\d{1,3}(\.\d{1,2})?$/.test(p.value) || Number(p.value) <= 0 || Number(p.value) > 100) fail('INPUT', `${name}.value is a percentage above 0 and at most 100, with up to two decimal places.`, { field: `${name}.value` }, 400)
  return { kind, value: String(Number(p.value)), reason, ...taxed }
}

/** The GST inside an amount that includes it, rounded half away from zero to the cent. */
export function taxWithin(amount: bigint, rate: number): bigint {
  const whole = BigInt(100 + rate), size = amount < 0n ? -amount : amount, tax = (size * BigInt(rate) * 2n + whole) / (2n * whole)
  return amount < 0n ? -tax : tax
}

type Priced = Record<string, any>
/** The price fields of a price-book item or line, as another line takes them. */
export const priceOf = (item: Priced): { unitPrice: string; unitPriceWithTax?: string } => ({ unitPrice: item.unitPrice, ...(item.unitPriceWithTax ? { unitPriceWithTax: item.unitPriceWithTax } : {}) })
/** A priced line's price and total fields, as a document shows them. */
export const pricedOf = (line: Priced): { unitPrice: string; unitPriceWithTax?: string; total: string; totalWithTax?: string } => ({ ...priceOf(line), total: line.total, ...(line.totalWithTax ? { totalWithTax: line.totalWithTax } : {}) })

/** One entered unit price, before GST or with it. The price with GST decides; the one before it is worked out from it. */
export function unitCents(p: any, name: string, rate: number | undefined, taxed = true): { unit: number; withTax?: number } {
  const label = name ? `${name}.` : ''
  if (p?.unitPriceWithTax === undefined || p.unitPriceWithTax === null) return { unit: signedCents(p?.unitPrice, `${label}unitPrice`) }
  if (!rate) return fail('INPUT', 'A price with tax needs a business that charges GST. Sales tax depends on the address, so enter unitPrice before tax.', { field: `${label}unitPriceWithTax` }, 400)
  const withTax = signedCents(p.unitPriceWithTax, `${label}unitPriceWithTax`), unit = taxed ? withTax - Number(taxWithin(BigInt(withTax), rate)) : withTax
  if (p.unitPrice !== undefined && signedCents(p.unitPrice, `${label}unitPrice`) !== unit) fail('INPUT', `${label}unitPrice is before GST and does not match unitPriceWithTax. Send only the one you mean.`, { field: `${label}unitPrice` }, 400)
  return taxed ? { unit, withTax } : { unit }
}

/** Revenue figures are the subtotal less any document discount, before tax. */
export const netCents = (t: { subtotal: string; discount?: { amount: string } }) => cents(t.subtotal, 'subtotal') - (t.discount ? cents(t.discount.amount, 'discount') : 0)

/** Validate document lines from a payload and price each one. `rate` is the business's GST percentage, for prices entered with GST. */
export function lines(value: unknown, name = 'lines', rate?: number): Line[] {
  if (!Array.isArray(value) || !value.length || value.length > 100) return fail('INPUT', `Add between 1 and 100 ${name}.`, { field: name }, 400)
  // The GST inside prices that include it is worked out on their running total, so the lines' GST adds up to the document's.
  let running = 0n
  return value.map((line, index) => {
    const label = `${name}[${index}]`
    const q = thousandths(line?.quantity, `${label}.quantity`)
    const tax: TaxCode = line?.tax === undefined ? 'TAXABLE' : taxCodes.includes(line.tax) ? line.tax : fail('INPUT', `${label}.tax must be TAXABLE, GST or FREE.`, { field: `${label}.tax` }, 400)
    const { unit, withTax } = unitCents(line, label, rate, tax !== 'FREE')
    let total = lineCents(q, unit), taxed = {}
    if (withTax !== undefined) {
      const gross = lineCents(q, withTax), before = taxWithin(running, rate!)
      running += gross
      total = gross - (taxWithin(running, rate!) - before)
      taxed = { unitPriceWithTax: dollars(withTax), totalWithTax: dollars(gross) }
    }
    return { description: text(line?.description, `${label}.description`, { max: 500 }), quantity: quantity(q), unitPrice: dollars(unit), tax, serviceId: typeof line?.serviceId === 'string' ? line.serviceId : null, total: dollars(total), ...taxed, ...(unit < 0 ? { discount: true as const } : {}) }
  })
}

/** Tax on document lines: what is inside the prices that include it, plus the rate on the other taxable cents. `rate` is in ten-thousandths of a percent. */
export function lineTax(rows: Line[], taxed: (line: Line) => boolean, rate: bigint): bigint {
  let inside = 0n, base = 0n
  for (const line of rows.filter(taxed)) {
    const amount = BigInt(signedCents(line.total, 'total'))
    if (line.totalWithTax) inside += BigInt(signedCents(line.totalWithTax, 'totalWithTax')) - amount; else base += amount
  }
  const added = base < 0n ? -((-base * rate + 500000n) / 1000000n) : (base * rate + 500000n) / 1000000n
  return inside + added > 0n ? inside + added : 0n
}

// Half a cent rounds away from zero, so a discount line mirrors the same charge.
const lineCents = (q: number, unit: number) => {
  const product = BigInt(q) * BigInt(unit), value = product < 0n ? -((-product + 500n) / 1000n) : (product + 500n) / 1000n
  if (value > 999999999999999n || value < -999999999999999n) fail('MONEY', 'The line total exceeds the supported dollar amount.', null, 400)
  return value
}

export function totals(rows: Line[], currency: 'AUD' | 'NZD' = 'AUD'): Totals {
  const subtotal = rows.reduce((sum, line) => sum + BigInt(cents(line.total, 'total')), 0n)
  const gst = lineTax(rows, line => line.tax !== 'FREE', BigInt(gstRate(currency)!) * 10000n)
  return { subtotal: dollars(subtotal), gst: dollars(gst), total: dollars(subtotal + gst) }
}
