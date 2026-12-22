export const currencies = ['USD', 'AUD', 'NZD'] as const
export type Currency = typeof currencies[number]

export function gstRate(currency?: string) {
  if (currency === 'NZD') return 15
  if (currency === 'AUD') return 10
  return undefined
}

/** What a customer reads after a total. A price that charges no tax never says it includes any. */
export const taxNote = (tax: string | undefined, currency?: string) => Number(tax) > 0 ? ` including ${gstRate(currency) ? 'GST' : 'tax'}` : ''

export const defaultTaxCode = (currency?: string) => gstRate(currency) ? 'GST' : 'TAXABLE'

/** The postal code of a service address where the business works: a US ZIP code, or four digits in Australia
 * and New Zealand, where the five-digit codes already saved or sent by lead sources stay accepted. */
export const postcode = (currency?: string) => gstRate(currency)
  ? { name: 'post code', digits: 4, words: 'four', pattern: /^\d{4,5}$/, last: /(?:^|[\s,])(\d{4,5})(?:[\s,]+(?:Australia|AU|New Zealand|NZ))?\s*$/i }
  : { name: 'ZIP code', digits: 5, words: 'five', pattern: /^\d{5}$/, last: /(?:^|[\s,])(\d{5})(?:-\d{4})?$/ }

export const dollarSymbol = (currency?: string) => currency === 'NZD' ? 'NZ$' : '$'

type Shown = (value: string) => string
type PricedLine = Record<string, any>
/** A line shows its price as it was entered, so one entered with GST reads with GST. */
export const shownUnit = (line: PricedLine, money: Shown) => line.unitPriceWithTax ? `${money(line.unitPriceWithTax)} incl. GST` : money(line.unitPrice ?? '')
export const shownTotal = (line: PricedLine, money: Shown) => line.totalWithTax ? `${money(line.totalWithTax)} incl. GST` : money(line.total ?? '')
export const unitLabel = (lines: PricedLine[]) => lines.some(line => line.unitPriceWithTax) ? 'Unit price' : 'Unit before tax'
export const subtotalLabel = (lines: PricedLine[]) => lines.some(line => line.unitPriceWithTax) ? 'Subtotal before GST' : 'Subtotal'
export const shownDiscount = (discount: { amount: string; amountWithTax?: string }, money: Shown) => `-${money(discount.amount)}${discount.amountWithTax ? ` (-${money(discount.amountWithTax)} incl. GST)` : ''}`

const locales = { USD: 'en-US', AUD: 'en-AU', NZD: 'en-NZ' } as const
export const currencyLocale = (currency: Currency = 'USD') => locales[currency]

export function formatMoney(value: string | undefined, currency: Currency = 'USD') {
  if (value === undefined) return ''
  const formatted = Number(value).toLocaleString(currencyLocale(currency), { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
  // The local en-NZ symbol is just "$". Documents explicitly identify NZ dollars.
  return formatted.replace('$', dollarSymbol(currency))
}
